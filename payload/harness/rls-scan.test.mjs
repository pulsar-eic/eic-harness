import assert from 'node:assert/strict';
import { test } from 'node:test';

import { rlsProblems } from './rls-scan.mjs';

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
  const began = Date.now();
  for (const condition of ['('.repeat(50_000), `${'f(tenant_id, '.repeat(16_000)}1${')'.repeat(16_000)}`, `${'NOT ('.repeat(20_000)}a`, 'a = b OR '.repeat(50_000), `${'CASE WHEN '.repeat(5000)}a`, `${'(SELECT '.repeat(20_000)}a`, `${'(a) = ('.repeat(20_000)}a`, `${'coalesce('.repeat(20_000)}a`, `${'exists(select 1 from t where '.repeat(5000)}a`, "';".repeat(20_001)])
    judge(condition);
  let nested = 'true';
  for (let i = 0; i < 40; i += 1) nested = `(SELECT b FROM m WHERE m.id = project_id AND ${nested}) = true`;
  judge(nested);
  rlsProblems(migration('CREATE POLICY p ON invoices USING ('.repeat(4000)), 'tenant_id');
  assert.ok(Date.now() - began < 5000, `${Date.now() - began} ms`);
});
