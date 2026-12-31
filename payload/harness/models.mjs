// One project policy for Agent calls, CLI checks and frontmatter validation.
export const production = [
  'ai-engineer',
  'backend-engineer',
  'database-architect',
  'devops-engineer',
  'frontend-engineer',
  'qa-engineer',
  'ux-mobile-engineer',
];
export const models = {
  ...Object.fromEntries(production.map((name) => [name, 'opus'])),
  explorer: 'sonnet',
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
