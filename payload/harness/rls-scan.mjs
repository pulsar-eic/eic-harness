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

export function rlsProblems(sql, column) {
  const TENANT_FIRST = String.raw`\(\s*"?${column}"?\s*,`;
  const problems = [];
  for (const match of sql.matchAll(CREATE_TABLE)) {
    const [, schema = 'public', table] = match;
    // The line above CREATE TABLE; a table on the first line has none.
    const lineStart = sql.lastIndexOf('\n', match.index - 1);
    const previousLine =
      lineStart < 0 ? '' : sql.slice(sql.lastIndexOf('\n', lineStart - 1) + 1, lineStart);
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
