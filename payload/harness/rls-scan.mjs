// Data isolation contract for tables CREATED by a PostgreSQL migration, on when harness.config.json
// names a tenantColumn. Only migrations are judged. A table shared by every customer is exempted by a
// `-- harness-allow-no-rls: <reason>` comment on the line above its CREATE TABLE.
const CREATE_TABLE =
  /CREATE\s+(?:UNLOGGED\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:"?([a-z0-9_]+)"?\.)?"?([a-z0-9_]+)"?\s*\(/gi;
const OVERRIDE = 'harness-allow-no-rls';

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

export function rlsProblems(text, column) {
  const sql = withoutComments(text);
  const TENANT_FIRST = String.raw`\(\s*"?${column}"?\s*,`;
  const problems = [];
  for (const match of sql.matchAll(CREATE_TABLE)) {
    const [, schema = 'public', table] = match;
    // The line above CREATE TABLE; a table on the first line has none.
    const lineStart = sql.lastIndexOf('\n', match.index - 1);
    const previousLine =
      lineStart < 0 ? '' : text.slice(sql.lastIndexOf('\n', lineStart - 1) + 1, lineStart);
    if (previousLine.includes(OVERRIDE)) continue;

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
    if (
      !new RegExp(
        String.raw`CREATE\s+POLICY[^;]*\bON\s+${on}\b[^;]*\b${column}\b`,
        'i',
      ).test(sql)
    )
      missing.push(`policy su ${column}`);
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
