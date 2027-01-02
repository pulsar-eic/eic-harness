import assert from 'node:assert/strict';
import { test } from 'node:test';

import { rlsProblems } from './rls-scan.mjs';

// Work done, not time passed: a busy computer must not make an installation look broken.
const cpu = () => { const { user, system } = process.cpuUsage(); return (user + system) / 1000; };

const migration = (rest) => `CREATE TABLE invoices (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  UNIQUE (tenant_id, id)
);
ALTER TABLE invoices ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
${rest}`;
const judge = (condition, expression) => rlsProblems(migration(`CREATE POLICY p ON invoices USING (${condition});`), 'tenant_id', expression);
const accepted = (conditions, expression) => assert.deepEqual(conditions.filter((condition) => judge(condition, expression).length), []);
const refused = (conditions, expression) => assert.deepEqual(conditions.filter((condition) => !judge(condition, expression).length), []);

test('membership counts whichever side the row is on and whatever the other column is called', () => accepted([
  'EXISTS (SELECT 1 FROM tenants t WHERE t.id = invoices.tenant_id AND t.owner = auth.uid())',
  'EXISTS (SELECT 1 FROM tenants t WHERE invoices.tenant_id = t.id AND t.owner = auth.uid())',
  '(EXISTS ( SELECT 1\n   FROM tenants t\n  WHERE ((t.id = invoices.tenant_id) AND (t.owner = auth.uid()))))',
  'EXISTS (SELECT 1 FROM members WHERE org_id = invoices.tenant_id AND user_id = auth.uid())',
  'EXISTS (SELECT 1 FROM members WHERE org_id = tenant_id AND user_id = auth.uid())',
  'EXISTS (SELECT 1 FROM members m JOIN tenants t ON t.id = m.org_id WHERE t.id = invoices.tenant_id AND m.user_id = auth.uid())',
  'EXISTS (SELECT 1 FROM members m, tenants t WHERE t.id = invoices.tenant_id AND m.user_id = auth.uid())',
  '(tenant_id, id) IN (SELECT m.tenant_id, m.id FROM m WHERE m.user_id = auth.uid())',
  'auth.uid() IN (SELECT m.user_id FROM members m WHERE m.tenant_id = invoices.tenant_id)',
  'auth.uid() = (SELECT t.owner FROM tenants t WHERE t.id = invoices.tenant_id)',
]));

test('a subquery, a cast and a parenthesis may stand anywhere', () => accepted([
  'tenant_id IN (SELECT (m.tenant_id)::uuid FROM members m WHERE m.user_id = auth.uid())',
  'tenant_id = (SELECT (p.tenant_id)::uuid FROM profiles p WHERE p.id = auth.uid())',
  'tenant_id = ANY (ARRAY(SELECT m.tenant_id FROM members m WHERE m.user_id = auth.uid()))',
  "tenant_id = NULLIF(current_setting('app.tenant'::text, true), ''::text)::uuid",
  "tenant_id::timestamp(3) without time zone = app.t()", 'tenant_id::public.citext[] = app.t()',
  'tenant_id COLLATE "C" = app.t()', 'tenant_id = user', 'app.t() IS NOT DISTINCT FROM tenant_id',
  '(tenant_id, org_id) = (app.t(), app.o())', 'app.my_tenants() @> ARRAY[tenant_id]', 'ARRAY[tenant_id] <@ app.my_tenants()',
  "note <> ';' AND tenant_id = app.t()", "note <> ') OR true' AND tenant_id = app.t()",
  'CASE WHEN app.is_admin() THEN false ELSE tenant_id = app.t() END',
]));

test('a function that answers about the customer of the row, and its answer compared', () => accepted([
  "app.role_of(tenant_id) IN ('owner', 'admin')", "app.role_of(tenant_id) = 'owner'", "'owner' = app.role_of(tenant_id)",
  'app.is_member(tenant_id) IS TRUE', 'app.is_member(tenant_id) = true', 'app.is_member(p_tenant => tenant_id)', 'coalesce(app.is_member(tenant_id), false)',
  'app.is_member(app.parent_of(tenant_id))', 'is_member(tenant_id)', '(SELECT app.is_member(tenant_id) AS is_member)', '(tenant_id = app.t()) IS TRUE',
]));

test('what opens in one branch of an AND leaves the others standing', () => accepted([
  'tenant_id = app.t() AND (deleted IS NULL OR true)', 'NOT deleted AND tenant_id = app.t()', 'NOT (deleted) AND tenant_id = app.t()', 'day BETWEEN a AND b AND tenant_id = app.t()',
]));

test('the parent of the row, lists kept elsewhere and one role for each customer', () => accepted([
  'project_id IN (SELECT p.id FROM projects p WHERE p.tenant_id = app.t())', '(project_id IN ( SELECT p.id\n   FROM projects p\n  WHERE (p.tenant_id = app.t())))', 'project_id IN (SELECT id FROM projects WHERE tenant_id = app.t())',
  'EXISTS (SELECT 1 FROM projects p WHERE p.id = project_id AND p.tenant_id = app.t())', 'EXISTS (SELECT 1 FROM projects p WHERE p.id = invoices.project_id AND p.tenant_id = app.t())',
  'EXISTS (SELECT 1 FROM users u WHERE u.id = auth.uid() AND invoices.tenant_id = ANY (u.tenant_ids))',
  "('tenant_' || tenant_id::text) = CURRENT_USER", "concat('tenant_', tenant_id) = CURRENT_USER", "lower(tenant_id::text) = lower(current_setting('a.b'))",
  'deleted_at IS NULL AND CASE WHEN a OR b THEN true ELSE tenant_id = app.t() END', 'CASE WHEN tenant_id = app.t() THEN true ELSE false END', 'tenant_id = CASE WHEN app.t() IS NULL THEN NULL ELSE app.t() END',
  'tenant_id IN (WITH m AS (SELECT tenant_id FROM members WHERE user_id = auth.uid()) SELECT tenant_id FROM m)', "(auth.jwt() -> 'tenants') ? tenant_id::text",
  '(SELECT count(*) FROM members m WHERE m.tenant_id = invoices.tenant_id AND m.user_id = auth.uid()) > 0', 'app.role_level(tenant_id) >= 2', 'ROW(tenant_id, org_id) = ROW(app.t(), app.o())',
]));

test('a subquery that does not look at the row, and an answer turned round, isolate nothing', () => {
  const open = [
    'EXISTS (SELECT 1 FROM members WHERE tenant_id = app.t() AND user_id = auth.uid())', 'EXISTS (SELECT 1 FROM members m WHERE m.tenant_id = app.t() AND m.user_id = auth.uid() AND active)',
    'CASE WHEN tenant_id = app.t() THEN false ELSE true END', 'CASE WHEN tenant_id = app.t() THEN true ELSE true END', 'auth.uid() IN (SELECT user_id FROM members WHERE tenant_id = app.t())',
  ];
  refused(open);
  refused(open, 'app.t()');
  refused([
    '(SELECT count(*) FROM members m WHERE m.tenant_id = invoices.tenant_id AND m.user_id = auth.uid()) = 0', '0 = (SELECT count(*) FROM members m WHERE m.tenant_id = invoices.tenant_id)',
    'EXISTS (SELECT count(*) FROM members m WHERE m.tenant_id = invoices.tenant_id AND m.user_id = auth.uid())', 'tenant_id IN (SELECT invoices.tenant_id FROM members)',
    "coalesce(tenant_id = app.t(), 't')", "app.is_member(tenant_id) = 'f'", 'app.is_member(tenant_id) IN (true, false)', 'octet_length(tenant_id::text) = 36', "tenant_id = app.t() OR 't'",
  ]);
});

test('a name inside a subquery, a branch never taken, a cast that cuts and ANY do not open the door', () => {
  const open = [
    'EXISTS (SELECT 1 FROM members m WHERE m.tenant_id = app.t() AND m.id = id)', 'CASE WHEN true THEN true ELSE tenant_id = app.t() END', 'CASE WHEN false THEN tenant_id = app.t() ELSE true END',
    'tenant_id::text::varchar(1) = app.t()::text::varchar(1)', 'CAST(tenant_id AS char(2)) = app.t()', 'tenant_id::text::"char" = app.t()', 'tenant_id::char = app.t()', 'left(tenant_id::text, 1) = app.t()', 'lower(tenant_id::text::char(1)) = app.t()',
  ];
  refused(open);
  refused(open, 'app.t()');
  refused(['tenant_id = ANY (SELECT invoices.tenant_id FROM (VALUES (1)) v(n))', 'tenant_id = ANY (ARRAY(SELECT invoices.tenant_id FROM m))', 'tenant_id = ALL (app.tenants())', 'pg_catalog.lower(tenant_id) = tenant_id']);
  refused(['tenant_id = (app.tenants())[2]'], '(app.tenants())[1]');
  refused(['tenant_id = tenant_id'], 'tenant_id');
});

test('a union, an alias, an outer join and HAVING do not hide what a subquery gives back', () => {
  const open = ['tenant_id IN (SELECT app.t() AS tenant_id UNION ALL SELECT invoices.tenant_id)', 'tenant_id IN ((SELECT app.t()) UNION (SELECT invoices.tenant_id))', 'tenant_id IN (SELECT app.t() UNION SELECT invoices.tenant_id FROM m)'];
  refused(open);
  refused(open, 'app.t()');
  refused([
    'tenant_id = ANY (SELECT invoices.tenant_id AS tenant_id FROM memberships m WHERE m.user_id = auth.uid())', 'tenant_id IN (SELECT DISTINCT invoices.tenant_id FROM m)', 'tenant_id IN (SELECT (invoices.tenant_id)::uuid AS x FROM m)',
    'EXISTS (SELECT 1 FROM users u LEFT JOIN memberships m ON m.user_id = u.id AND m.tenant_id = invoices.tenant_id WHERE u.id = auth.uid())', 'EXISTS (SELECT 1 FROM users u FULL OUTER JOIN memberships m ON m.tenant_id = invoices.tenant_id)',
    'EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = auth.uid() AND m.tenant_id = invoices.tenant_id HAVING count(*) = 0)',
  ]);
  accepted([
    'tenant_id IN (SELECT DISTINCT m.tenant_id AS id FROM m WHERE m.user_id = auth.uid())', 'tenant_id IN (SELECT o.id FROM o WHERE o.owner = auth.uid() UNION SELECT m.tenant_id FROM m WHERE m.user_id = auth.uid())',
    'EXISTS (SELECT 1 FROM tenants t LEFT JOIN members m ON m.org_id = t.id WHERE t.id = invoices.tenant_id AND m.user_id = auth.uid())', 'EXISTS (SELECT 1 FROM users u INNER JOIN members m ON m.user_id = u.id AND m.tenant_id = invoices.tenant_id WHERE u.id = auth.uid())',
    'CASE archived WHEN false THEN tenant_id = app.t() ELSE false END',
  ]);
  const quoted = migration('CREATE POLICY p ON "Invoice" USING ("Invoice".tenant_id = app.t());').replace(/\binvoices\b/g, '"Invoice"');
  assert.deepEqual(rlsProblems(quoted, 'tenant_id'), []);
});

test('what a query answers counts, not only which rows it finds', () => {
  const mine = 'FROM members m WHERE m.tenant_id = invoices.tenant_id AND m.user_id = auth.uid()';
  refused([
    `(SELECT count(*) = 0 ${mine})`, `(SELECT count(*) < 1 ${mine})`, `(SELECT NOT bool_or(m.active) ${mine})`, `(SELECT false ${mine})`, `(SELECT count(*) >= 0 ${mine})`,
    'ARRAY[tenant_id] @> app.tenants()', 'app.tenants() <@ ARRAY[tenant_id]',
    'COALESCE(tenant_id = app.t(), true::boolean)', 'COALESCE(tenant_id = app.t(), CAST(true AS bool))', "COALESCE(tenant_id = app.t(), 'true'::boolean)", 'app.is_member(tenant_id) = false::boolean',
    'EXISTS (SELECT 1 WHERE tenant_id IS NOT NULL)', 'EXISTS (SELECT count(*) WHERE tenant_id = app.t())', `EXISTS (SELECT count(*) ${mine})`, `EXISTS (SELECT count(*) ${mine} HAVING count(*) >= 0)`,
  ]);
  accepted([
    `(SELECT count(*) > 0 ${mine})`, `(SELECT count(*) >= 1 ${mine})`, `(SELECT true ${mine})`, `(SELECT m.active ${mine})`, `(SELECT bool_or(m.active) ${mine})`, `(SELECT count(*) > 0 AS ok ${mine})`, `(SELECT m.role = 'admin' ${mine})`, `(SELECT m.role IN ('owner', 'admin') ${mine})`,
    'ARRAY[tenant_id] <@ app.tenants()', 'app.tenants() @> ARRAY[tenant_id]', 'ARRAY[tenant_id] && app.tenants()',
    'COALESCE(tenant_id = app.t(), false::boolean)', 'app.is_member(tenant_id) = true::boolean',
    `EXISTS (SELECT count(*) ${mine} HAVING count(*) > 0)`, 'EXISTS (SELECT 1 WHERE tenant_id = app.t())', 'EXISTS (SELECT 1 WHERE invoices.tenant_id = app.t())',
  ]);
  refused(['COALESCE(tenant_id = app.t(), true::boolean)'], 'app.t()');
  accepted(['EXISTS (SELECT 1 WHERE tenant_id = app.t())', 'COALESCE(tenant_id = app.t(), false::boolean)'], 'app.t()');
});

test('a configured expression with a list is read, and is the same with other spaces', () => {
  const own = "(SELECT tenant_id FROM my_memberships WHERE role IN ('owner','admin') LIMIT 1)";
  accepted([`tenant_id = ${own}`, `tenant_id = ${own.replace(',', ' , ')}`], own);
  refused([`tenant_id = ${own.replace("'owner'", "'guest'")}`], own);
});

test('a wrong choice in harness.config.json is told, and breaks nothing', () => {
  const sql = 'CREATE TABLE a (id uuid, tenant_id uuid NOT NULL, UNIQUE (tenant_id, id));\nCREATE POLICY p ON a USING (tenant_id = app.t());';
  for (const policy of [['app.t()'], 3, 'tenant_id', 'app.t() = 1']) assert.match(rlsProblems(sql, 'tenant_id', policy).join(), /tenantPolicy/, String(policy));
  for (const column of [['tenant_id'], 'tenant_id)', '', false, 'Tenant']) assert.match(rlsProblems(sql, column).join(), /tenantColumn/, String(column));
  assert.deepEqual(rlsProblems('ALTER TABLE a ADD b int;', ['tenant_id'], 3), []);
});

test('the name of a policy is not its table', () => {
  const table = (name) => `CREATE TABLE ${name} (id uuid, tenant_id uuid NOT NULL, UNIQUE (tenant_id, id));\nALTER TABLE ${name} ENABLE ROW LEVEL SECURITY;\nALTER TABLE ${name} FORCE ROW LEVEL SECURITY;\n`;
  const sql = (name) => `${table('invoices')}${table('invoice_items')}CREATE POLICY ${name} ON invoice_items USING (tenant_id = app.t());`;
  for (const name of ['"Read based on invoices"', '"a ""b"" on invoices"', 'p']) assert.deepEqual(rlsProblems(sql(name), 'tenant_id').map((text) => text.split(':')[0]), ['invoices'], name);
});

test('a migration of six hundred tables is read in a moment', () => {
  const columns = Array.from({ length: 28 }, (_, i) => `  campo_${i} text NOT NULL DEFAULT '',\n`).join('');
  const sql = Array.from({ length: 600 }, (_, i) => `CREATE TABLE t${i} (\n  id uuid,\n  tenant_id uuid NOT NULL,\n${columns}  n int\n);\nALTER TABLE t${i} ENABLE ROW LEVEL SECURITY;\nALTER TABLE t${i} FORCE ROW LEVEL SECURITY;\nCREATE INDEX i${i} ON t${i} (tenant_id, id);\nCREATE POLICY p${i} ON t${i} USING (tenant_id = app.t());\n`).join('');
  const from = cpu();
  assert.deepEqual(rlsProblems(sql, 'tenant_id'), []);
  assert.ok(cpu() - from < 1500, `${cpu() - from} ms`);
});

test('the shape of a subquery decides what it lets through', () => {
  const mine = 'm.user_id = auth.uid() AND m.tenant_id = invoices.tenant_id';
  refused([
    'tenant_id IN (SELECT m.tenant_id FROM m WHERE m.user_id = auth.uid() UNION ALL (SELECT invoices.tenant_id FROM invitations i WHERE i.user_id = auth.uid() ORDER BY i.at DESC LIMIT 1))',
    'tenant_id IN (SELECT DISTINCT ON (m.user_id) invoices.tenant_id FROM memberships m WHERE m.user_id = auth.uid())', 'tenant_id IN (SELECT invoices.tenant_id FROM m EXCEPT SELECT b.tenant_id FROM b)',
    `EXISTS (SELECT 1 FROM users u JOIN m ON ${mine} RIGHT JOIN projects p ON p.owner_id = u.id WHERE p.owner_id = auth.uid())`,
    `EXISTS (SELECT 1 FROM users u LEFT JOIN m ON ${mine} WHERE u.id = auth.uid() AND m.id IS NULL)`, `EXISTS (SELECT 1 FROM users u LEFT JOIN m ON ${mine} WHERE u.id = auth.uid() AND (m.id IS NOT NULL OR u.ok))`,
    `EXISTS (SELECT 1 FROM m WHERE ${mine} HAVING count(*) >= 0)`, `EXISTS (SELECT 1 FROM g WHERE g.user_id = auth.uid() EXCEPT SELECT 1 FROM m WHERE ${mine})`, 'CASE tenant_id WHEN app.t() THEN false ELSE true END',
    '"TENANT_ID" = app.t()', 'tenant_id = "user"',
  ]);
  refused(['tenant_id = "CURRENT_USER"', 'tenant_id = "current_user"'], 'current_user');
  accepted([
    `EXISTS (SELECT 1 FROM m WHERE ${mine} HAVING count(*) > 0)`, `EXISTS (SELECT 1 FROM m WHERE ${mine} HAVING count(*) >= 2)`,
    `EXISTS (SELECT 1 FROM users u LEFT JOIN memberships m ON ${mine} WHERE u.id = auth.uid() AND m.id IS NOT NULL)`, 'EXISTS (SELECT 1 FROM users u LEFT OUTER JOIN memberships AS m ON m.tenant_id = invoices.tenant_id WHERE m.user_id = auth.uid())',
    `EXISTS (SELECT 1 FROM m WHERE ${mine} EXCEPT SELECT 1 FROM blocked b WHERE b.user_id = auth.uid())`, `EXISTS (SELECT 1 FROM active a WHERE a.id = auth.uid() INTERSECT SELECT 1 FROM m WHERE ${mine})`,
    'CASE tenant_id WHEN app.t() THEN true ELSE false END', '"tenant_id" = app.t()',
  ]);
  accepted(['CASE tenant_id WHEN app.t() THEN true ELSE false END'], 'app.t()');
});

test('a catalogue name, a double denial and an index are read for what they are', () => {
  accepted(["tenant_id = pg_catalog.current_setting('app.tenant')::uuid", 'NOT (tenant_id <> app.t())', 'NOT (tenant_id IS DISTINCT FROM app.t())', 'NOT tenant_id != app.t()', 'tenant_id::varchar(36) = app.t()']);
  accepted(['NOT (tenant_id <> app.t())', 'NOT (tenant_id IS DISTINCT FROM app.t())'], 'app.t()');
  accepted(['tenant_id = (app.tenants())[1]'], '(app.tenants())[1]');
});

test('what is denied, ignored or compared with itself isolates nothing', () => refused([
  'NOT EXISTS (SELECT 1 FROM members m WHERE m.tenant_id = invoices.tenant_id AND m.user_id = auth.uid())',
  'NOT tenant_id = app.t()', 'NOT (NOT true)', 'tenant_id NOT IN (SELECT app.t())', 'tenant_id IS DISTINCT FROM app.t()', 'tenant_id != app.t()',
  '(tenant_id = app.t()) IS NOT NULL', '(tenant_id = app.t()) IS NOT TRUE', '(tenant_id = app.t()) = false', '(tenant_id = app.t()) IS FALSE', '(tenant_id = app.t()) IS NULL',
  'tenant_id = (SELECT coalesce(app.t(), tenant_id))', 'isfinite(tenant_id)', 'coalesce(app.is_member(tenant_id), true)', "lower(tenant_id) = 'x'",
  'EXISTS (SELECT 1 FROM invoices i WHERE i.tenant_id = invoices.tenant_id)', 'EXISTS (SELECT 1 FROM members m WHERE m.tenant_id = tenant_id)', 'EXISTS (SELECT 1 FROM members m WHERE m.user_id = auth.uid())',
  'tenant_id = app.t() OR (true)', '(true AND true) OR tenant_id = app.t()', 'tenant_id = app.t() OR 1 = 1', 'tenant_id', '', 'tenant_id = org_id', 'org_id = app.t()', 'tenant_id = ',
]));

test('with tenantPolicy its expression counts however it is printed, and nothing else does', () => {
  accepted(['(( SELECT app.current_tenant() AS current_tenant) = tenant_id)', 'tenant_id = (SELECT (app.current_tenant())::uuid)', 'deleted IS NULL AND tenant_id = app.current_tenant()', 'NOT deleted AND (tenant_id) = (app.current_tenant())'], 'app.current_tenant()');
  accepted(['tenant_id = app.current_tenant()'], '(select app.current_tenant() as t)');
  accepted(["tenant_id = (SELECT (auth.jwt() ->> 'tenant_id')::uuid)", "tenant_id = ((auth.jwt() ->> 'tenant_id'::text))::uuid"], "(auth.jwt() ->> 'tenant_id')::uuid");
  accepted(["tenant_id = (SELECT (current_setting('app.tenant_id'))::uuid)"], "current_setting('app.tenant_id')::uuid");
  refused(['NOT tenant_id = app.current_tenant()', '(tenant_id = app.current_tenant()) IS NOT NULL', 'tenant_id = app.current_tenant(tenant_id)', 'app.is_member(tenant_id)', 'tenant_id = app.current_tenant() OR true',
    'EXISTS (SELECT 1 FROM members m WHERE m.tenant_id = invoices.tenant_id)', 'tenant_id IN (SELECT m.tenant_id FROM members m)', 'tenant_id = coalesce(app.current_tenant(), tenant_id)'], 'app.current_tenant()');
  accepted(["(tenant_id = (((auth.jwt() -> 'app_metadata'::text) ->> 'tenant_id'::text))::uuid)"], "(auth.jwt() -> 'app_metadata' ->> 'tenant_id')::uuid");
  refused(["tenant_id = current_setting('app.Tenant')"], "current_setting('app.tenant')");
});

test('a policy written by EXECUTE is read too, with its doubled quotes', () => {
  const sql = migration("DO $$ BEGIN EXECUTE 'CREATE POLICY p ON invoices USING (tenant_id = current_setting(''app.t'')::uuid)'; END $$;");
  assert.deepEqual(rlsProblems(sql, 'tenant_id'), []);
  assert.deepEqual(rlsProblems(sql, 'tenant_id', "current_setting('app.t')::uuid"), []);
  assert.equal(rlsProblems(sql, 'tenant_id', "current_setting('app.altro')::uuid").length, 1);
});

test('a hostile condition is judged in no time', () => {
  const began = cpu();
  for (const condition of ['('.repeat(50_000), `${'f(tenant_id, '.repeat(16_000)}1${')'.repeat(16_000)}`, `${'NOT ('.repeat(20_000)}a`, 'a = b OR '.repeat(50_000), `${'CASE WHEN '.repeat(5000)}a`, `${'(SELECT '.repeat(20_000)}a`, `${'(a) = ('.repeat(20_000)}a`, `${'coalesce('.repeat(20_000)}a`, `${'exists(select 1 from t where '.repeat(5000)}a`, "';".repeat(20_001)])
    judge(condition);
  judge(`${'SELECT '.repeat(50_000)}false`);
  let nested = 'true';
  for (let i = 0; i < 40; i += 1) nested = `(SELECT b FROM m WHERE m.id = project_id AND ${nested}) = true`;
  judge(nested);
  rlsProblems(migration('CREATE POLICY p ON invoices USING ('.repeat(4000)), 'tenant_id');
  assert.ok(cpu() - began < 5000, `${cpu() - began} ms`);
});

const TABLE = (name = 'invoices') => `CREATE TABLE ${name} (id uuid, tenant_id uuid NOT NULL, UNIQUE (tenant_id, id));\nALTER TABLE ${name} ENABLE ROW LEVEL SECURITY;\nALTER TABLE ${name} FORCE ROW LEVEL SECURITY;\n`;
const GOOD = 'CREATE POLICY p ON invoices USING (tenant_id = app.t());\n';
const problems = (sql) => rlsProblems(sql, 'tenant_id').join('; ');

test('a policy that only writes does not isolate what another one lets read', () => {
  const read = 'CREATE POLICY "read for all" ON public.invoices FOR SELECT USING (true);\n';
  for (const own of ['FOR INSERT TO authenticated WITH CHECK (tenant_id = app.t())', 'FOR DELETE USING (tenant_id = app.t())', 'AS PERMISSIVE FOR UPDATE USING (tenant_id = app.t())', 'FOR ALL WITH CHECK (tenant_id = app.t())'])
    for (const sql of [`${read}CREATE POLICY w ON invoices ${own};`, `CREATE POLICY w ON invoices ${own};\n${read}`]) assert.match(problems(TABLE() + sql), /policy/, sql);
  for (const own of ['FOR INSERT WITH CHECK (tenant_id = app.t())', 'FOR SELECT USING (tenant_id = app.t())', 'AS RESTRICTIVE FOR SELECT TO authenticated USING (tenant_id = app.t())', 'FOR ALL USING (tenant_id = app.t()) WITH CHECK (true)'])
    assert.equal(problems(`${TABLE()}CREATE POLICY w ON invoices ${own};`), '', own);
});

test('what only a function of the project opens to reading, like the staff of the platform, is for the review', () => {
  const sql = (using, write = 'tenant_id = app.t()') => `${TABLE()}CREATE POLICY w ON invoices FOR INSERT WITH CHECK (${write});\nCREATE POLICY r ON invoices FOR SELECT USING (${using});`;
  for (const using of ['app.is_platform_admin()', '(SELECT app.is_admin(auth.uid()))', 'false', 'app.is_admin() OR (app.is_support())', 'app.is_admin() AND app.is_awake()']) assert.equal(problems(sql(using)), '', using);
  for (const using of ['auth.uid() IS NOT NULL', "auth.role() = 'authenticated'", 'app.is_admin() OR true', 'lower(note)', 'NOT app.is_admin()']) assert.match(problems(sql(using)), /policy/, using);
  assert.match(problems(sql('app.is_admin()', 'true')), /policy/);
});

test('the last word on a table is the one that counts', () => {
  for (const undone of ['ALTER TABLE invoices DISABLE ROW LEVEL SECURITY;', 'ALTER TABLE invoices NO FORCE ROW LEVEL SECURITY;', 'ALTER POLICY p ON invoices USING (true);', 'DROP POLICY IF EXISTS p ON invoices;', 'DROP POLICY p ON invoices;\nCREATE POLICY p ON invoices USING (true);', 'ALTER TABLE invoices ALTER COLUMN tenant_id DROP NOT NULL;'])
    assert.match(problems(TABLE() + GOOD + undone), /invoices: manca/, undone);
  for (const sql of [
    `${TABLE()}CREATE POLICY p ON invoices USING (false);\nALTER POLICY p ON invoices USING (tenant_id = app.t());`, `${TABLE()}DROP POLICY IF EXISTS p ON invoices;\n${GOOD}`, `${TABLE()}${GOOD}ALTER POLICY p ON invoices RENAME TO q;\nALTER POLICY q ON invoices TO app_user;`,
    `${TABLE()}ALTER TABLE invoices DISABLE ROW LEVEL SECURITY;\nALTER TABLE invoices ENABLE ROW LEVEL SECURITY;\n${GOOD}`,
    `-- migrate:up\n${TABLE()}${GOOD}-- migrate:down\nDROP POLICY p ON invoices;\nALTER TABLE invoices DISABLE ROW LEVEL SECURITY;`, `-- +goose Up\n${TABLE()}${GOOD}\n-- +goose Down\nALTER TABLE invoices DISABLE ROW LEVEL SECURITY;\n`, `-- Up Migration\n${TABLE()}${GOOD}-- Down Migration\nDROP POLICY p ON invoices;`,
  ]) assert.equal(problems(sql), '', sql);
  assert.equal(problems(`-- Up\n${TABLE()}${GOOD}-- Down\nDROP POLICY p ON invoices;\nDROP TABLE invoices;`), '');
  // A note is not the start of a section.
  for (const note of ['-- Down migration: DROP TABLE invoices;', '-- Down migration not provided: restore from backup.', '-- Down', '-- Up\n-- Down here the tables']) assert.match(problems(`${note}\n${TABLE()}`), /manca policy/, note);
  assert.match(problems(`-- +goose Down\nDROP TABLE x;\n-- +goose Up\n${TABLE()}`), /manca policy/);
});

test('a table may have any name that PostgreSQL takes', () => {
  for (const name of ['"user-notes"', 'attività', '"Attività"', '"my-app".invoices', '"my-app" . "user notes"', 'a$b', '"a ""b"""']) {
    assert.match(problems(`CREATE TABLE ${name} (id uuid);`), /manca tenant_id NOT NULL/, name);
    assert.equal(problems(`${TABLE(name)}CREATE POLICY p ON ${name} USING (tenant_id = app.t());`), '', name);
  }
  // The same last name in another schema is another table.
  assert.match(problems(`${TABLE('a.invoices')}CREATE POLICY p ON b.invoices USING (tenant_id = app.t());`), /manca policy/);
  assert.match(problems(`${TABLE('"Invoices"')}CREATE POLICY p ON invoices USING (tenant_id = app.t());`), /manca policy/);
});

test('NOT NULL and the index are found however they are written', () => {
  const security = 'ALTER TABLE ONLY public.invoices ENABLE ROW LEVEL SECURITY;\nALTER TABLE ONLY public.invoices FORCE ROW LEVEL SECURITY;\n';
  for (const sql of [
    "CREATE TABLE invoices (id uuid, tenant_id uuid DEFAULT (current_setting('app.tenant_id'::text, true))::uuid NOT NULL, UNIQUE (tenant_id, id));", 'CREATE TABLE invoices (id uuid, tenant_id uuid, PRIMARY KEY (tenant_id, id));', 'CREATE TABLE invoices (id uuid, tenant_id uuid\n  REFERENCES tenants (id)\n  NOT NULL, PRIMARY KEY (tenant_id DESC, id));',
    'CREATE TABLE public.invoices (id uuid, tenant_id uuid);\nALTER TABLE invoices ALTER COLUMN tenant_id SET NOT NULL;\nCREATE INDEX CONCURRENTLY IF NOT EXISTS i ON public.invoices USING btree (tenant_id ASC, id);', 'CREATE TABLE public.invoices (id uuid NOT NULL, tenant_id uuid NOT NULL);\nALTER TABLE ONLY public.invoices\n    ADD CONSTRAINT invoices_pkey PRIMARY KEY (tenant_id, id);',
    'CREATE TABLE invoices (id uuid);\nALTER TABLE invoices ADD COLUMN tenant_id uuid NOT NULL, ADD UNIQUE (tenant_id, id);', 'CREATE TABLE invoices (id uuid, tenant_id uuid);\nALTER TABLE invoices ADD PRIMARY KEY (tenant_id, id);', "CREATE TABLE invoices (id uuid, note text DEFAULT ')', tenant_id uuid NOT NULL, UNIQUE (tenant_id, id));",
  ]) assert.equal(problems(`${sql}\n${security}${GOOD}`), '', sql);
  for (const sql of ['CREATE TABLE invoices (id uuid NOT NULL, tenant_id uuid, UNIQUE (tenant_id, id));', 'CREATE TABLE invoices (tenant_id uuid, id uuid NOT NULL, UNIQUE (tenant_id, id));', "CREATE TABLE invoices (id uuid, tenant_id uuid DEFAULT 'NOT NULL', UNIQUE (tenant_id, id));"])
    assert.match(problems(`${sql}\n${security}${GOOD}`), /manca tenant_id NOT NULL$/, sql);
  assert.match(problems(`CREATE TABLE invoices (id uuid, tenant_id uuid NOT NULL, UNIQUE (id, tenant_id));\n${security}${GOOD}`), /manca indice/);
});

test('the members of the customer of the parent, joined on the column', () => {
  accepted([
    'EXISTS (SELECT 1 FROM projects p JOIN members m ON m.tenant_id = p.tenant_id WHERE p.id = invoices.project_id AND m.user_id = auth.uid())', 'project_id IN (SELECT p.id FROM projects p JOIN members m ON m.tenant_id = p.tenant_id WHERE m.user_id = auth.uid())',
    'EXISTS (SELECT 1 FROM projects p JOIN members m USING (tenant_id) WHERE p.id = invoices.project_id AND m.user_id = auth.uid())', 'EXISTS (SELECT 1 FROM projects p, members m WHERE m.tenant_id = p.tenant_id AND p.id = invoices.project_id AND m.user_id = (SELECT auth.uid()))',
    "(auth.jwt() -> 'tenants') @> to_jsonb(tenant_id::text)", 'auth.uid() = ANY (ARRAY(SELECT m.user_id FROM members m WHERE m.tenant_id = invoices.tenant_id))', 'tenant_id OPERATOR(pg_catalog.=) app.t()',
    'auth.uid() IN (SELECT m.user_id FROM projects p JOIN members m ON m.tenant_id = p.tenant_id WHERE p.id = invoices.project_id)', 'EXISTS (SELECT 1 FROM projects p WHERE p.id = invoices.project_id AND EXISTS (SELECT 1 FROM members m WHERE m.tenant_id = p.tenant_id AND m.user_id = auth.uid()))',
    'EXISTS (SELECT 1 FROM projects p JOIN tenants t ON t.id = p.tenant_id JOIN members m ON m.org_id = t.id WHERE p.id = invoices.project_id AND m.user_id = auth.uid())', 'EXISTS (SELECT 1 FROM projects p JOIN members m ON m.org_id = p.tenant_id WHERE p.id = invoices.project_id AND m.user_id = auth.uid())',
  ]);
  refused([
    'EXISTS (SELECT 1 FROM projects p JOIN members m ON m.tenant_id = p.tenant_id WHERE m.user_id = auth.uid())', 'EXISTS (SELECT 1 FROM projects p JOIN members m ON m.tenant_id = p.tenant_id WHERE p.id = invoices.project_id)',
    'EXISTS (SELECT 1 FROM projects p LEFT JOIN members m ON m.tenant_id = p.tenant_id AND m.user_id = auth.uid() WHERE p.id = invoices.project_id)', 'EXISTS (SELECT 1 FROM projects p JOIN members m ON m.tenant_id = p.tenant_id WHERE p.id = invoices.project_id AND (m.user_id = auth.uid() OR p.open))',
    'EXISTS (SELECT 1 FROM projects p WHERE p.id = invoices.project_id AND EXISTS (SELECT 1 FROM members m WHERE m.tenant_id = app.t()))', 'EXISTS (SELECT 1 FROM projects p WHERE p.id = invoices.project_id AND EXISTS (SELECT 1 FROM members m WHERE m.user_id = auth.uid()))',
    'EXISTS (SELECT 1 FROM projects p JOIN members m ON m.tenant_id = p.tenant_id WHERE p.id = invoices.project_id AND p.at = now())', 'tenant_id = gen_random_uuid()',
    'EXISTS (SELECT 1 FROM projects p JOIN members m ON m.tenant_id = m.tenant_id WHERE p.id = invoices.project_id AND m.user_id = auth.uid())', "to_jsonb(tenant_id::text) @> (auth.jwt() -> 'tenants')",
  ]);
  refused(['EXISTS (SELECT 1 FROM projects p JOIN members m ON m.tenant_id = p.tenant_id WHERE p.id = invoices.project_id AND m.user_id = auth.uid())'], 'app.t()');
});

test('a configured subquery is the same with the names that PostgreSQL adds when it prints it', () => {
  const own = '(SELECT tenant_id FROM profiles WHERE id = auth.uid() AND active = true)';
  accepted(['(tenant_id = ( SELECT profiles.tenant_id\n   FROM profiles\n  WHERE ((profiles.id = auth.uid()) AND (profiles.active = true))))'], own);
  accepted(['(tenant_id = ( SELECT profiles.tenant_id FROM public.profiles WHERE (profiles.id = auth.uid())))'], '(SELECT tenant_id FROM profiles WHERE id = auth.uid())');
  accepted(['(tenant_id = ( SELECT profiles.tenant_id FROM app.profiles WHERE (profiles.id = auth.uid())))'], '(SELECT tenant_id FROM app.profiles WHERE id = auth.uid())');
  refused(['tenant_id = (SELECT tenant_id FROM profiles WHERE id = auth.uid() OR active = true)', 'tenant_id = (SELECT tenant_id FROM other WHERE id = auth.uid() AND active = true)', 'tenant_id = (SELECT profiles.org_id FROM profiles WHERE id = auth.uid() AND active = true)'], own);
});

test('a hostile migration is read in no time', () => {
  for (const sql of ['CREATE INDEX '.repeat(70_000), Array.from({ length: 60_000 }, (_, i) => `$t${i}$ `).join(''), `CREATE TABLE a (${'tenant_id '.repeat(90_000)}`, `${TABLE('a')}`.repeat(2500), 'CREATE TABLE a ('.repeat(20_000), 'ALTER TABLE x '.repeat(60_000), 'CREATE INDEX a ON b '.repeat(45_000), '-- migrate:down\n'.repeat(50_000)]) {
    const from = cpu();
    rlsProblems(sql, 'tenant_id');
    assert.ok(cpu() - from < 2000, `${cpu() - from} ms ${sql.slice(0, 30)}`);
  }
});

test('the protection of one table is not that of another with its name', () => {
  const columns = '(id uuid, tenant_id uuid NOT NULL, UNIQUE (tenant_id, id));\n';
  assert.deepEqual(rlsProblems(`CREATE TABLE other.invoices ${columns}${TABLE()}${GOOD}`, 'tenant_id').length, 1);
  assert.match(problems(`${TABLE()}${GOOD}DROP TABLE invoices;\nCREATE TABLE invoices ${columns}`), /manca ENABLE/);
  assert.match(problems(`${TABLE()}${GOOD}ALTER TABLE invoices RENAME TO bills;\nALTER TABLE bills DISABLE ROW LEVEL SECURITY;`), /bills: manca ENABLE/);
  for (const sql of [
    `${TABLE('app.invoices')}CREATE POLICY p ON app.invoices USING (tenant_id = app.t());`, `SET search_path TO app;\n${TABLE('app.invoices')}${GOOD}`, `${TABLE()}${GOOD}DROP TABLE IF EXISTS x, invoices CASCADE;`, `DROP TABLE IF EXISTS invoices;\n${TABLE()}${GOOD}`,
    `CREATE TABLE invoices_new ${columns}DROP TABLE invoices;\nALTER TABLE invoices_new RENAME TO invoices;\nALTER TABLE invoices ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;\n${GOOD}`, `${TABLE()}CREATE TABLE IF NOT EXISTS invoices ${columns}${GOOD}`,
    `${TABLE()}${GOOD}ALTER TABLE invoices RENAME TO bills;`, `${TABLE()}CREATE POLICY p ON invoices USING (invoices.tenant_id = app.t());\nALTER TABLE invoices RENAME TO bills;`,
  ]) assert.equal(problems(sql), '', sql);
});

test('what is only told in a text protects nothing', () => {
  const columns = 'CREATE TABLE invoices (id uuid, tenant_id uuid NOT NULL, UNIQUE (tenant_id, id));\n';
  const rest = `ALTER TABLE invoices ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;\n${GOOD}`;
  for (const sql of [`${columns}COMMENT ON TABLE invoices IS '\n${rest}';`, `${columns}COMMENT ON TABLE invoices IS $$\n${rest}$$;`, `${columns}INSERT INTO notes VALUES ('${rest}');`]) assert.match(problems(sql), /manca ENABLE/, sql);
  assert.equal(problems(`COMMENT ON TABLE x IS 'CREATE TABLE loose (id int)';`), '');
  for (const sql of [`${columns}DO $$ BEGIN ${rest} END $$;`, `${columns}DO $$ BEGIN EXECUTE 'ALTER TABLE invoices ENABLE ROW LEVEL SECURITY'; EXECUTE 'ALTER TABLE invoices FORCE ROW LEVEL SECURITY'; EXECUTE $q$${GOOD}$q$; END $$;`]) assert.equal(problems(sql), '', sql);
});

test('an index that is taken away is not there', () => {
  const sql = (rest) => `CREATE TABLE invoices (id uuid, tenant_id uuid NOT NULL);\nALTER TABLE invoices ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;\n${GOOD}${rest}`;
  const made = 'CREATE INDEX ix ON invoices (tenant_id, id);\n';
  for (const rest of [`${made}DROP INDEX ix;`, `${made}DROP INDEX CONCURRENTLY IF EXISTS public.ix, other CASCADE;`, 'ALTER TABLE invoices ADD CONSTRAINT k UNIQUE (tenant_id, id);\nALTER TABLE invoices DROP CONSTRAINT IF EXISTS k;']) assert.match(problems(sql(rest)), /manca indice/, rest);
  for (const rest of [made, `DROP INDEX IF EXISTS ix;\n${made}`, `${made}CREATE INDEX iy ON invoices (tenant_id, id);\nDROP INDEX ix;`]) assert.equal(problems(sql(rest)), '', rest);
});

test('a table dropped under a heading that undoes is still created', () => {
  const columns = 'CREATE TABLE invoices (id uuid, tenant_id uuid NOT NULL, UNIQUE (tenant_id, id));\n';
  for (const heading of ['-- Down Migration', '-- ---- Down Migration ----', '-- Down:', '-- Rollback', '-- === UNDO ===', '-- Revert this']) assert.match(problems(`${columns}\n${heading}\nDROP TABLE invoices;`), /manca ENABLE/, heading);
  for (const note of ['', '-- staging, no longer needed\n', '-- the download is over\n']) assert.equal(problems(`-- Rollback: restore the backup\n${columns}${note}DROP TABLE invoices;`), '', note);
});

test('a table made like another has its columns, not its protection', () => {
  const swap = (like, rest = '') => `CREATE TABLE invoices_new (${like});\nALTER TABLE invoices_new ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;\n${rest}DROP TABLE invoices;\nALTER TABLE invoices_new RENAME TO invoices;`;
  const own = 'CREATE POLICY p ON invoices_new USING (tenant_id = app.t());\n';
  for (const like of ['LIKE invoices INCLUDING ALL', 'LIKE public.invoices INCLUDING DEFAULTS INCLUDING INDEXES']) assert.equal(problems(swap(like, own)), '', like);
  assert.match(problems(swap('LIKE invoices INCLUDING ALL')), /manca policy/);
  for (const like of ['LIKE invoices', 'LIKE invoices INCLUDING ALL EXCLUDING INDEXES']) assert.match(problems(swap(like, own)), /: manca indice/, like);
  assert.match(problems(`CREATE TABLE invoices (id uuid, tenant_id uuid);\n${swap('LIKE invoices INCLUDING ALL', own)}`), /manca tenant_id NOT NULL, indice/);
});

test('the search path says where a name without a schema is', () => {
  const columns = '(id uuid, tenant_id uuid NOT NULL, UNIQUE (tenant_id, id));\n';
  const inApp = `${TABLE('app.invoices').split('\n').slice(1).join('\n')}CREATE POLICY p ON app.invoices USING (tenant_id = app.t());\n`;
  assert.equal(problems(`SET search_path TO app, public;\nCREATE TABLE invoices ${columns}${inApp}`), '');
  assert.match(problems(`SET search_path = app;\nCREATE TABLE invoices ${columns}${inApp}SET LOCAL search_path = 'other';\nCREATE TABLE invoices ${columns}`), /^invoices: manca ENABLE[^;]*$/);
  for (const back of ['SET search_path TO DEFAULT;', 'SET search_path TO app;\nRESET search_path;']) assert.equal(problems(`${back}\nCREATE TABLE invoices ${columns}${inApp.replaceAll('app.invoices', 'public.invoices')}`), '', back);
  assert.equal(problems(`CREATE FUNCTION f() RETURNS int LANGUAGE sql SET search_path = app AS $$ SELECT 1 $$;\n${TABLE()}CREATE POLICY p ON public.invoices USING (tenant_id = app.t());`), '');
});

test('what a function would do and the data of a COPY are not done', () => {
  const columns = 'CREATE TABLE invoices (id uuid, tenant_id uuid NOT NULL, UNIQUE (tenant_id, id));\n';
  const body = (text) => `CREATE FUNCTION f() RETURNS void LANGUAGE plpgsql AS $$ BEGIN ${text} END $$;\n`;
  assert.match(problems(`${columns}${body(`ALTER TABLE invoices ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY; ${GOOD}`)}`), /manca ENABLE/);
  assert.match(problems(`${columns}${body('DROP TABLE invoices;')}`), /manca ENABLE/);
  assert.match(problems(`COPY notes (id, text) FROM stdin;\n1\tl'altro\n\\.\n${columns}`), /manca ENABLE/);
  assert.equal(problems(`COPY notes FROM stdin WITH (FORMAT text);\n1\tl'altro\n\\.\n${TABLE()}${GOOD}`), '');
  let deep = '';
  for (let i = 0; i < 3000; i += 1) deep = `$a${i}$ ${deep} $a${i}$`;
  assert.match(problems(`DO ${deep};\n${columns}`), /manca ENABLE/);
});

test('a table made by a query has to be protected like the others', () => {
  const made = 'CREATE TABLE archive AS SELECT * FROM invoices;\n';
  assert.match(problems(made), /^archive: manca tenant_id NOT NULL, ENABLE/);
  assert.match(problems('CREATE TABLE IF NOT EXISTS app.archive (id, tenant_id) AS SELECT id, tenant_id FROM invoices;'), /archive: manca/);
  assert.equal(problems(`${made}ALTER TABLE archive ALTER COLUMN tenant_id SET NOT NULL, ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;\nCREATE INDEX a ON archive (tenant_id, id);\nCREATE POLICY p ON archive USING (tenant_id = app.t());`), '');
  assert.equal(problems('CREATE TEMP TABLE t AS SELECT 1;'), '');
});

test('a column that goes takes with it what leaned on it', () => {
  for (const [rest, what] of [['DROP COLUMN tenant_id CASCADE', /NOT NULL, indice|policy/], ['DROP tenant_id', /policy/], ['DROP COLUMN IF EXISTS id', /manca indice/], ['RENAME COLUMN tenant_id TO customer_id', /NOT NULL.*policy/], ['DROP CONSTRAINT invoices_tenant_id_id_key', /manca indice/]]) assert.match(problems(`${TABLE()}${GOOD}ALTER TABLE invoices ${rest};`), what, rest);
  for (const rest of ['DROP COLUMN note', 'RENAME COLUMN note TO memo', 'RENAME note TO memo', 'DROP CONSTRAINT other']) assert.equal(problems(`${TABLE()}${GOOD}ALTER TABLE invoices ${rest};`), '', rest);
  const bare = `CREATE TABLE invoices (id uuid, tenant_id uuid NOT NULL);\nALTER TABLE invoices ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;\n${GOOD}CREATE INDEX ix ON invoices (tenant_id, id);\n`;
  assert.match(problems(`${bare}ALTER INDEX ix RENAME TO iy;\nDROP INDEX iy;`), /manca indice/);
  for (const rest of ['DROP INDEX IF EXISTS other.ix;', 'ALTER INDEX IF EXISTS ix RENAME TO iy;\nDROP INDEX IF EXISTS ix;']) assert.equal(problems(bare + rest), '', rest);
});

test('a name is looked for where the search path says, and nowhere else', () => {
  const columns = '(id uuid, tenant_id uuid NOT NULL, UNIQUE (tenant_id, id));\n';
  for (const first of ['SET search_path TO public;\n', '']) assert.match(problems(`${first}CREATE TABLE audit.invoices ${columns}DROP TABLE IF EXISTS invoices;`), /invoices: manca ENABLE/, first);
  for (const back of ['RESET search_path;', 'COMMIT;']) assert.match(problems(`BEGIN;\nSET LOCAL search_path TO app;\n${TABLE()}${GOOD}${back}\nCREATE TABLE invoices ${columns}`), /^invoices: manca ENABLE[^;]*$/, back);
  assert.equal(problems(`SET search_path TO app, public;\n${TABLE('public.invoices')}${GOOD}`), '');
  const two = ['public', 'audit'].map((schema) => `CREATE TABLE ${schema}.invoices (id uuid, tenant_id uuid NOT NULL);\nALTER TABLE ${schema}.invoices ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;\nCREATE POLICY p ON ${schema}.invoices USING (tenant_id = app.t());\nCREATE INDEX ix ON ${schema}.invoices (tenant_id, id);\n`).join('');
  assert.equal(problems(two), '');
  for (const schema of ['public', 'audit']) assert.match(problems(`${two}DROP INDEX ${schema}.ix;`), /^invoices: manca indice[^;]*$/, schema);
});

test('the end of a block is not the end of the transaction, and a transaction that ends tells no path', () => {
  const inApp = TABLE('app.invoices') + GOOD.replaceAll('invoices', 'app.invoices');
  const create = /CREATE TABLE[^;]*;/.exec(inApp)[0];
  const block = 'DO $$ BEGIN PERFORM 1; END; $$;\n';
  assert.equal(problems(`BEGIN;\nSET LOCAL search_path TO app;\n${block}${create.replace('app.', '')}${inApp.replace(create, '')}`), '');
  for (const end of ['COMMIT;\n', block]) assert.equal(problems(`${create}\n${end}${inApp.replace(create, '').replaceAll('app.invoices', 'invoices')}`), '', end);
});

test('a query makes a table also with its options, and a renamed column keeps its story', () => {
  for (const options of ['WITH (fillfactor=90)', 'TABLESPACE fast', 'USING heap WITH (fillfactor = 90) TABLESPACE fast']) assert.match(problems(`CREATE TABLE archive\n${options}\nAS SELECT * FROM invoices;`), /^archive: manca/, options);
  const safe = (name, rest) => `CREATE TABLE ${name} (${rest});\nALTER TABLE ${name} ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;\nCREATE POLICY p ON ${name} USING (tenant_id = app.t());\n`;
  assert.match(problems(safe('invoices', 'LIKE base INCLUDING ALL, tenant_id uuid')), /manca tenant_id NOT NULL, indice/);
  assert.match(problems(`${TABLE()}${GOOD}ALTER TABLE invoices RENAME COLUMN id TO invoice_id;\nALTER TABLE invoices DROP COLUMN invoice_id;`), /manca indice/);
  const old = (TABLE() + GOOD).replaceAll('tenant_id', 'account_id');
  assert.equal(problems(`${old}ALTER TABLE invoices RENAME COLUMN account_id TO tenant_id;`), '');
  assert.match(problems(`${old.replace('account_id = app.t()', 'true')}ALTER TABLE invoices RENAME COLUMN account_id TO tenant_id;`), /^invoices: manca policy/);
  assert.match(problems(`CREATE TABLE invoices (id uuid, tenant_id uuid NOT NULL);\nALTER TABLE invoices ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;\n${GOOD}CREATE INDEX ON invoices (tenant_id, id);\nDROP INDEX invoices_tenant_id_id_idx;`), /manca indice/);
  const from = cpu();
  problems(`${TABLE()}${'ALTER TABLE invoices RENAME COLUMN a TO tenant_id;\n'.repeat(15_000)}`);
  assert.ok(cpu() - from < 2000, `${cpu() - from} ms`);
});
