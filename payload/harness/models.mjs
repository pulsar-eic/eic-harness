// One project policy for Agent calls, CLI checks and frontmatter validation.
export const production = [
  'ai-engineer',
  'backend-engineer',
  'database-architect',
  'devops-engineer',
  'frontend-engineer',
  'qa-engineer',
];
export const models = {
  ...Object.fromEntries(production.map((name) => [name, 'opus'])),
  explorer: 'sonnet',
  'ux-visitor': 'opus',
  'ux-analyst': 'opus',
  'ux-designer': 'opus',
  'ui-auditor': 'opus',
  'art-director': 'opus',
  'visual-designer': 'opus',
  'ux-writer': 'opus',
  'interaction-designer': 'opus',
  'interface-reviewer': 'opus',
  verifier: 'sonnet',
  'security-verifier': 'sonnet',
  'security-reviewer': 'opus',
  'minimalism-checker': 'opus',
  'silent-failure-hunter': 'opus',
  'type-design-analyzer': 'opus',
};
export function choices(type) {
  if (type === 'fork') return [];
  if (type === 'Explore') return ['sonnet'];
  if (type === 'Plan') return ['fable'];
  if (production.includes(type) || type === 'general-purpose') return ['opus', 'fable'];
  return [Object.hasOwn(models, type) ? models[type] : 'opus'];
}
