import assert from 'node:assert/strict';
import { test } from 'node:test';

import { missingRisk, outsidePlan, plannedPaths, redTestsTouched } from './plan-drift.mjs';

test('a code commit of a ticket needs a "Rischio:" line; docs and tests do not', () => {
  assert.equal(missingRisk('feat(api): x (s T1)', 'corpo\n'), true);
  assert.equal(missingRisk('feat(api): x (s T1)', 'corpo\n\nRischio: la cache\n'), false);
  assert.equal(missingRisk('fix(web): y (s T2)', 'Rischio:\n'), true);
  assert.equal(missingRisk('docs(slices): z (s T1)', ''), false);
  assert.equal(missingRisk('test(api): rosso (s T1)', ''), false);
});

const FILES = `# FILES — esempio

## Da modificare

- \`packages/ui/Tabs.tsx\` — \`listStyle\` (righe ~123-140).
- \`apps/web/e2e/*.spec.ts\`
- \`apps/api/src/new-module/\`
- Build: \`pnpm --filter @acme/design-system build\`

## Da leggere, non modificare

- \`packages/ui/tokens/layers.css:66-80\` — la regola.
`;

test('only backticked paths of modifiable sections are planned', () => {
  assert.deepEqual(plannedPaths(FILES), [
    'packages/ui/Tabs.tsx',
    'apps/web/e2e/*.spec.ts',
    'apps/api/src/new-module/',
  ]);
});

test('a file outside the plan is reported; a read-only one counts as outside', () => {
  const planned = plannedPaths(FILES);
  assert.deepEqual(
    outsidePlan(
      [
        'packages/ui/Tabs.tsx',
        'apps/web/e2e/tabs.spec.ts',
        'apps/api/src/new-module/deep/service.ts',
        'docs/slices/esempio/EXIT.md',
        'packages/ui/tokens/layers.css',
        'apps/web/e2e/nested/x.spec.ts',
        'package.json',
      ],
      planned,
      'esempio',
    ),
    ['packages/ui/tokens/layers.css', 'apps/web/e2e/nested/x.spec.ts', 'package.json'],
  );
});

test('a fix may not rewrite a test file of the red commit; code and other files pass', () => {
  const red = ['apps/api/src/x/__tests__/x.spec.ts', 'apps/api/src/x/x.service.ts', 'docs/n.md'];
  assert.deepEqual(
    redTestsTouched(['apps/api/src/x/__tests__/x.spec.ts', 'apps/api/src/x/x.service.ts'], red),
    ['apps/api/src/x/__tests__/x.spec.ts'],
  );
  assert.deepEqual(redTestsTouched(['apps/api/src/x/x.service.ts'], red), []);
  assert.deepEqual(redTestsTouched(['apps/ai/tests/test_ocr.py'], ['apps/ai/tests/test_ocr.py']), [
    'apps/ai/tests/test_ocr.py',
  ]);
});

test('a diff inside the plan is clean', () => {
  assert.deepEqual(outsidePlan(['packages/ui/Tabs.tsx'], plannedPaths(FILES), 'esempio'), []);
});
