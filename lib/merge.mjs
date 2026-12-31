// Files shared with the project: how our part goes in, and how it comes out again leaving only
// what the user wrote. Pure text in, text out.
import { isDeepStrictEqual as same } from 'node:util';

const object = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const has = (list, item) => Array.isArray(list) && list.some((other) => same(other, item));

// The project's own value wins; lists are joined; objects are merged.
export function mergeJson(mine, ours) {
  if (Array.isArray(mine) && Array.isArray(ours)) return [...mine, ...ours.filter((item) => !has(mine, item))];
  if (object(mine) && object(ours)) {
    const merged = { ...mine };
    for (const [key, value] of Object.entries(ours)) merged[key] = key in mine ? mergeJson(mine[key], value) : value;
    return merged;
  }
  return mine;
}

const commandsOf = (group) => (Array.isArray(group?.hooks) ? group.hooks.map((hook) => hook?.command) : []);

/** A hook of ours whose timeout or matcher the user changed stays theirs: added again, it would run twice. */
export function mergeSettings(mine, ours) {
  const hooks = {};
  for (const [event, groups] of Object.entries(ours.hooks)) {
    const present = Array.isArray(mine.hooks?.[event]) ? mine.hooks[event] : [];
    const count = (list, command) => list.filter((group) => commandsOf(group).includes(command)).length;
    const missing = groups.filter((group) => {
      const [command] = commandsOf(group);
      return count(present, command) < count(groups, command) && !present.some((other) => other?.matcher === group.matcher && commandsOf(other).includes(command));
    });
    if (missing.length) hooks[event] = missing;
  }
  return mergeJson(mine, { ...ours, hooks });
}

// Up to 4.6.1 our arguments were appended to those of a server the user already had.
const mixed = (server, theirs, ours) => theirs !== undefined && !same(server, theirs) && same(server, mergeJson(theirs, ours));

/** A server the user has is never entered; ours follows the pinned version. `old`: as we last wrote it. */
export function mergeServers(mine, ours, old, before) {
  if ('mcpServers' in mine && !object(mine.mcpServers)) return mine;
  const servers = { ...mine.mcpServers };
  for (const [name, server] of Object.entries(ours.mcpServers)) {
    const theirs = before?.mcpServers?.[name];
    if (!(name in servers)) servers[name] = server;
    else if (mixed(servers[name], theirs, old.mcpServers[name])) servers[name] = theirs;
    else if (theirs === undefined && same(servers[name], old.mcpServers[name])) servers[name] = server;
  }
  return { ...mine, mcpServers: servers };
}

// Joined again, the parts give back the same text.
const tomlParts = (text) => text.split(/^(?=[ \t]*\[)/m);
const SERVERS = ['engram', 'context7'];
const tomlServer = (text, name) => tomlParts(text).find((part) => part.startsWith(`[mcp_servers.${name}]`)).trim();

/** Every way TOML has to declare the server: a second table with the same name is an error. */
export function hasServer(text, name) {
  const key = `(?:${name}|"${name}"|'${name}')`;
  return (
    new RegExp(`^[ \\t]*\\[[ \\t]*mcp_servers[ \\t]*\\.[ \\t]*${key}[ \\t]*[\\].]`, 'm').test(text) ||
    new RegExp(`^[ \\t]*mcp_servers[ \\t]*(?:=|\\.[ \\t]*${key})`, 'm').test(text) ||
    tomlParts(text).some((part) => /^[ \t]*\[[ \t]*mcp_servers[ \t]*\]/.test(part) && new RegExp(`^[ \\t]*${key}[ \\t]*[=.]`, 'm').test(part))
  );
}

/** An existing Codex profile stays as it is: only the two servers are added, or updated when still ours. */
export function mergeToml(text, ours, old) {
  let merged = text;
  const missing = [];
  for (const name of SERVERS) {
    const section = tomlServer(ours, name);
    const previous = tomlServer(old, name);
    if (!hasServer(merged, name)) missing.push(section);
    else merged = tomlParts(merged).map((part) => (part.trim() === previous ? part.replace(previous, () => section) : part)).join('');
  }
  return missing.length ? `${merged.trimEnd()}${merged.trim() ? '\n\n' : ''}${missing.join('\n\n')}\n` : merged;
}

export function putBlock(text, body, [open, close]) {
  const block = `${open}\n${body.trim()}\n${close}`;
  const start = text.indexOf(open);
  const end = text.indexOf(close);
  if (start >= 0 && end > start) return text.slice(0, start) + block + text.slice(end + close.length);
  return `${text.trimEnd()}${text.trim() ? '\n\n' : ''}${block}\n`;
}

export function dropBlock(text, [open, close]) {
  const start = text.indexOf(open);
  const end = text.indexOf(close);
  if (start < 0 || end < start) return text;
  return `${text.slice(0, start).trimEnd()}\n${text.slice(end + close.length).trimStart()}`.trimStart();
}

const empty = (value) => typeof value === 'object' && value !== null && !Object.keys(value).length;

// The inverse of mergeJson: what is ours goes, unless the user already had it.
function unmerge(mine, ours, base) {
  if (Array.isArray(mine)) return mine.filter((item) => !has(ours, item) || has(base, item));
  const left = { ...mine };
  for (const [key, value] of Object.entries(ours)) {
    if (!(key in left)) continue;
    const had = object(base) && key in base;
    if ((object(left[key]) && object(value)) || (Array.isArray(left[key]) && Array.isArray(value))) {
      left[key] = unmerge(left[key], value, had ? base[key] : undefined);
      if (!had && empty(left[key])) delete left[key];
    } else if (!had && same(left[key], value)) delete left[key];
  }
  return left;
}

// A hook of ours the user retouched still starts a script that goes away.
function dropDeadHooks(settings, scripts) {
  if (!object(settings.hooks)) return settings;
  const dead = (hook) => scripts.has(/CLAUDE_PROJECT_DIR\}?"?\/(harness\/[\w.-]+)/.exec(hook?.command ?? '')?.[1]);
  const hooks = {};
  for (const [event, groups] of Object.entries(settings.hooks)) {
    if (!Array.isArray(groups)) hooks[event] = groups;
    else {
      const left = groups.map((group) => (Array.isArray(group?.hooks) ? { ...group, hooks: group.hooks.filter((hook) => !dead(hook)) } : group)).filter((group, i) => !empty(group?.hooks) || empty(groups[i]?.hooks));
      if (left.length || !groups.length) hooks[event] = left;
    }
  }
  const { hooks: _, ...rest } = settings;
  return empty(hooks) && !empty(settings.hooks) ? rest : { ...settings, hooks };
}

function userServers(mine, ours, old, base) {
  if (!object(mine.mcpServers)) return mine;
  const servers = { ...mine.mcpServers };
  for (const name of Object.keys(ours.mcpServers)) {
    const theirs = base?.mcpServers?.[name];
    if (theirs === undefined) {
      // With a key the user added or changed it is theirs, even if our Engram no longer starts.
      if (same(servers[name], ours.mcpServers[name]) || same(servers[name], old.mcpServers[name])) delete servers[name];
    } else if ([ours, old].some((from) => mixed(servers[name], theirs, from.mcpServers[name]))) servers[name] = theirs;
  }
  const { mcpServers: _, ...rest } = mine;
  return empty(servers) && !object(base?.mcpServers) ? rest : { ...mine, mcpServers: servers };
}

function userToml(text, sources, base) {
  const had = new Set(tomlParts(base ?? '').flatMap((part) => [part.trim(), ...part.split('\n')]));
  const ours = sources.flatMap(tomlParts).map((part) => part.trim()).filter((part) => !had.has(part));
  const top = new Set(sources.flatMap((source) => tomlParts(source)[0].split('\n')).filter((line) => !had.has(line)));
  const parts = tomlParts(text);
  // A table of ours is edited also by a table of the user's below it: alone, that one would mean nothing.
  const extended = (section) => parts.some((part) => part.startsWith(section.split('\n')[0].replace(/\]$/, '.')) && !ours.some((own) => part.startsWith(own)));
  return parts
    .map((part, i) => {
      if (i === 0 && !/^[ \t]*\[/.test(part)) return part.split('\n').filter((line) => !line.trim() || !top.has(line)).join('\n');
      const own = ours.find((section) => section && part.startsWith(section) && !extended(section));
      const rest = own === undefined ? part : part.slice(own.length);
      // A key added inside our section would end up in the section before it: then all of it stays.
      return own !== undefined && rest.split('\n').every((line, n) => !line.trim() || (n > 0 && line.trim().startsWith('#'))) ? rest.trimStart() : part;
    })
    .join('');
}

const parse = (text) => (text?.trim() ? JSON.parse(text) : {});
export const printJson = (value, like) => `${JSON.stringify(value, null, /^([ \t]+)"/m.exec(like ?? '')?.[1] ?? '  ')}\n`;

/**
 * What the user wrote in a merged file, '' when nothing. `base`: the text before our first merge, or null.
 * `ours` and `old` are our texts, now and as last written; `scripts` the harness files that go away.
 */
export function userText(rel, text, base, { ours, old, blocks, scripts }) {
  if (rel.endsWith('.json')) {
    const mine = parse(text);
    const [now, then, had] = [parse(ours[rel]), parse(old[rel]), parse(base)];
    const left = rel === '.mcp.json' ? userServers(mine, now, then, had) : dropDeadHooks(unmerge(mine, now, had), scripts);
    if (same(left, mine)) return text;
    return empty(left) ? '' : printJson(left, text);
  }
  if (rel.endsWith('.toml')) return userToml(text, [ours[rel], old[rel]], base);
  let left = blocks[rel].reduce(dropBlock, text);
  // Gentle-AI adds its folder when it does not find this exact line, as with the block up to 4.6.1.
  if (rel === '.gitignore' && !base?.includes('.atl/')) left = left.replace(/# Local AI runtime state\n\.atl\/\n?/, '');
  return left.trim() ? left : '';
}

export const sameText = (rel, a, b) => (rel.endsWith('.json') ? same(parse(a), parse(b)) : (a ?? '').trim() === (b ?? '').trim());

const CARRIES = /HARNESS:START|CLAUDE_PROJECT_DIR\/harness\/|harness\/\.tools\/bin\/engram/;

/**
 * The text to give back at uninstall, from the file as it is now. The recorded one is not enough: the
 * user goes on writing after the first installation, and in a clone the file arrives with our part in it.
 */
export function beforeText(rel, text, recorded, context) {
  if (text === null) return null;
  if (recorded === undefined && !CARRIES.test(text)) return text;
  const base = typeof recorded === 'string' && CARRIES.test(recorded) ? userText(rel, recorded, null, context) || null : (recorded ?? null);
  const user = userText(rel, text, base, context);
  return sameText(rel, user, base) ? base : user;
}
