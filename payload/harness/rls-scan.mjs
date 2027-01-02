// Data isolation contract for tables CREATED by a PostgreSQL migration, on when harness.config.json
// names a tenantColumn. Only migrations are judged. A table shared by every customer is exempted by a
// `-- harness-allow-no-rls: <reason>` comment on the line above its CREATE TABLE. Older
// harnesses wrote another name before `-allow-no-rls`: those migrations cannot change, so any name is valid.
const CREATE_TABLE =
  /CREATE\s+(?:UNLOGGED\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:"?([a-z0-9_]+)"?\.)?"?([a-z0-9_]+)"?\s*\(/gi;
const OVERRIDE = /\b\w+-allow-no-rls\b/;

function tableBody(text, start) {
  let depth = 0;
  for (let i = text.indexOf('(', start); i < text.length; i += 1) {
    if (text[i] === '(') depth += 1;
    if (text[i] === ')' && --depth === 0) return text.slice(start, i + 1);
  }
  return text.slice(start);
}

/** The SQL with its comments blanked, every other character in its place: a promise in a comment protects nothing. */
function withoutComments(text) {
  let code = '';
  let i = 0;
  // Quoted text and names are copied whole: two dashes inside them start no comment.
  const quoted = /(?<![\w$])E'(?:\\[\s\S]|''|[^'\\])*'|'(?:''|[^'])*'|"(?:""|[^"])*"/iy;
  const comment = /--[^\n]*/y;
  const dollars = /(?<![\w$])(\$(?:[a-z_]\w*)?\$)([\s\S]*?)\1/iy;
  const at = (pattern) => {
    pattern.lastIndex = i;
    return pattern.exec(text)?.[0];
  };
  while (i < text.length) {
    dollars.lastIndex = i;
    const block = dollars.exec(text);
    if (block) {
      // Text or the body of a DO: what opens in it ends in it.
      code += block[1] + withoutComments(block[2]) + block[1];
      i += block[0].length;
      continue;
    }
    let blank = at(comment);
    if (text.startsWith('/*', i)) {
      // PostgreSQL nests them.
      let end = i + 2;
      for (let depth = 1; depth && end < text.length; ) {
        const step = text.startsWith('/*', end) ? 1 : text.startsWith('*/', end) ? -1 : 0;
        depth += step;
        end += step ? 2 : 1;
      }
      blank = text.slice(i, end);
    }
    const piece = blank ?? at(quoted) ?? text[i];
    code += blank ? blank.replace(/[^\n]/g, ' ') : piece;
    i += piece.length;
  }
  return code;
}

const literal = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const CAST = /::(?:\w+\.)*(?:character varying|double precision|time(?:stamp)?(?:\(\d\))? with(?:out)? time zone|\w+)(?:\(\d+(?:,\d+)?\))?(?:\[\])?/g;
// Quoted text says nothing of what a condition does; the length stays, so that positions do.
const hidden = (sql) => sql.replace(/'(?:''|[^'])*'/g, (text) => `'${'_'.repeat(text.length - 2)}'`);

// One way to write it: small letters, no quotes around names, spaces only between words, no casts.
const plain = (sql) => sql.toLowerCase().replaceAll('"', '').replace(/\s+/g, ' ').replace(/ ?([^\w ]) ?/g, '$1').replace(CAST, '');

/** Where the parenthesis opened at `start` closes; the end of the text when it does not. */
function closing(text, start) {
  let depth = 0;
  for (let i = start; i < text.length; i += 1) {
    if (text[i] === '(') depth += 1;
    if (text[i] === ')' && --depth === 0) return i;
  }
  return text.length;
}

function opening(text, end) {
  let depth = 0;
  for (let i = end; i >= 0; i -= 1) {
    if (text[i] === ')') depth += 1;
    if (text[i] === '(' && --depth === 0) return i;
  }
  return 0;
}

/** What a policy lets read: its USING, or the WITH CHECK of one that only writes. */
function readable(policy) {
  const text = hidden(policy);
  const clause = /\bUSING\s*\(/i.exec(text) ?? /\bWITH\s+CHECK\s*\(/i.exec(text);
  if (!clause) return '';
  const start = clause.index + clause[0].length - 1;
  return policy.slice(start + 1, closing(text, start));
}

/**
 * Whether the condition of a policy ties the column to the customer of the session. Naming the column
 * is not enough: `tenant_id IS NOT NULL` shows every customer's rows to everybody. With `expression`
 * (tenantPolicy) only that one will do; without, a function, a query, or the role of the database.
 * It reads the text, it does not prove it: what an OR or a function lets through is for the review.
 */
function isolates(condition, column, expression) {
  const wanted = expression && plain(expression).replace(/^\(select (.*?)(?: as \w+)?\)$/, '$1');
  let text = plain(wanted?.includes("'") ? condition : hidden(condition));
  const name = String.raw`(?:\w+\.)*${column}\b`;
  text = text.replace(new RegExp(String.raw`\bcast\((${name}) as [^()]*(?:\([^()]*\))?\)`, 'g'), '$1');
  // (tenant_id) is tenant_id, unless the parenthesis is that of a function.
  const wrapped = new RegExp(String.raw`(?:(?<![\w])|(?<=\b(?:and|or|not|on|where)))\((\(*)(${name})(\)*)\)`, 'g');
  text = text.replace(wrapped, (_, open, inner, close) => {
    const extra = open.length - close.length;
    return `${extra > 0 ? '('.repeat(extra) : ' '}${inner}${')'.repeat(Math.max(0, -extra))}`;
  }).replace(/(\W) /g, '$1').trim();
  // What is denied protects nothing.
  for (let at = text.search(/\bnot\(/); at >= 0; at = text.search(/\bnot\(/)) text = `${text.slice(0, at)}false${text.slice(closing(text, at + 3) + 1)}`;
  if (/\bor[ (]\(*true\b|(?:^|\()true\)*\s?or\b/.test(text)) return false;

  const left = String.raw`(?<![\w.$])${name}`;
  if (wanted) return new RegExp(String.raw`${left}=\(*(?:select )?${literal(wanted)}|(?<![\w.])${literal(wanted)}(?: as \w+)?\)*=${name}`).test(text);

  const named = new RegExp(String.raw`\b${column}\b(?!\()`);
  const session = (args) => /\bselect /.test(args) || !named.test(args);
  for (const { index, 0: found } of text.matchAll(new RegExp(String.raw`${left}\)*(?:=| is not distinct from | in(?=\())\(*`, 'g'))) {
    const rest = text.slice(index + found.length, index + found.length + 200);
    if (/^(?:select |(?:current_user|session_user|current_role)\b)/.test(rest)) return true;
    const call = /^[\w.]+(?=\()/.exec(rest);
    const start = index + found.length + (call?.[0].length ?? 0);
    if (call && session(text.slice(start, closing(text, start)))) return true;
    // The row of another table, which has its own isolation: who is a member, the parent of this row.
    const other = new RegExp(String.raw`^(\w+\.)+\w+\b(?!\()`).exec(rest)?.[0];
    if (other && other !== found.replace(/\W*$/, '') && /\bexists\(\(*select /.test(text.slice(0, index))) return true;
  }
  for (const { index, 0: found } of text.matchAll(new RegExp(String.raw`(?:\)|\b(?:current_user|session_user|current_role)\b)\)*=${name}`, 'g'))) {
    const end = index + found.lastIndexOf('=') - 1;
    if (text[end] !== ')' || session(text.slice(opening(text, end), end))) return true;
  }
  if (new RegExp(String.raw`\((?:[^()]*,)?${name}(?:,[^()]*)?\)in\(select `).test(text)) return true;
  // A function that answers yes or no about the customer of the row: app.is_member(tenant_id).
  for (const { index, 0: found } of text.matchAll(/(?<=^|\(|\band |\bor |\bselect )(?!select\b|exists\b|and\b|or\b)[\w.]+\(/g)) {
    const start = index + found.length - 1;
    const end = closing(text, start);
    if (new RegExp(String.raw`(?:^|[(,])${name}(?:$|,)`).test(text.slice(start + 1, end)) && /^(?:$|\)|and\b|or\b| as )/.test(text.slice(end + 1, end + 6))) return true;
  }
  return false;
}

export function rlsProblems(text, column, expression = null) {
  const sql = withoutComments(text);
  const TENANT_FIRST = String.raw`\(\s*"?${column}"?\s*,`;
  const problems = [];
  for (const match of sql.matchAll(CREATE_TABLE)) {
    const [, schema = 'public', table] = match;
    // The line above CREATE TABLE; a table on the first line has none.
    const lineStart = sql.lastIndexOf('\n', match.index - 1);
    const previousLine =
      lineStart < 0 ? '' : text.slice(sql.lastIndexOf('\n', lineStart - 1) + 1, lineStart);
    if (OVERRIDE.test(previousLine)) continue;

    const on = String.raw`(?:"?${schema}"?\.)?"?${table}"?`;
    // One ALTER TABLE may carry both clauses.
    const alter = String.raw`ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?${on}\s[^;]*`;
    const body = tableBody(sql, match.index);
    const missing = [];
    if (!new RegExp(String.raw`\b${column}\b[^,\n]*\bNOT\s+NULL\b`, 'i').test(body)) missing.push(`${column} NOT NULL`);
    if (
      !new RegExp(String.raw`${alter}\bENABLE\s+ROW\s+LEVEL\s+SECURITY`, 'i').test(
        sql,
      )
    )
      missing.push('ENABLE ROW LEVEL SECURITY');
    if (
      !new RegExp(String.raw`${alter}(?<!\bNO\s+)\bFORCE\s+ROW\s+LEVEL\s+SECURITY`, 'i').test(sql)
    )
      missing.push('FORCE ROW LEVEL SECURITY');
    const policies = sql.matchAll(new RegExp(String.raw`CREATE\s+POLICY[^;]*?\bON\s+${on}(?![\w.])([^;]*)`, 'gi'));
    if (![...policies].some(([, policy]) => isolates(readable(policy), column, expression)))
      missing.push(expression ? `policy con ${column} = ${expression}` : `policy che confronta ${column} con il cliente della sessione, per esempio ${column} = funzione()`);
    const composite =
      new RegExp(String.raw`(?:UNIQUE|PRIMARY\s+KEY)\s*${TENANT_FIRST}`, 'i').test(body) ||
      new RegExp(
        String.raw`(?:UNIQUE\s*${TENANT_FIRST})|(?:\bON\s+${on}\s*(?:USING\s+\w+\s*)?${TENANT_FIRST})`,
        'i',
      ).test(sql.replace(/\s+/g, ' '));
    if (!composite) missing.push(`indice composito che inizia da ${column}`);
    if (missing.length) problems.push(`${table}: manca ${missing.join(', ')}`);
  }
  return problems;
}
