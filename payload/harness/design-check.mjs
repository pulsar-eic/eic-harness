#!/usr/bin/env node
// node harness/design-check.mjs [tokens.css]: the tokens of a design system created by the harness
// exist, are readable, and meet the WCAG contrast of their use. It measures, it does not judge taste.
import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { projectConfig } from './project.mjs';

const COLORS = 'bg surface text text-muted border primary on-primary danger on-danger success on-success focus'.split(' ').map((name) => `--color-${name}`);
const OTHERS = [
  '--font-body', ...[1, 2, 3, 4, 5, 6].map((n) => `--space-${n}`), '--radius-control',
  '--duration-fast', '--duration-base', '--ease-standard',
];
// Text needs 4.5:1; what only marks a boundary or a focus needs 3:1 (WCAG 1.4.3 and 1.4.11).
const PAIRS = [
  ['text', 'bg', 4.5], ['text', 'surface', 4.5], ['text-muted', 'bg', 4.5], ['text-muted', 'surface', 4.5],
  ['on-primary', 'primary', 4.5], ['on-danger', 'danger', 4.5], ['on-success', 'success', 4.5],
  ['focus', 'bg', 3], ['focus', 'surface', 3],
];

const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const value = parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

export function contrast(a, b) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

const declarations = (body) => new Map([...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+?)\s*(?:;|$)/g)].map((m) => [m[1], m[2]]));

const plain = (body) => new Map([...body.matchAll(/(?:^|[;\s])(color|background|background-color)\s*:\s*([^;]+?)\s*(?:;|$)/g)].map((m) => [m[1], m[2]]));
/** Six digits of a literal or of a token, or null when the value is something else. */
const hex = (value, tokens) => {
  const real = tokens.get(/^var\((--[\w-]+)\)$/.exec(value)?.[1]) ?? value;
  if (/^#[0-9a-f]{6}$/i.test(real)) return real;
  return /^#[0-9a-f]{3}$/i.test(real) ? `#${[...real.slice(1)].map((c) => c + c).join('')}` : null;
};

export function designProblems(css) {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  // Tokens of a media query (reduced motion) are overrides, not a theme.
  const top = text.replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
  // `@import …;` before a block is not part of its selector.
  const blocks = [...top.matchAll(/(?<![^{}])([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1].split(';').at(-1).trim(), body: m[2], tokens: declarations(m[2]) }));
  const light = blocks.filter(({ selector }) => /(^|,)\s*:root\s*(,|$)/.test(selector));
  const dark = blocks.filter(({ selector }) => /\[data-theme=["']?dark["']?\]/.test(selector));
  const merge = (list) => new Map(list.flatMap(({ tokens }) => [...tokens]));
  const found = [];
  if (!light.length) return ['nessun blocco :root con i token'];
  const base = merge(light);
  for (const name of OTHERS) if (!base.has(name)) found.push(`manca ${name}`);
  // The word alone proves nothing: the rule has to bring the durations down.
  const calm = [...text.matchAll(/@media[^{]*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)[^{]*\{((?:[^{}]*\{[^{}]*\})*)[^{}]*\}/g)].map((m) => m[1]).join('\n');
  const slow = (name) => {
    const [, value, unit] = /^([\d.]+)(m?s)$/.exec([...calm.matchAll(new RegExp(`${name}\\s*:\\s*([^;}]+)`, 'g'))].at(-1)?.[1].trim() ?? '') ?? [];
    return value === undefined || Number(value) * (unit === 's' ? 1000 : 1) > 1;
  };
  for (const name of ['--duration-fast', '--duration-base']) if (slow(name)) found.push(`prefers-reduced-motion: reduce non porta ${name} a 0.01ms`);
  if (/\binfinite\b/.test(top)) found.push('animazione infinita: il movimento sta nei componenti e si ferma da solo');
  for (const { selector, tokens } of blocks.map((block) => ({ ...block, tokens: plain(block.body) }))) {
    const [front, back] = ['color', 'background-color'].map((name) => tokens.get(name) ?? (name === 'background-color' ? tokens.get('background') : undefined));
    if (front && back && hex(front, base) && hex(back, base) && contrast(hex(front, base), hex(back, base)) < 3) found.push(`${selector}: testo e sfondo quasi uguali (${front} su ${back})`);
  }
  for (const [theme, tokens] of [['chiaro', base], ...(dark.length ? [['scuro', merge(dark)]] : [])]) {
    for (const name of COLORS) {
      if (!tokens.has(name)) found.push(`tema ${theme}: manca ${name}`);
      else if (!/^#[0-9a-f]{6}$/i.test(tokens.get(name))) found.push(`tema ${theme}: ${name} deve essere un esadecimale a sei cifre, è ${tokens.get(name)}`);
    }
    for (const [front, back, minimum] of PAIRS) {
      const [a, b] = [tokens.get(`--color-${front}`), tokens.get(`--color-${back}`)];
      if (![a, b].every((value) => /^#[0-9a-f]{6}$/i.test(value ?? ''))) continue;
      const ratio = contrast(a, b);
      if (ratio < minimum) found.push(`tema ${theme}: ${front} su ${back} ha contrasto ${ratio.toFixed(2)}, serve ${minimum}`);
    }
  }
  return found;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const file = process.argv[2] ?? projectConfig(root).designSystem.tokens;
  if (!file) {
    console.error('design-check: indica il file dei token o compila designSystem.tokens in harness.config.json');
    process.exitCode = 2;
  } else {
    const found = designProblems(readFileSync(path.resolve(root, file), 'utf8'));
    console.log(found.length ? `design-check: ${found.length} problemi\n${found.map((line) => `- ${line}`).join('\n')}` : 'design-check: token completi, contrasti WCAG AA rispettati');
    process.exitCode = found.length ? 1 : 0;
  }
}
