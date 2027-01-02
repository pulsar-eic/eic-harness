// Data isolation contract for tables CREATED by a PostgreSQL migration, on when harness.config.json
// names a tenantColumn. Only migrations are judged. A table shared by every customer is exempted by a
// `-- harness-allow-no-rls: <reason>` comment on the line above its CREATE TABLE. Older
// harnesses wrote another name before `-allow-no-rls`: those migrations cannot change, so any name is valid.
import { isolates } from './rls-condition.mjs';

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

// Quoted text says nothing of what a condition does; the length stays, so that positions do.
const hidden = (sql) => sql.replace(/'(?:''|[^'])*'/g, (text) => `'${'_'.repeat(text.length - 2)}'`);

/** Where the parenthesis opened at `start` closes; the end of the text when it does not. */
function closing(text, start) {
  let depth = 0;
  for (let i = start; i < text.length; i += 1) {
    if (text[i] === '(') depth += 1;
    if (text[i] === ')' && --depth === 0) return i;
  }
  return text.length;
}

/** What the policy whose clauses start at `from`, and end before `limit`, lets read: its USING, or the WITH CHECK of one that only writes. */
function readable(sql, from, limit) {
  const quotes = (text) => text.split("'").length - 1;
  let policy;
  // A semicolon inside quotes does not end it: the parenthesis would stay open.
  for (let end = from - 1, tries = 0; tries < 5; tries += 1) {
    const next = sql.indexOf(';', end + 1);
    const whole = next < 0 || next >= limit;
    end = whole ? limit : next;
    policy = sql.slice(from, end);
    // One quote too many closes the text of an EXECUTE, where every other quote is doubled.
    if (quotes(policy) % 2 && /\)\s*'[^']*$/.test(policy)) policy = policy.replace(/'([^']*)$/, '$1').replaceAll("''", "'");
    const text = hidden(policy);
    const clause = /\bUSING\s*\(/i.exec(text) ?? /\bWITH\s+CHECK\s*\(/i.exec(text);
    if (!clause) return '';
    const start = clause.index + clause[0].length - 1;
    const close = closing(text, start);
    if (close < text.length || whole) return policy.slice(start + 1, close);
  }
  return policy.slice(policy.search(/\(/) + 1);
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

    // A name in quotes keeps its capital letters, the others have none.
    const name = /"\s*\($/.test(match[0]) ? table : table.toLowerCase();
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
    const policies = [...sql.matchAll(new RegExp(String.raw`CREATE\s+POLICY[^;]*?\bON\s+${on}(?![\w.])`, 'gi'))];
    if (!policies.some(({ index, 0: found }, i) => isolates(readable(sql, index + found.length, policies[i + 1]?.index ?? sql.length), { column: column.toLowerCase(), table: name }, expression)))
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
