// Whether the condition of an RLS policy ties a row to the customer of the session. Naming the column is
// not enough: `tenant_id IS NOT NULL` shows every customer's rows to everybody. The condition is read as
// PostgreSQL would read it (or, and, not, comparisons, subqueries), not searched for words. It is still a
// reading, not a proof: what an OR lets through, what a function answers and the isolation of the table
// named in a subquery are for the review.
const TOKEN = /'(?:''|[^'])*'|(?:"(?:""|[^"])*"|[a-z_\u0080-\uffff][\w$\u0080-\uffff]*)(?:\s*\.\s*(?:"(?:""|[^"])*"|[a-z_\u0080-\uffff][\w$\u0080-\uffff]*))*|\d+(?:\.\d+)?|::|[-+*/<>=~!@#%^&|?:]+|[^\s]/gi;
const ROLES = new Set(['current_user', 'session_user', 'current_role', 'user']);
const WORDS = new Set('and or not in is as on from where select exists any all some array case when then else end join using distinct between like ilike null true false union with'.split(' '));
/** They say of a value only what the value says: a call of theirs knows nothing of the session. */
const THROUGH = new Set(['any', 'all', 'some', 'array', 'cast', 'coalesce', 'nullif', 'in', 'exists', 'and', 'or', 'not', 'select', 'where', 'on', 'from', 'when', 'then', 'else', 'case', 'is', 'as', 'join', 'using']);
/** Functions of PostgreSQL that take a value and know nothing of who is asking. */
const PLAIN = /^(?:pg_catalog\..*|lower|upper|length|char_length|md5|abs|isfinite|trim|btrim|ltrim|rtrim|left|right|substr|substring|concat|concat_ws|replace|to_char|to_json|to_jsonb|greatest|least|row|quote_literal|quote_ident|hashtext|uuid|text|round|floor|ceil|mod|sign|num_nulls|num_nonnulls|starts_with|octet_length|bit_length|ascii|reverse|initcap|overlay|translate|position|strpos|cardinality|array_length|pg_typeof|encode|decode|sha256|hashtextextended|format|json_build_object|jsonb_build_object|to_number)$/;
/** They give a row even when they find none. */
const TOTALS = /^(?:count|sum|min|max|avg|bool_or|bool_and|every|array_agg|json_agg|jsonb_agg|string_agg)$/;
// Deeper than anybody writes: the rest of such a condition is not judged, and isolates nothing.
const DEEP = 100;

const last = (name) => name.slice(name.lastIndexOf('.') + 1);
const word = (node, text) => node?.type === 'word' && (text === undefined || node.text === text);
const isCall = (nodes, i) => word(nodes[i]) && nodes[i + 1]?.type === 'group' && nodes[i + 1].open === '(' && !THROUGH.has(nodes[i].text);
const isQuery = (nodes) => (word(nodes[0], 'select') || word(nodes[0], 'with')) && nodes.some((node) => word(node, 'from'));

/** What a list of nodes holds: the column outside subqueries, something the session decides, something of the row. */
function holds(nodes, { column, table }) {
  const found = { column: false, session: false, row: false };
  nodes.forEach((node, i) => {
    if (node.type === 'group') {
      if (node.query) found.session = true;
      else found.column ||= node.column;
      found.session ||= node.session;
      found.row ||= node.row;
    } else if (node.type === 'word') {
      if (isCall(nodes, i) ? !PLAIN.test(node.text) : ROLES.has(node.text)) found.session = true;
      else if (!isCall(nodes, i) && !WORDS.has(node.text) && !word(nodes[i - 1], 'as') && nodes[i + 1]?.text !== '=>') {
        found.column ||= last(node.text) === column;
        const owner = node.text.includes('.') ? last(node.text.slice(0, node.text.lastIndexOf('.'))) : null;
        found.row ||= owner === null || owner === table;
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
      const type = next((i += 1));
      if ((type === 'character' && next(i + 1) === 'varying') || (type === 'double' && next(i + 1) === 'precision')) i += 1;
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
      if (text === 'collate') i += 1;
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

/** ((a)) is a, (SELECT a AS b) is a, CAST(a AS text) is a. A list stays a list. */
function bare(nodes) {
  for (;;) {
    if (nodes.length === 2 && word(nodes[0], 'row') && nodes[1].type === 'group') return [nodes[1]];
    if (nodes.length === 1 && nodes[0].type === 'group' && nodes[0].open === '(' && (nodes[0].query || !nodes[0].nodes.some(({ text }) => text === ','))) nodes = nodes[0].nodes;
    else if (word(nodes[0], 'select') && !isQuery(nodes)) nodes = split(nodes.slice(1), 'as')[0];
    else if (nodes.length === 2 && word(nodes[0], 'cast') && nodes[1].type === 'group') nodes = split(nodes[1].nodes, 'as')[0];
    else return nodes;
  }
}

/** One way to write an expression, to compare two. */
function written(nodes, depth = 0) {
  if (depth > DEEP) return '';
  const own = bare(nodes);
  return own.map((node, i) => {
    if (node.type !== 'group') return node.text;
    if (word(own[i - 1]) && !WORDS.has(own[i - 1].text)) return `(${split(node.nodes, ',').map((part) => written(part, depth + 1)).join(',')})`;
    if (node.open === 'case') return `case(${written(node.nodes, depth + 1)})`;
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

/**
 * @param names { column, table }: the column of the customer, and the table of the policy
 * @param expression tenantPolicy: with it, only the column equal to that expression isolates
 */
export function isolates(condition, { column, table }, expression) {
  const names = { column, table };
  const wanted = expression && written(parse(expression, names));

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
    return sides.length === 2 && !sides.includes(null) && sides.some((name) => !name.includes('.') || name.split('.').at(-2) === table);
  };
  const selected = (nodes) => bare(nodes.slice(nodes.findIndex((node) => word(node, 'select')) + 1, nodes.findIndex((node) => word(node, 'from'))));
  // app.is_member(tenant_id): a function of the project that is told whose row it is.
  const answers = (nodes, inside) => !wanted && (!inside || inside.linked) && nodes.length === 2 && isCall(nodes, 0) && !PLAIN.test(nodes[0].text) && nodes[1].column;

  function query(nodes, depth, outer = false) {
    return split(nodes, 'union').every((part) => {
      const from = part.findIndex((node) => word(node, 'from'));
      if (from < 0) return false;
      // The same table again: the row finds itself, and everybody sees it.
      const itself = part.some((node, i) => i > from && word(node) && last(node.text) === table && (['from', 'join'].includes(part[i - 1].text) || part[i - 1].text === ','));
      const conditions = split(part.slice(from), 'where', 'on', 'join', 'left', 'right', 'inner', 'full', 'cross', 'group', 'order', 'limit', 'having').slice(1);
      const linked = outer || conditions.some((own) => links(own));
      return conditions.some((own) => judge(own, { itself, linked }, depth + 1));
    });
  }

  function compare(a, b, sign, inside, depth) {
    if (wanted) return ['=', 'in'].includes(sign) && isColumn(a, inside) && written(b) === wanted;
    const other = holds(b, names);
    const session = isQuery(b) ? !(selected(b)[0]?.text?.includes('.') && ownRow(columnOf(selected(b)))) : other.session && !other.column;
    if (sign === '?') return isColumn(b, inside) && holds(a, names).session;
    // How many, or how much: app.role_level(tenant_id) >= 2, (SELECT count(*) …) > 0.
    if (sign === '>' || sign === '>=') return !other.column && !session && (answers(a, inside) || (isQuery(a) && written(b) === (sign === '>' ? '0' : '1') && query(a, depth + 1)));
    if (sign !== '=' && sign !== 'in') return word(a[0], 'array') && Boolean(a[1]?.column) && session;
    if (isColumn(a, inside) && session) return true;
    const list = a.length === 1 && a[0].type === 'group' ? split(a[0].nodes, ',') : [];
    const values = b.length === 1 && b[0].type === 'group' ? split(b[0].nodes, ',') : [];
    if (answers(a, inside) && !other.column && !no(b) && !values.some((value) => no(bare(value)))) return true;
    // One role for each customer, or the same name in small letters, when the name of the role is made from the column.
    const own = holds(a, names);
    if (sign === '=' && !inside && a.length > 1 && own.column && !own.session && session && !word(a[0], 'array') && !word(a[0], 'coalesce')) return true;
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
    const rows = a.length === 2 && word(a[0], 'any') && a[1].type === 'group' ? a[1].nodes : a;
    return isQuery(rows) && (session || columnOf(b) !== null) && query(rows, depth + 1, columnOf(b) !== null);
  }

  function judge(nodes, inside, depth) {
    const own = bare(nodes);
    if (depth > DEEP || !own.length) return false;
    if (isQuery(own)) return query(own, depth + 1);
    if (own.length === 1 && own[0].open === 'case') {
      // [when, then, when, then…], and the else: each answer with what it takes to get it.
      const [whens, otherwise] = split(own[0].nodes, 'else');
      const cases = split(whens, 'when').slice(1).map((part) => split(part, 'then'));
      const results = [...cases.map(([, then = []]) => then), ...(otherwise ? [otherwise] : [])];
      if (results.some((result) => judge(result, inside, depth + 1))) return true;
      return cases.some(([when], i) => !no(bare(results[i])) && results.every((result, j) => j === i || no(bare(result))) && judge(when, inside, depth + 1));
    }
    const either = split(own, 'or');
    if (either.length > 1) return !either.some((part) => always(part)) && either.some((part) => judge(part, inside, depth + 1));
    const all = split(own, 'and');
    if (all.length > 1) return all.some((part) => judge(part, inside, depth + 1));
    // What is denied protects nothing.
    if (word(own[0], 'not')) return false;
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
      return compare(left, right, sign, inside, depth) || compare(right, left, sign, inside, depth);
    }
    if (own.length !== 2 || own[1].type !== 'group') return false;
    if (word(own[0], 'exists')) {
      const rows = own[1].nodes;
      const total = selected(rows).some((node, i, all) => isCall(all, i) && TOTALS.test(node.text)) && !rows.some((node) => word(node, 'group'));
      return isQuery(rows) && !total && query(rows, depth + 1);
    }
    if (word(own[0], 'coalesce')) {
      const values = split(own[1].nodes, ',');
      return !values.some((value) => always(value)) && values.some((value) => judge(value, inside, depth + 1));
    }
    return answers(own, inside);
  }

  return judge(parse(condition, names), null, 0);
}
