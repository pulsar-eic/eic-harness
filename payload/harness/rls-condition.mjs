// Whether the condition of an RLS policy ties a row to the customer of the session. Naming the column is
// not enough: `tenant_id IS NOT NULL` shows every customer's rows to everybody. The condition is read as
// PostgreSQL would read it (or, and, not, comparisons, subqueries), not searched for words. It is still a
// reading, not a proof: what an OR lets through, what a function answers and the isolation of the table
// named in a subquery are for the review.
const TOKEN = /'(?:''|[^'])*'|(?:"(?:""|[^"])*"|[a-z_\u0080-\uffff][\w$\u0080-\uffff]*)(?:\s*\.\s*(?:"(?:""|[^"])*"|[a-z_\u0080-\uffff][\w$\u0080-\uffff]*))*|\d+(?:\.\d+)?|::|[-+*/<>=~!@#%^&|?:]+|[^\s]/gi;
const ROLES = new Set(['current_user', 'session_user', 'current_role', 'user']);
const WORDS = new Set('and or not in is as on from where select exists any all some array case when then else end join using distinct between like ilike null true false union intersect except with'.split(' '));
/** They say of a value only what the value says: a call of theirs knows nothing of the session. */
const THROUGH = new Set(['any', 'all', 'some', 'array', 'cast', 'coalesce', 'nullif', 'in', 'exists', 'and', 'or', 'not', 'select', 'where', 'on', 'from', 'when', 'then', 'else', 'case', 'is', 'as', 'join', 'using']);
/** Functions of PostgreSQL that take a value and know nothing of who is asking. */
const PLAIN = /^(?:lower|upper|length|char_length|md5|abs|isfinite|trim|btrim|ltrim|rtrim|left|right|substr|substring|concat|concat_ws|replace|to_char|to_json|to_jsonb|greatest|least|row|quote_literal|quote_ident|hashtext|uuid|text|round|floor|ceil|mod|sign|num_nulls|num_nonnulls|starts_with|octet_length|bit_length|ascii|reverse|initcap|overlay|translate|position|strpos|cardinality|array_length|pg_typeof|encode|decode|sha256|hashtextextended|format|json_build_object|jsonb_build_object|to_number|now|clock_timestamp|random|gen_random_uuid|uuid_generate_v4)$/;
/** Of these, the ones that keep two different customers different. */
const WHOLE = /^(?:pg_catalog\.)?(?:lower|upper|concat|concat_ws|trim|btrim|text|uuid|md5|sha256)$/;
/** They give a row even when they find none. */
const TOTALS = /^(?:count|sum|min|max|avg|bool_or|bool_and|every|array_agg|json_agg|jsonb_agg|string_agg)$/;
// Deeper than anybody writes: the rest of such a condition is not judged, and isolates nothing.
const DEEP = 100;

const last = (name) => name.slice(name.lastIndexOf('.') + 1);
const word = (node, text) => node?.type === 'word' && (text === undefined || node.text === text);
/** A name of the catalogue is the same function without its schema. */
const knowsNothing = (name) => PLAIN.test(name.replace(/^pg_catalog\./, ''));
/** varchar(8) of two different customers may be the same text; a uuid takes 36. */
const cuts = (type, length) => type === 'boolean' || type === 'bool' || (/^(?:pg_catalog\.)?(?:"char"|char|character|character varying|varchar|bpchar|bit|name)$/.test(type) && (length === null ? /char"?$|character$|bit$/.test(type) && !/varchar$|bpchar$/.test(type) : length < 36));
const isCall = (nodes, i) => word(nodes[i]) && nodes[i + 1]?.type === 'group' && nodes[i + 1].open === '(' && !THROUGH.has(nodes[i].text);
const SETS = ['union', 'intersect', 'except'];
const isQuery = (nodes) => nodes.some((node) => node.type === 'word' && SETS.includes(node.text)) || ((word(nodes[0], 'select') || word(nodes[0], 'with')) && nodes.some((node) => word(node, 'from') || word(node, 'where')));

const constant = (node) => word(node, 'true') || word(node, 'false') || word(node, 'null') || /^'(?:t|f|true|false)'$/i.test(node?.type === 'text' ? node.text : '');

/** What a list of nodes holds: the column outside subqueries, something the session decides, something that loses a part of the value. */
function holds(nodes, { column }) {
  const found = { column: false, session: false, cut: false };
  nodes.forEach((node, i) => {
    if (node.type === 'group') {
      if (node.query) found.session = true;
      else found.column ||= node.column;
      found.session ||= node.session;
      found.cut ||= node.cut;
    } else if (node.type === 'sign') found.cut ||= node.text === '::';
    else if (node.type === 'word') {
      found.cut ||= isCall(nodes, i) && !WHOLE.test(node.text);
      if (isCall(nodes, i) ? !knowsNothing(node.text) : ROLES.has(node.text)) found.session = true;
      else if (!isCall(nodes, i) && !WORDS.has(node.text) && !word(nodes[i - 1], 'as') && nodes[i + 1]?.text !== '=>') {
        found.column ||= last(node.text) === column;
      }
    }
  });
  return found;
}

/** The condition as nested groups, without casts and collations. */
function parse(sql, names) {
  const tokens = sql.match(TOKEN) ?? [];
  const stack = [{ nodes: [] }];
  const close = () => {
    const { open, nodes } = stack.pop();
    stack.at(-1).nodes.push({ type: 'group', open, nodes, query: isQuery(nodes), ...holds(nodes, names) });
  };
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    const { nodes } = stack.at(-1);
    const next = (at) => tokens[at]?.toLowerCase();
    if (token === '::') {
      let type = next((i += 1)) ?? '';
      if ((type === 'character' && next(i + 1) === 'varying') || (type === 'double' && next(i + 1) === 'precision')) type += ` ${next((i += 1))}`;
      // Two customers that a cast makes equal: what is left is not the column any more. true::boolean is true.
      if (!(/^bool(?:ean)?$/.test(type) && constant(nodes.at(-1))) && cuts(type, next(i + 1) === '(' ? Number(next(i + 2)) : null)) nodes.push({ type: 'sign', text: '::' });
      if (next(i + 1) === '(') while (i + 1 < tokens.length && next((i += 1)) !== ')');
      if (['with', 'without'].includes(next(i + 1)) && next(i + 2) === 'time') i += 3;
      while (next(i + 1) === '[') while (i + 1 < tokens.length && next((i += 1)) !== ']');
    } else if (token === '(' || token === '[') stack.push({ open: token, nodes: [] });
    else if (token === ')' || token === ']') {
      // A parenthesis too many closes the condition.
      while (stack.at(-1).open === 'case') close();
      if (stack.length === 1) break;
      close();
    } else if (token[0] === "'") nodes.push({ type: 'text', text: token });
    else if (/^["a-z_\u0080-\uffff]/i.test(token)) {
      const text = token.replace(/"((?:""|[^"])*)"|[^"]+/g, (part, quoted) => quoted ?? part.toLowerCase().replace(/\s/g, ''));
      // "user" is a column with that name, not who is asking.
      if (token[0] === '"' && (ROLES.has(text) || WORDS.has(text) || THROUGH.has(text))) nodes.push({ type: 'word', text: `"${text}"` });
      else if (text === 'collate') i += 1;
      else if (text === 'operator' && tokens[i + 1] === '(') {
        // OPERATOR(pg_catalog.=) is =.
        const end = tokens.indexOf(')', i);
        if (end > i) {
          nodes.push({ type: 'sign', text: tokens[end - 1].replace(/^\./, '') });
          i = end;
        }
      }
      else if (text === 'case') stack.push({ open: 'case', nodes: [] });
      else if (text === 'end' && stack.at(-1).open === 'case') close();
      else nodes.push({ type: 'word', text });
    } else nodes.push({ type: 'sign', text: token });
  }
  while (stack.length > 1) close();
  return stack[0].nodes;
}

function split(nodes, ...separators) {
  const parts = [[]];
  for (const node of nodes) {
    if (node.type !== 'group' && node.type !== 'text' && separators.includes(node.text)) parts.push([]);
    else parts.at(-1).push(node);
  }
  return parts;
}

/** The queries that UNION, INTERSECT and EXCEPT put together, and how many of them have to hold. */
function branches(nodes) {
  const sets = new Set(nodes.filter((node) => node.type === 'word' && SETS.includes(node.text)).map(({ text }) => text));
  const parts = split(nodes, ...SETS).map((part, i) => (i && ['all', 'distinct'].includes(part[0]?.text) ? part.slice(1) : part)).map((part) => (isQuery(part) ? part : bare(part)));
  const only = (name) => sets.size === 1 && sets.has(name);
  // What EXCEPT takes away opens nothing; of an INTERSECT one is enough.
  return { parts: only('except') ? parts.slice(0, 1) : parts, one: only('intersect') };
}

/** HAVING count(*) > 0: a group of no rows is refused. */
const someRows = (nodes) => word(nodes[0], 'count') && nodes[1]?.type === 'group' && nodes.length === 4 && ((nodes[2].text === '>' && /^\d+$/.test(nodes[3].text)) || (nodes[2].text === '>=' && /^[1-9]\d*$/.test(nodes[3].text)));

/** The conditions that every row of a query satisfies. An outer join keeps the rows that its ON refuses. */
function conditionsOf(nodes) {
  const WORDS_OF_JOIN = ['join', 'left', 'right', 'inner', 'full', 'cross', 'outer'];
  let joins = [];
  let where = [];
  let to = [];
  let using = [];
  let kind = null;
  nodes.forEach((node, i) => {
    const text = node.type === 'word' && !isCall(nodes, i) ? node.text : null;
    if (WORDS_OF_JOIN.includes(text)) {
      if (text === 'join') {
        // Here also the rows found so far may be missing.
        if (kind === 'right' || kind === 'full') joins = [];
        joins.push({ kind, source: [], on: [], using: [] });
        to = joins.at(-1).source;
        kind = null;
      } else if (text !== 'outer') kind = text;
    } else if (text === 'on' && joins.length) to = joins.at(-1).on;
    else if (text === 'using' && joins.length) to = joins.at(-1).using;
    else if (text === 'where') to = where;
    else if (['group', 'order', 'limit', 'having', 'offset', 'fetch', 'for'].includes(text)) to = [];
    else to.push(node);
  });
  where = bare(where);
  // LEFT JOIN m … WHERE m.id IS NOT NULL, or m.user_id = …: the missing rows are refused after all.
  const wanted = (alias) => split(where, 'or').length === 1 && split(where, 'and').some((part) => {
    const own = bare(part);
    const of = (side) => side.length === 1 && side[0].type === 'word' && side[0].text.startsWith(`${alias}.`);
    const sides = split(own, '=');
    return (sides.length === 2 && sides.some((side) => of(bare(side)))) || (own.length === 4 && of(own.slice(0, 1)) && ['is', 'not', 'null'].every((text, at) => word(own[at + 1], text)));
  });
  const holding = joins.filter(({ kind: how, source }) => how === null || how === 'inner' || (how === 'left' && source.length && wanted(last(source.at(-1).text ?? ''))));
  return { conditions: [where, ...holding.map(({ on }) => on)].filter((own) => own.length), using: holding.flatMap((join) => join.using) };
}

/** ((a)) is a, (SELECT a AS b) is a, CAST(a AS text) is a. A list stays a list. */
function bare(nodes) {
  for (;;) {
    if (nodes.length === 2 && word(nodes[0], 'row') && nodes[1].type === 'group') return [nodes[1]];
    if (nodes.length === 1 && nodes[0].type === 'group' && nodes[0].open === '(' && (nodes[0].query || !nodes[0].nodes.some(({ text }) => text === ','))) nodes = nodes[0].nodes;
    else if (word(nodes[0], 'select') && word(nodes[1], 'select')) return [];
    else if (word(nodes[0], 'select') && !isQuery(nodes)) nodes = split(nodes.slice(1), 'as')[0];
    else if (nodes.length === 2 && word(nodes[0], 'cast') && nodes[1].type === 'group') {
      const [value, type = []] = split(nodes[1].nodes, 'as');
      if (value.length === 1 && constant(value[0])) return value;
      const size = type.find((node) => node.type === 'group');
      if (cuts(type.filter((node) => node.type === 'word').map(({ text }) => text).join(' '), size ? Number(size.nodes[0]?.text) : null)) return nodes;
      nodes = value;
    }
    else return nodes;
  }
}

/** A query as people write it: PostgreSQL prints profiles.id for id, and a parenthesis around each condition. */
function asWritten(nodes) {
  const from = isQuery(nodes) ? nodes.findIndex((node) => word(node, 'from')) : -1;
  if (from < 0) return nodes;
  const after = nodes.findIndex((node, i) => i > from && word(node) && ['where', 'group', 'order', 'limit', 'having', 'offset', 'fetch', 'for', ...SETS].includes(node.text));
  const source = nodes.slice(from + 1, after < 0 ? nodes.length : after);
  let own = nodes;
  if (source.length === 1 && word(source[0]) && !nodes.some((node) => node.type === 'word' && SETS.includes(node.text))) {
    const prefix = `${last(source[0].text)}.`;
    const strip = (node) => (node.type === 'group' ? (node.query ? node : { ...node, nodes: node.nodes.map(strip) }) : word(node) && node !== source[0] && node.text.startsWith(prefix) ? { ...node, text: node.text.slice(prefix.length) } : node);
    own = nodes.map(strip);
  }
  const where = own.findIndex((node) => word(node, 'where'));
  if (where < 0) return own;
  const stop = own.findIndex((node, i) => i > where && word(node) && ['group', 'order', 'limit', 'having', 'offset', 'fetch', 'for', ...SETS].includes(node.text));
  const end = stop < 0 ? own.length : stop;
  const condition = bare(own.slice(where + 1, end));
  const parts = split(condition, 'or').length > 1 ? [condition] : split(condition, 'and').map((part) => (split(bare(part), 'or').length > 1 ? part : bare(part)));
  return [...own.slice(0, where + 1), ...parts.flatMap((part, i) => (i ? [{ type: 'word', text: 'and' }, ...part] : part)), ...own.slice(end)];
}

/** One way to write an expression, to compare two. Too deep to be read, it is equal to nothing: it throws. */
function written(nodes, depth = 0) {
  if (depth > DEEP) throw new RangeError('expression too deep');
  const own = asWritten(bare(nodes));
  return own.map((node, i) => {
    if (node.type !== 'group') return node.type === 'word' ? node.text.replace(/^public\./, '') : node.text;
    if (word(own[i - 1]) && !WORDS.has(own[i - 1].text)) return `(${split(node.nodes, ',').map((part) => written(part, depth + 1)).join(',')})`;
    if (node.open === '[') return `[${written(node.nodes, depth + 1)}]`;
    if (node.open === 'case') return `case(${written(node.nodes, depth + 1)})`;
    const items = split(node.nodes, ',');
    if (items.length > 1 && !node.query) return `(${items.map((part) => written(part, depth + 1)).join(',')})`;
    const inner = bare([node]);
    // (a -> 'b') ->> 'c' is read from the left anyway: pg_dump writes the parenthesis, people do not.
    const arrows = (nodes) => nodes.filter(({ type }) => type === 'sign').every(({ text }) => /^->>?$/.test(text));
    if (i === 0 && own.length > 1 && arrows(own) && arrows(inner)) return written(inner, depth + 1);
    return inner.length === 1 || (inner.length === 2 && isCall(inner, 0)) ? written(inner, depth + 1) : `(${written(node.nodes, depth + 1)})`;
  }).join(' ');
}

const same = (a, b) => a.length === 1 && b.length === 1 && a[0].type !== 'group' && a[0].type === b[0].type && a[0].text === b[0].text;

const no = (nodes) => nodes.length === 1 && (word(nodes[0], 'false') || word(nodes[0], 'null') || /^'(?:f|false)'$/i.test(nodes[0].text ?? ''));

/** true, 1 = 1, and what is made of them: it lets everything through. */
function always(nodes, depth = 0) {
  const own = bare(nodes);
  if (depth > DEEP || !own.length) return false;
  for (const [separator, every] of [['or', 'some'], ['and', 'every']]) {
    const parts = split(own, separator);
    if (parts.length > 1) return parts[every]((part) => always(part, depth + 1));
  }
  const sides = split(own, '=');
  return (own.length === 1 && (word(own[0], 'true') || /^'(?:t|true)'$/i.test(own[0].text ?? ''))) || (sides.length === 2 && same(bare(sides[0]), bare(sides[1])));
}

/** A name that PostgreSQL takes without quotes, and that can stand in an expression as it is. */
export const isColumnName = (name) => typeof name === 'string' && /^[a-z_][a-z0-9_]*$/.test(name);

/** Whether `expression` may stand for the customer of the session: something says who is asking, and it is not the row. */
export function namesSession(expression, column) {
  const nodes = parse(expression, { column });
  const { column: row, session } = holds(nodes, { column });
  const own = bare(nodes);
  // A value, not a comparison; the one inside a subquery is its own business.
  return session && !row && (isQuery(own) || !own.some(({ type, text }) => type === 'sign' && /^(?:[=<>]|[<>!]=|<>)$/.test(text)));
}

/** app.is_admin() OR app.is_support(): nothing but answers of functions of the project, which a reading does not know; false opens nothing. */
export function asksProject(condition) {
  const asks = (nodes, depth = 0) => {
    const own = bare(nodes);
    const parts = split(own, 'and', 'or');
    if (parts.length > 1) return depth < DEEP && parts.every((part) => asks(part, depth + 1));
    return no(own) || (own.length === 2 && isCall(own, 0) && !own[0].text.startsWith('pg_catalog.') && !knowsNothing(own[0].text));
  };
  return asks(parse(condition, { column: null }));
}

/**
 * @param names { column, table }: the column of the customer, and the table of the policy
 * @param expression tenantPolicy: with it, only the column equal to that expression isolates
 */
export function isolates(condition, { column, table }, expression) {
  const names = { column, table };
  if (expression && !namesSession(expression, column)) return false;
  let wanted = null;

  const columnOf = (nodes) => (nodes.length === 1 && word(nodes[0]) && !WORDS.has(nodes[0].text) && !ROLES.has(nodes[0].text) ? nodes[0].text : null);
  const ownRow = (name) => name !== null && last(name) === column && (!name.includes('.') || last(name.slice(0, name.lastIndexOf('.'))) === table);
  // In a subquery the column of another table counts as well, as when the parent of the row is compared.
  const isColumn = (nodes, inside) => {
    const name = columnOf(nodes);
    if (!inside) return ownRow(name);
    return name !== null && last(name) === column && (inside.linked || (name.includes('.') && ownRow(name)));
  };
  // p.id = project_id: the subquery is about this row, not about any row that suits the user.
  const links = (nodes, depth = 0) => {
    const own = bare(nodes);
    if (depth > DEEP || isQuery(own)) return false;
    const parts = split(own, 'and', 'or');
    if (parts.length > 1) return parts.some((part) => links(part, depth + 1));
    const sides = split(own, '=').map((side) => columnOf(bare(side)));
    if (sides.length !== 2 || sides.includes(null)) return false;
    // m.id = id: both are of the subquery, which has an id as well.
    const outer = (name, other) => (name.includes('.') ? name.split('.').at(-2) === table : last(other) !== name);
    return outer(sides[0], sides[1]) || outer(sides[1], sides[0]);
  };
  // tenant_id IN (SELECT invoices.tenant_id …): the row compared with itself, also inside ANY and ARRAY.
  const itself = (nodes) => {
    if (isQuery(nodes)) {
      const { parts, one } = branches(nodes);
      const own = (part) => {
        const [first] = selected(part);
        return Boolean(first?.text?.includes('.')) && ownRow(columnOf([first]));
      };
      return one ? parts.every(own) : parts.some(own);
    }
    return nodes.length === 2 && ['any', 'some', 'array'].includes(nodes[0].text) && nodes[1].type === 'group' && itself(bare(nodes[1].nodes));
  };
  // What a query gives back, without the name it gives to it.
  const selected = (nodes) => {
    const list = split(nodes.slice(nodes.findIndex((node) => word(node, 'select')) + 1), 'from')[0];
    const from = !word(list[0], 'distinct') ? 0 : word(list[1], 'on') ? 3 : 1;
    return bare(split(list.slice(from), 'as')[0]);
  };
  // app.is_member(tenant_id): a function of the project that is told whose row it is.
  const answers = (nodes, inside) => !wanted && (!inside || inside.linked) && nodes.length === 2 && isCall(nodes, 0) && !nodes[0].text.startsWith('pg_catalog.') && !knowsNothing(nodes[0].text) && nodes[1].column;

  // (SELECT count(*) = 0 …) finds the members and lets in the others: it has to say yes only to a row found.
  const affirms = (nodes) => branches(nodes).parts.every((part) => {
    const given = selected(part);
    if (!given.length || no(given)) return false;
    if (given.some((node) => word(node, 'not') || word(node, 'or'))) return false;
    if (!given.some((node, i) => isCall(given, i) && TOTALS.test(node.text))) return true;
    return part.some((node) => word(node, 'group')) || someRows(given) || /^(?:bool_or|bool_and|every)$/.test(given[0].text) && given.length === 2;
  });

  // The parent of the row and a member of its customer, put together on the column of the customer.
  const throughParent = (conditions, using, known) => {
    const sides = conditions.flatMap((own) => split(bare(own), 'and')).map((part) => bare(part)).filter((part) => !part.some((node) => word(node, 'or') || word(node, 'not'))).map((part) => split(part, '=').map((side) => bare(side))).filter((pair) => pair.length === 2);
    const joined = using.some((node) => node.column) || sides.some(([a, b]) => {
      const names = [columnOf(a), columnOf(b)];
      return names.every((name) => name?.includes('.') && !ownRow(name)) && names.some((name) => last(name) === column) && names[0].split('.').at(-2) !== names[1].split('.').at(-2);
    });
    return joined && (known || sides.some(([a, b]) => [[a, b], [b, a]].some(([mine, who]) => columnOf(mine) !== null && !ownRow(columnOf(mine)) && columnOf(who) === null && holds(who, names).session && !holds(who, names).column)));
  };

  // `outer`: the rows are of this row already; `parent`: the query around is of its parent; `known`: what comes out is compared with who is asking.
  function query(nodes, depth, { outer = false, parent = false, known = false } = {}) {
    const { parts, one } = branches(nodes);
    return parts[one ? 'some' : 'every']((part) => {
      const from = part.findIndex((node) => word(node, 'from'));
      if (from < 0) {
        // SELECT 1 WHERE …: no other table, the column is the one of this row.
        const where = part.findIndex((node) => word(node, 'where'));
        return where >= 0 && judge(part.slice(where + 1), null, depth + 1);
      }
      // The same table again: the row finds itself, and everybody sees it.
      const again = part.some((node, i) => i > from && word(node) && last(node.text) === table && (['from', 'join'].includes(part[i - 1].text) || part[i - 1].text === ','));
      // Without GROUP BY, HAVING makes one row of no rows: NOT EXISTS in other words.
      const having = part.findIndex((node) => word(node, 'having'));
      if (having >= 0 && !part.some((node) => word(node, 'group')) && !someRows(part.slice(having + 1))) return false;
      const { conditions, using } = conditionsOf(part.slice(from));
      const linked = outer || conditions.some((own) => links(own));
      if (!wanted && (linked || parent) && throughParent(conditions, using, known)) return true;
      return conditions.some((own) => judge(own, { itself: again, linked }, depth + 1));
    });
  }

  function compare(a, b, sign, inside, depth) {
    if (wanted) return ['=', 'in'].includes(sign) && isColumn(a, inside) && written(b) === wanted;
    const other = holds(b, names);
    // = ALL of an empty list is true for every row.
    const session = !itself(b) && !word(b[0], 'all') && (isQuery(b) || (other.session && !other.column));
    if (sign === '?') return isColumn(b, inside) && holds(a, names).session;
    // How many, or how much: app.role_level(tenant_id) >= 2, (SELECT count(*) …) > 0.
    if (sign === '>' || sign === '>=') return !other.column && !session && (answers(a, inside) || (isQuery(a) && written(b) === (sign === '>' ? '0' : '1') && query(a, depth + 1)));
    // ARRAY[column] @> nobody is true: only what is contained in the session, or meets it, isolates.
    if (sign !== '=' && sign !== 'in') return sign !== '@>' && ['array', 'to_jsonb', 'jsonb_build_array'].includes(a[0]?.text) && Boolean(a[1]?.column) && session;
    if (isColumn(a, inside) && session) return true;
    const list = a.length === 1 && a[0].type === 'group' ? split(a[0].nodes, ',') : [];
    const values = b.length === 1 && b[0].type === 'group' ? split(b[0].nodes, ',') : [];
    if (answers(a, inside) && !other.column && !no(b) && !values.some((value) => no(bare(value)))) return true;
    // One role for each customer, or the same name in small letters, when the name of the role is made from the column.
    const own = holds(a, names);
    if (sign === '=' && !inside && a.length > 1 && own.column && !own.session && !own.cut && session && !word(a[0], 'array') && !word(a[0], 'coalesce')) return true;
    if (inside && !inside.itself) {
      // The row of another table: who is a member, the parent of this row. It has an isolation of its own.
      const [mine, theirs] = [columnOf(a), columnOf(word(b[0], 'any') && b[1]?.type === 'group' ? bare(b[1].nodes) : b)];
      if (ownRow(mine) && theirs !== null && !ownRow(theirs) && (mine.includes('.') || last(theirs) !== column)) return true;
    }
    const at = list.findIndex((item) => isColumn(bare(item), inside));
    if (list.length > 1 && at >= 0) {
      if (isQuery(b)) return true;
      if (sign === '=' && values.length === list.length && compare(bare(list[at]), bare(values[at]), '=', inside, depth + 1)) return true;
    }
    // From the side of the user: who is asking is among the members of the customer of this row.
    let rows = a.length === 2 && word(a[0], 'any') && a[1].type === 'group' ? a[1].nodes : a;
    if (rows !== a && rows.length === 2 && word(rows[0], 'array') && rows[1].query) rows = rows[1].nodes;
    return isQuery(rows) && (session || columnOf(b) !== null) && query(rows, depth + 1, { outer: columnOf(b) !== null, known: session && columnOf(b) === null });
  }

  function judge(nodes, inside, depth) {
    const own = bare(nodes);
    if (depth > DEEP || !own.length) return false;
    if (isQuery(own)) return affirms(own) && query(own, depth + 1);
    if (own.length === 1 && own[0].open === 'case') {
      // [when, then, when, then…], and the else: each answer with what it takes to get it.
      const [whens, otherwise] = split(own[0].nodes, 'else');
      const [operand, ...arms] = split(whens, 'when');
      const cases = arms.map((part) => split(part, 'then'));
      // CASE tenant_id WHEN a: it compares.
      if (operand.length) for (const arm of cases) arm[0] = [{ type: 'group', open: '(', nodes: operand, ...holds(operand, names) }, { type: 'sign', text: '=' }, { type: 'group', open: '(', nodes: arm[0], ...holds(arm[0], names) }];
      // What comes after WHEN true is never read, and WHEN false is skipped.
      const taken = cases.filter(([when]) => !no(bare(when)));
      const end = taken.findIndex(([when]) => always(when));
      const reached = end < 0 ? taken : taken.slice(0, end);
      const rest = end < 0 ? otherwise : taken[end][1];
      const results = [...reached.map(([, then = []]) => then), ...(rest ? [rest] : [])];
      if (results.some((result) => judge(result, inside, depth + 1))) return true;
      return reached.some(([when], i) => !no(bare(results[i])) && results.every((result, j) => j === i || no(bare(result))) && judge(when, inside, depth + 1));
    }
    const either = split(own, 'or');
    if (either.length > 1) return !either.some((part) => always(part)) && either.some((part) => judge(part, inside, depth + 1));
    const all = split(own, 'and');
    if (all.length > 1) return all.some((part) => judge(part, inside, depth + 1));
    // What is denied protects nothing.
    if (word(own[0], 'not')) {
      // NOT (a <> b) is a = b.
      const denied = bare(own.slice(1));
      const differ = denied.findIndex(({ type, text }) => type === 'sign' && ['<>', '!='].includes(text));
      const distinct = denied.findIndex((node, i) => word(node, 'is') && word(denied[i + 1], 'distinct') && word(denied[i + 2], 'from'));
      const at = differ >= 0 ? differ : distinct;
      if (at < 0 || denied.some((node) => word(node, 'and') || word(node, 'or'))) return false;
      const [left, right] = [bare(denied.slice(0, at)), bare(denied.slice(at + (differ >= 0 ? 1 : 3)))];
      return compare(left, right, '=', inside, depth) || compare(right, left, '=', inside, depth);
    }
    if (word(own.at(-1), 'true') && word(own.at(-2), 'is')) return judge(own.slice(0, -2), inside, depth + 1);

    const is = own.findIndex((node) => word(node, 'is'));
    const equal = is > 0 && ['not', 'distinct', 'from'].every((text, i) => word(own[is + 1 + i], text));
    if (is >= 0 && !equal) return false;
    const at = equal ? is : own.findIndex(({ type, text }) => (type === 'sign' && ['=', '@>', '<@', '&&', '?', '>', '>='].includes(text)) || (type === 'word' && text === 'in'));
    if (at >= 0) {
      if (word(own[at - 1], 'not')) return false;
      const sign = equal ? '=' : own[at].text;
      const [left, right] = [bare(own.slice(0, at)), bare(own.slice(equal ? at + 4 : at + 1))];
      if (sign === '=' && always(right)) return judge(left, inside, depth + 1);
      if (sign === '=' && always(left)) return judge(right, inside, depth + 1);
      if (['?', '>', '>='].includes(sign)) return !wanted && compare(left, right, sign, inside, depth);
      const turned = { '@>': '<@', '<@': '@>' }[sign] ?? sign;
      return compare(left, right, sign, inside, depth) || compare(right, left, turned, inside, depth);
    }
    if (own.length !== 2 || own[1].type !== 'group') return false;
    if (word(own[0], 'exists')) {
      const rows = own[1].nodes;
      const total = selected(rows).some((node, i, all) => isCall(all, i) && TOTALS.test(node.text)) && !rows.some((node) => word(node, 'group')) && !someRows(rows.slice(rows.findIndex((node) => word(node, 'having')) + 1));
      return isQuery(rows) && !total && query(rows, depth + 1, { parent: Boolean(inside?.linked) });
    }
    if (word(own[0], 'coalesce')) {
      const values = split(own[1].nodes, ',');
      return !values.some((value) => always(value)) && values.some((value) => judge(value, inside, depth + 1));
    }
    return answers(own, inside);
  }

  try {
    if (expression) wanted = written(parse(expression, names));
    return judge(parse(condition, names), null, 0);
  } catch (error) {
    if (error instanceof RangeError) return false;
    throw error;
  }
}
