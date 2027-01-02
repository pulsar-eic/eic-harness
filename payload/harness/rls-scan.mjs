// Data isolation contract for tables CREATED by a PostgreSQL migration, on when harness.config.json
// names a tenantColumn. Only migrations are judged. A table shared by every customer is exempted by a
// `-- harness-allow-no-rls: <reason>` comment on the line above its CREATE TABLE. Older
// harnesses wrote another name before `-allow-no-rls`: those migrations cannot change, so any name is valid.
import { asksProject, isColumnName, isolates, namesSession } from './rls-condition.mjs';

const NAME = String.raw`(?:"(?:""|[^"])+"|[\p{L}_][\p{L}\p{N}_$]*)`;
const RELATION = String.raw`(${NAME})(?:\s*\.\s*(${NAME}))?`;
const CREATE_TABLE = new RegExp(String.raw`\bCREATE\s+(?:UNLOGGED\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?${RELATION}(?:\s*(\()|(?:\s+(?:USING\s+\w+|WITH\s*\([^)]*\)|WITHOUT\s+OIDS|TABLESPACE\s+${NAME}))*\s+AS\b)`, 'giu');
/** What says something of a table that exists. */
const ABOUT = new RegExp(
  String.raw`\b(?:(?<alter>ALTER)\s+TABLE\s+(?:IF\s+EXISTS\s+)?|(?<act>CREATE|ALTER|DROP)\s+POLICY\s+(?:IF\s+EXISTS\s+)?(?<policy>"(?:""|[^"])*"|[^\s;"]+)\s+ON\s+|CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:CONCURRENTLY\s+)?(?:IF\s+NOT\s+EXISTS\s+)?(?:(?<index>"(?:""|[^"])*"|[^\s;("]+)\s+)?ON\s+)(?:ONLY\s+)?${RELATION}`,
  'giu',
);
const RENAME_INDEX = new RegExp(String.raw`\bALTER\s+INDEX\s+(?:IF\s+EXISTS\s+)?${RELATION}\s+RENAME\s+TO\s+(${NAME})`, 'giu');
const DROP = /\bDROP\s+(TABLE|INDEX)\s+(?:CONCURRENTLY\s+)?(?:IF\s+EXISTS\s+)?/gi;
const OVERRIDE = /\b\w+-allow-no-rls\b/;
/** The part of a migration that undoes it, in the tools that keep both in one file. Plain words count only alone on their line, after an Up: a note says "down" as well. */
const DOWN = /^[ \t]*--[ \t]*(?:\+\w+[ \t]+down(?:[ \t]+notransaction)?|migrate:down(?:[ \t]+\w+:\w+)*)\s*$/i;
const UP = /^[ \t]*--[ \t]*(?:(?:\+\w+[ \t]+up|migrate:up)\b|up(?:[ \t]+migration)?\s*$)/i;
const PLAIN_DOWN = /^[ \t]*--[ \t]*down(?:[ \t]+migration)?\s*$/i;

/** A heading that announces how to undo, in a form no tool is known to read: what it drops may well stay. */
const UNDO = /^[ \t]*--\W*(?:down|rollback|undo|revert)\b/gim;

/** A name as PostgreSQL keeps it: in quotes as it is, the others in small letters. */
const plain = (name) => (name[0] === '"' ? name.slice(1, -1).replaceAll('""', '"') : name.toLowerCase());
const relation = (first, second) => ({ schema: second ? plain(first) : null, name: plain(second ?? first) });
const keyOf = ({ schema, name }) => JSON.stringify([schema ?? 'public', name]);

function withoutDown(text) {
  let down = false;
  let up = false;
  return text.split('\n').map((line) => {
    const starts = UP.test(line);
    up ||= starts;
    down = DOWN.test(line) || (up && PLAIN_DOWN.test(line)) || (down && !starts);
    return down ? ' '.repeat(line.length) : line;
  }).join('\n');
}

/** What is written between commas, outside the parentheses. */
function pieces(text) {
  const found = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '(') depth += 1;
    else if (text[i] === ')') depth -= 1;
    else if (text[i] === ',' && depth <= 0) {
      found.push(text.slice(from, i));
      from = i + 1;
    }
  }
  return [...found, text.slice(from)];
}

/**
 * The SQL twice, every character in its place. `code`: without comments, a promise in a comment protects
 * nothing. `run`: also without the texts that are only data and the bodies of functions; what EXECUTE and
 * DO run stays.
 */
function readSql(text, depth = 0) {
  let code = '';
  let run = '';
  let i = 0;
  // Quoted text and names are copied whole: two dashes inside them start no comment.
  const quoted = /(?<![\w$])E'(?:\\[\s\S]|''|[^'\\])*'|'(?:''|[^'])*'|"(?:""|[^"])*"/iy;
  const comment = /--[^\n]*/y;
  const dollars = /(?<![\w$])(\$(?:[a-z_]\w*)?\$)([\s\S]*?)\1/iy;
  const tag = /\$(?:[a-z_]\w*)?\$/iy;
  const word = /(?<![\w$])(?:(EXECUTE)|DO)(?![\w$])/iy;
  const copy = /(?<![\w$])COPY\s[^;']{1,2000}?\bFROM\s+stdin\b[^;]{0,500};/iy;
  const at = (pattern) => {
    pattern.lastIndex = i;
    return pattern.exec(text)?.[0];
  };
  const masked = (own) => own.replace(/[^\n]/g, '_');
  // Where each $tag$ stands for the last time: one that does not come back opens nothing.
  const closes = new Map(Array.from(text.matchAll(/(?=(\$(?:[a-z_]\w*)?\$))\$/gi), (match) => [match[1], match.index]));
  // Until the statement ends: does it run the texts that it holds?
  let [runsText, runsBlock] = [false, false];
  while (i < text.length) {
    const c = text[i];
    const opens = c === '$' ? at(tag) : null;
    dollars.lastIndex = i;
    const block = opens && closes.get(opens) > i ? dollars.exec(text) : null;
    if (block) {
      // Text or the body of a DO: what opens in it ends in it.
      const inside = depth < 20 ? readSql(block[2], depth + 1) : { code: block[2], run: masked(block[2]) };
      code += block[1] + inside.code + block[1];
      run += block[1] + (runsBlock ? inside.run.replace(/((?:^|;)\s*)END(?=\s*(?:;|$))/gi, '$1___') : masked(block[2])) + block[1];
      i += block[0].length;
      continue;
    }
    const copied = /c/i.test(c) ? at(copy) : null;
    if (copied) {
      // The rows that follow are data, apostrophes and all.
      const end = text.indexOf('\n\\.', i + copied.length - 1);
      const data = text.slice(i + copied.length, end < 0 ? text.length : end + 3).replace(/[^\n]/g, ' ');
      code += copied + data;
      run += copied + data;
      i += copied.length + data.length;
      continue;
    }
    if (/[ed]/i.test(c)) {
      const found = at(word);
      if (found) [runsText, runsBlock] = [runsText || /^execute$/i.test(found), true];
    } else if (c === ';') [runsText, runsBlock] = [false, false];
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
    const piece = blank ?? at(quoted) ?? c;
    const kept = blank ? blank.replace(/[^\n]/g, ' ') : piece;
    code += kept;
    run += !blank && piece.length > 1 && piece[0] !== '"' && !runsText ? masked(piece) : kept;
    i += piece.length;
  }
  return { code, run };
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

/** What stands in the parenthesis of a clause of the policy that starts at `from` and ends before `limit`; null without that clause. */
function inClause(sql, from, limit, wanted) {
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
    const clause = wanted.exec(text);
    if (!clause) return null;
    const start = clause.index + clause[0].length - 1;
    const close = closing(text, start);
    if (close < text.length || whole) return policy.slice(start + 1, close);
  }
  return policy.slice(policy.search(/\(/) + 1);
}

/** How the clauses of a table and of its statements are read, for one column. */
function patterns(column) {
  const own = String.raw`"?${column}"?`;
  const first = String.raw`\(\s*${own}(?:\s[\w\s]*)?,`;
  return {
    keyed: new RegExp(String.raw`\b(?:UNIQUE|(PRIMARY)\s+KEY)\s*(?:NULLS\s+(?:NOT\s+)?DISTINCT\s*)?(?=${first})\(([^)]*)`, 'i'),
    primary: new RegExp(String.raw`\bPRIMARY\s+KEY\s*\((?:[^)]*[\s,])?${own}[\s,)]`, 'i'),
    indexed: new RegExp(String.raw`^\s*(?:USING\s+\w+\s*)?(?=${first})\(([\s\S]*)`, 'i'),
    column: new RegExp(String.raw`^\s*${own}\s`, 'i'),
    defined: new RegExp(String.raw`^\s*${own}\s[\s\S]*\b(?:NOT\s+NULL|PRIMARY\s+KEY)\b`, 'i'),
    added: new RegExp(String.raw`^\s*ADD\s+(?:COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+)?(?=${own}\s)`, 'i'),
    altered: new RegExp(String.raw`^\s*ALTER\s+(?:COLUMN\s+)?${own}\s+(SET|DROP)\s+NOT\s+NULL\b`, 'i'),
    constraint: new RegExp(String.raw`\bCONSTRAINT\s+(${NAME})`, 'iu'),
    dropped: new RegExp(String.raw`^\s*DROP\s+CONSTRAINT\s+(?:IF\s+EXISTS\s+)?(${NAME})`, 'iu'),
    like: new RegExp(String.raw`^\s*LIKE\s+${RELATION}`, 'iu'),
    renamed: new RegExp(String.raw`^\s*RENAME\s+TO\s+(${NAME})`, 'iu'),
    columnGone: new RegExp(String.raw`^\s*DROP\s+(?:COLUMN\s+)?(?:IF\s+EXISTS\s+)?(?!CONSTRAINT\s)(${NAME})`, 'iu'),
    columnRenamed: new RegExp(String.raw`^\s*RENAME\s+(?:COLUMN\s+)?(?!(?:TO|CONSTRAINT)\s)(${NAME})\s+TO\s+(${NAME})`, 'iu'),
    constraintRenamed: new RegExp(String.raw`^\s*RENAME\s+CONSTRAINT\s+(${NAME})\s+TO\s+(${NAME})`, 'iu'),
    moved: new RegExp(String.raw`^\s*SET\s+SCHEMA\s+(${NAME})`, 'iu'),
  };
}

/** The tables that the migration creates and leaves, each as its last statement left it. */
function tablesOf(text, column) {
  const up = withoutDown(text);
  const { code, run } = readSql(up);
  const undoing = [...up.matchAll(UNDO)].map(({ index }) => index);
  // Where names without a schema are looked for, from each place on. What SET LOCAL says ends with its transaction.
  const paths = [{ from: 0, schemas: ['public'] }];
  let session = paths[0];
  for (const match of run.matchAll(/(?:^|;)\s*(?:SET\s+(LOCAL\s+|SESSION\s+)?search_path\s*(?:=|\bTO\b)\s*|RESET\s+search_path\b|(COMMIT|ROLLBACK|END)\b(?=\s*(?:;|WORK\b|TRANSACTION\b|$)))/gi)) {
    const from = match.index + match[0].length;
    const list = /search_path\s*(?:=|\bTO\b)\s*$/i.test(match[0]) ? code.slice(from, from + 500).split(';')[0].split(',').map((item) => item.trim().replace(/^(['"])(.*)\1$/, '$2')) : [];
    const named = list.filter((name) => /^[\p{L}_][\p{L}\p{N}_$-]*$/u.test(name) && !/^default$/i.test(name));
    const path = match[2] ? session : { schemas: named.length ? named.map((name) => name.toLowerCase()) : ['public'], told: true };
    if (!/^local/i.test(match[1] ?? '')) session = path;
    paths.push({ ...path, from });
  }
  const read = patterns(column);
  const live = new Map();
  const named = (name) => live.get(name) ?? [];
  const pathAt = (index) => paths.findLast(({ from }) => from <= index);
  const schemaAt = (index) => pathAt(index).schemas[0];
  const exact = (schema, name) => named(name).find((table) => table.schema === schema);
  // Without a schema the first of the path; when no path was told it may be the only one there is.
  const find = ({ schema, name }, index, guess = true) => {
    if (schema) return exact(schema, name);
    const { schemas, told } = pathAt(index);
    for (const one of schemas) if (exact(one, name)) return exact(one, name);
    return guess && !told && named(name).length === 1 ? named(name)[0] : undefined;
  };
  const remove = (table) => live.set(table.name, named(table.name).filter((item) => item !== table));
  const add = (table) => {
    live.set(table.name, [...named(table.name), table]);
    table.own.push(keyOf(table));
  };
  const columnsOf = (list) => pieces(list).map((item) => new RegExp(String.raw`^\s*(${NAME})`, 'u').exec(item)?.[1]).filter(Boolean).map(plain);
  const define = (table, piece, index, explicit = false) => {
    // LIKE copies NOT NULL always and the indexes when asked, never the protection. Of a table made elsewhere nothing is known: it was judged there.
    const like = read.like.exec(piece);
    if (like) {
      // The column is written here as well: it is not among the copied ones.
      if (explicit) return;
      const source = find(relation(like[1], like[2]), index);
      table.notNull ||= source ? source.notNull : true;
      if (/\bINCLUDING\s+(?:ALL|INDEXES)\b/i.test(piece) && !/\bEXCLUDING\s+INDEXES\b/i.test(piece)) table.indexes.push(...(source?.indexes ?? [{ columns: [] }]).map(({ columns }) => ({ name: '', columns })));
      return;
    }
    table.notNull ||= read.defined.test(piece) || read.primary.test(piece);
    const key = read.keyed.exec(piece);
    if (!key) return;
    const columns = columnsOf(key[2]);
    // The name that PostgreSQL gives when nobody does.
    const given = read.constraint.exec(piece)?.[1];
    table.indexes.push({ name: given ? plain(given) : key[1] ? `${table.name}_pkey` : `${[table.name, ...columns].join('_')}_key`, columns });
  };
  const withPolicy = (table, { act, policy }, from, limit) => {
    const name = plain(policy);
    if (act === 'DROP') {
      table.policies = table.policies.filter((item) => item.name !== name);
      return;
    }
    const using = inClause(code, from, limit, /\bUSING\s*\(/i);
    const check = inClause(code, from, limit, /\bWITH\s+CHECK\s*\(/i);
    const rest = hidden(code.slice(from, limit));
    if (act === 'CREATE') table.policies.push({ name, column, table: table.name, command: /^\s*(?:AS\s+\w+\s+)?FOR\s+(\w+)/i.exec(rest)?.[1].toLowerCase() ?? 'all', using, check });
    else {
      const renamed = read.renamed.exec(rest)?.[1];
      for (const item of table.policies.filter((own) => own.name === name)) Object.assign(item, { using: using ?? item.using, check: check ?? item.check, name: renamed ? plain(renamed) : item.name, ...(using !== null && { table: table.name }) });
    }
  };
  const renameIndex = (table, from, to) => {
    for (const item of table.indexes) if (item.name === from) item.name = to;
  };
  let renames = 0;
  const alter = (table, actions, index) => {
    for (const action of pieces(actions)) {
      const dropped = read.dropped.exec(action)?.[1];
      if (dropped) table.indexes = table.indexes.filter(({ name }) => name !== plain(dropped));
      else define(table, action.replace(read.added, ''));
      const gone = dropped ? null : read.columnGone.exec(action)?.[1];
      const [, was, is] = (read.columnRenamed.exec(action) ?? []).map((name) => name && plain(name));
      if ((gone && plain(gone) === column) || was === column) Object.assign(table, { notNull: false, indexes: [], policies: [] });
      else if (gone) table.indexes = table.indexes.filter(({ columns }) => !columns.includes(plain(gone)));
      else if (is === column && isColumnName(was) && (renames += 1) <= 5) {
        // The column had another name until here: what was said of that name is said of this one.
        const same = tablesOf(up.slice(0, index), was).find((item) => keyOf(item) === keyOf(table));
        if (same) Object.assign(table, { notNull: same.notNull, policies: same.policies, indexes: same.indexes.map((item) => ({ ...item, columns: item.columns.map((name) => (name === was ? column : name)) })) });
      } else if (was) for (const item of table.indexes) item.columns = item.columns.map((name) => (name === was ? is : name));
      const other = read.constraintRenamed.exec(action);
      if (other) renameIndex(table, plain(other[1]), plain(other[2]));
      const change = read.altered.exec(action);
      if (change) table.notNull = change[1].toUpperCase() === 'SET';
      for (const [, word] of action.matchAll(/\b(ENABLE|DISABLE|NO\s+FORCE|FORCE)\s+ROW\s+LEVEL\s+SECURITY\b/gi)) {
        if (/able$/i.test(word)) table.enabled = /^enable$/i.test(word);
        else table.forced = /^force$/i.test(word);
      }
      const [renamed, moved] = [read.renamed.exec(action)?.[1], read.moved.exec(action)?.[1]];
      if (renamed || moved) {
        remove(table);
        if (renamed) table.name = plain(renamed);
        if (moved) table.schema = plain(moved);
        add(table);
      }
    }
  };
  // An index is in the schema of its table, and two schemas may have one with the same name.
  const indexOwners = new Map();
  const ownIndex = (name, table) => indexOwners.set(name, [...(indexOwners.get(name) ?? []).filter((item) => item !== table), table]);
  const ownerOf = ({ schema, name }, index) => {
    const owners = (indexOwners.get(name) ?? []).filter((table) => table.indexes.some((item) => item.name === name));
    if (schema) return owners.find((table) => table.schema === schema);
    const { schemas, told } = pathAt(index);
    return owners.find((table) => schemas.includes(table.schema)) ?? (!told && owners.length === 1 ? owners[0] : undefined);
  };
  const drop = (kind, list, index) => {
    for (const item of pieces(list)) {
      const match = new RegExp(String.raw`^\s*${RELATION}`, 'iu').exec(item);
      if (!match) continue;
      const own = relation(match[1], match[2]);
      if (kind === 'TABLE') {
        const table = find(own, index, false);
        if (table && !undoing.some((heading) => heading > table.made && heading < index)) remove(table);
      } else {
        const table = ownerOf(own, index);
        if (table) table.indexes = table.indexes.filter(({ name }) => name !== own.name);
      }
    }
  };

  const events = [...[...run.matchAll(CREATE_TABLE)].map((match) => ({ match, kind: 'create' })), ...[...run.matchAll(ABOUT)].map((match) => ({ match, kind: 'about' })), ...[...run.matchAll(DROP)].map((match) => ({ match, kind: 'drop' })), ...[...run.matchAll(RENAME_INDEX)].map((match) => ({ match, kind: 'index' }))].sort((a, b) => a.match.index - b.match.index);
  for (const [i, { match, kind }] of events.entries()) {
    const from = match.index + match[0].length;
    // A statement ends where the next one starts.
    const limit = events[i + 1]?.match.index ?? code.length;
    const rest = () => hidden(code.slice(from, limit)).split(';')[0];
    if (kind === 'drop') drop(match[1].toUpperCase(), rest(), match.index);
    else if (kind === 'index') {
      const own = relation(match[1], match[2]);
      const table = ownerOf(own, match.index);
      if (!table) continue;
      renameIndex(table, own.name, plain(match[3]));
      ownIndex(plain(match[3]), table);
    } else if (kind === 'create') {
      const own = relation(match[1], match[2]);
      own.schema ??= schemaAt(match.index);
      // IF NOT EXISTS: the first one stays.
      if (exact(own.schema, own.name)) continue;
      // The line above CREATE TABLE; a table on the first line has none.
      const lineStart = match.index ? run.lastIndexOf('\n', match.index - 1) : -1;
      const previousLine = lineStart < 1 ? '' : text.slice(run.lastIndexOf('\n', lineStart - 1) + 1, lineStart);
      const table = { ...own, made: match.index, own: [], exempt: OVERRIDE.test(previousLine), notNull: false, enabled: false, forced: false, indexes: [], policies: [] };
      // Made AS a query it has no list: what it takes from there is not known.
      const body = match[3] ? hidden(code.slice(from - 1, limit)) : '()';
      const list = pieces(body.slice(1, closing(body, 0)));
      const explicit = list.some((piece) => read.column.test(piece));
      for (const piece of list) define(table, piece, match.index, explicit);
      add(table);
    } else {
      const { alter: alters, act, index } = match.groups;
      const table = find(relation(...match.slice(-2)), match.index);
      if (!table) continue;
      if (act) withPolicy(table, { ...match.groups, act: act.toUpperCase() }, from, limit);
      else if (alters) alter(table, rest(), match.index);
      else if (read.indexed.test(rest())) {
        const list = `(${read.indexed.exec(rest())[1]}`;
        const columns = columnsOf(list.slice(1, closing(list, 0)));
        const name = index ? plain(index) : `${[table.name, ...columns].join('_')}_idx`;
        table.indexes.push({ name, columns });
        ownIndex(name, table);
      }
    }
  }
  return [...live.values()].flat();
}

/** The tables that a piece of a migration creates or says something of. */
export function tablesIn(text) {
  const { run } = readSql(text);
  return new Set([...[...run.matchAll(CREATE_TABLE)].map((match) => relation(match[1], match[2])), ...[...run.matchAll(ABOUT)].map((match) => relation(...match.slice(-2)))].map(keyOf));
}

/** [{ tables, own, missing, message }]: `tables` are names of `tablesIn`, null when the choices of the project are wrong; `own` are only those with the right schema. */
export function rlsFindings(text, column, expression = null) {
  // The choices of the project are read by people: a wrong one is told, and breaks no hook.
  const wrong = !isColumnName(column) ? 'tenantColumn' : expression !== null && (typeof expression !== 'string' || !namesSession(expression, column)) ? 'tenantPolicy' : null;
  if (wrong) return text.search(CREATE_TABLE) < 0 ? [] : [{ tables: null, own: [], missing: [], message: `${wrong} in harness.config.json non è valida${wrong === 'tenantColumn' ? ' (un nome in minuscolo, come organization_id)' : ''}: correggila, senza non si può giudicare l'isolamento` }];
  const all = tablesOf(text, column);
  const known = new Set(all.flatMap(({ own }) => own));
  return all.filter(({ exempt }) => !exempt).flatMap(({ name, own, notNull, enabled, forced, indexes, policies }) => {
    // Only these let read. Where nobody reads, or only who a function of the project says, what is written has to be of the customer.
    const readers = policies.filter(({ command, using }) => using !== null && ['all', 'select'].includes(command));
    const isolated = (readers.every(({ using }) => asksProject(using)) ? policies : readers).some((policy) => isolates(policy.using ?? policy.check ?? '', policy, expression));
    const missing = [];
    if (!notNull) missing.push(`${column} NOT NULL`);
    if (!enabled) missing.push('ENABLE ROW LEVEL SECURITY');
    if (!forced) missing.push('FORCE ROW LEVEL SECURITY');
    if (!isolated) missing.push(expression ? `policy con ${column} = ${expression}` : `policy che confronta ${column} con il cliente della sessione quando si legge, per esempio ${column} = funzione()`);
    if (!indexes.length) missing.push(`indice composito che inizia da ${column}`);
    // Without a schema the name may be this one, unless there is a public one.
    const alias = keyOf({ name });
    return missing.length ? [{ tables: known.has(alias) ? own : [...own, alias], own, missing, message: `${name}: manca ${missing.join(', ')}` }] : [];
  });
}

export const rlsProblems = (...args) => rlsFindings(...args).map(({ message }) => message);
