// What a Bash tool command does to the repository, read without running it: the files it writes
// (with the written text when the text is in the command itself: heredoc, echo/printf, sed/perl
// replacement), the env assignments it makes and the git invocations it runs. guard-hook.mjs
// judges these exactly as it judges an Edit/Write, so `sed -i`, `cat > f <<EOF`, `tee`, `cp`, `mv`
// and `rm` are no longer a way around it.
//
// A best-effort lexer, not a shell: it sees what is written literally. Runtime values ($VAR,
// loops, scripts run by python/node) stay invisible; the commit-time gate is the backstop.
import path from 'node:path';

const SEPARATORS = new Set([';', '&&', '||', '|', '|&', '&', '\n', '(', ')']);
const OUTPUT = new Set(['>', '>>', '>|', '&>', '&>>']);
// `5,10`, `/start/,/end/!`: the lines a sed command works on.
const ADDRESS = /(^|[\n;{}])\s*(?:\d+|\$|\/(?:\\.|[^\\/\n])*\/I?)(?:,(?:\+?\d+|\$|\/(?:\\.|[^\\/\n])*\/I?))?\s*!?/g;
const REDIRECT = /^(?:&>>|&>|>>|>\||>&|>|<<<|<<-|<<|<>|<&|<)/;
const HEREDOC = /^<<(-?)\s*(['"]?)([\w.-]+)\2/;
const ASSIGNMENT = /^[A-Za-z_]\w*=/;
const KEYWORDS = new Set('! { } if then else elif fi do done while until time'.split(' '));
const WRAPPERS = new Set(['sudo', 'doas', 'xargs', 'env', 'command', 'nohup', 'exec', 'nice', 'timeout', 'stdbuf']);
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh']);
// The options of a wrapper that take the next word.
const WRAPPER_VALUES = { xargs: ['-I', '-P', '-L', '-d', '-E'], timeout: ['-k', '--kill-after', '--signal'] };
const DATABASES = new Set(['psql', 'mysql', 'mariadb', 'sqlite3', 'mongosh', 'mongo']);
const MAX_DEPTH = 3;

// Heredoc bodies start on the line after their `<<TAG`; returns the index after the last body.
function skipBodies(src, i, tags, onBody = () => {}) {
  for (const { tag, dash } of tags) {
    const lines = [];
    while (i < src.length) {
      const nl = src.indexOf('\n', i);
      const end = nl < 0 ? src.length : nl;
      const line = src.slice(i, end);
      i = end + 1;
      if ((dash ? line.replace(/^\t+/, '') : line) === tag) break;
      lines.push(line);
    }
    onBody(lines.join('\n'));
  }
  return i;
}

function closeDouble(src, i) {
  let j = i + 1;
  while (j < src.length && src[j] !== '"') {
    if (src[j] === '\\') j += 2;
    else if (src.startsWith('$(', j)) j = closeParen(src, j + 1) + 1;
    else if (src[j] === '`') j = closeBacktick(src, j) + 1;
    else j += 1;
  }
  return j;
}

function closeBacktick(src, i) {
  const end = src.indexOf('`', i + 1);
  return end < 0 ? src.length : end;
}

// Index of the `)` matching the `(` at `open`, aware of quotes and heredocs: a commit message
// passed as "$(cat <<'EOF' … EOF)" holds apostrophes and parentheses of its own.
function closeParen(src, open) {
  let depth = 0;
  const tags = [];
  for (let i = open; i < src.length; i += 1) {
    const c = src[i];
    if (c === '\\') i += 1;
    else if (c === "'") {
      const end = src.indexOf("'", i + 1);
      i = end < 0 ? src.length : end;
    } else if (c === '"') i = closeDouble(src, i);
    else if (c === '<' && src[i + 1] === '<' && src[i + 2] !== '<') {
      const match = HEREDOC.exec(src.slice(i));
      if (match) {
        tags.push({ tag: match[3], dash: match[1] === '-' });
        i += match[0].length - 1;
      }
    } else if (c === '\n' && tags.length) i = skipBodies(src, i + 1, tags.splice(0)) - 1;
    else if (c === '(') depth += 1;
    else if (c === ')' && (depth -= 1) === 0) return i;
  }
  return src.length - 1;
}

// Words and operators; heredoc bodies are attached to their tag word, `$(…)` sources collected.
export function tokenize(src) {
  const tokens = [];
  const substitutions = [];
  const pending = [];
  let word = null;
  let i = 0;
  const append = (text) => {
    word = (word ?? '') + text;
  };
  const substitution = (open) => {
    const end = closeParen(src, open);
    substitutions.push(src.slice(open + 1, end));
    append(src.slice(open - 1, end + 1));
    return end + 1;
  };
  const flush = () => {
    if (word === null) return;
    const token = { type: 'word', value: word };
    const previous = tokens.at(-1);
    if (previous?.type === 'op' && previous.value.startsWith('<<') && previous.value !== '<<<') {
      pending.push({ tag: word, dash: previous.value === '<<-', token });
    }
    tokens.push(token);
    word = null;
  };
  const op = (value) => {
    flush();
    tokens.push({ type: 'op', value });
  };

  while (i < src.length) {
    const c = src[i];
    if (c === '\\') {
      if (src[i + 1] !== '\n') append(src[i + 1] ?? '');
      i += 2;
    } else if (c === "'") {
      const end = src.indexOf("'", i + 1);
      const stop = end < 0 ? src.length : end;
      append(src.slice(i + 1, stop));
      i = stop + 1;
    } else if (c === '"') {
      let j = i + 1;
      let text = '';
      while (j < src.length && src[j] !== '"') {
        if (src[j] === '\\' && '"\\$`\n'.includes(src[j + 1] ?? '')) {
          if (src[j + 1] !== '\n') text += src[j + 1];
          j += 2;
        } else if (src.startsWith('$(', j)) {
          const end = closeParen(src, j + 1);
          substitutions.push(src.slice(j + 2, end));
          text += src.slice(j, end + 1);
          j = end + 1;
        } else {
          text += src[j];
          j += 1;
        }
      }
      append(text);
      i = j + 1;
    } else if (c === '$' && src[i + 1] === '(') {
      i = substitution(i + 1);
    } else if (c === '`') {
      const end = closeBacktick(src, i);
      append(src.slice(i, end + 1));
      i = end + 1;
    } else if (c === '#' && word === null) {
      while (i < src.length && src[i] !== '\n') i += 1;
    } else if (c === ' ' || c === '\t') {
      flush();
      i += 1;
    } else if (c === '\n') {
      op('\n');
      const waiting = pending.splice(0);
      let k = 0;
      i = skipBodies(src, i + 1, waiting, (body) => {
        waiting[k].token.body = body;
        k += 1;
      });
    } else if (c === '>' || c === '<' || (c === '&' && src[i + 1] === '>')) {
      // `2>file`: the digits already read are a file descriptor, not a word.
      if (word !== null && /^\d+$/.test(word)) word = null;
      const match = REDIRECT.exec(src.slice(i));
      op(match[0]);
      i += match[0].length;
    } else if (['&&', '||', '|&'].includes(src.slice(i, i + 2))) {
      op(src.slice(i, i + 2));
      i += 2;
    } else if (';|&()'.includes(c)) {
      op(c);
      i += 1;
    } else {
      append(c);
      i += 1;
    }
  }
  flush();
  return { tokens, substitutions };
}

// Simple commands with their redirections, stdin text (heredoc/herestring), pipe upstream and the
// parentheses they are in: a `cd` in a subshell ends with it.
export function parseCommands(src) {
  const { tokens, substitutions } = tokenize(src);
  const list = [];
  let groups = [];
  let opened = 0;
  const fresh = () => ({ words: [], redirects: [], input: null, upstream: null, groups });
  let current = fresh();
  for (let k = 0; k < tokens.length; k += 1) {
    const token = tokens[k];
    if (token.type === 'op' && SEPARATORS.has(token.value)) {
      const done = current.words.length || current.redirects.length ? current : null;
      if (done) list.push(done);
      if (token.value === '(') groups = [...groups, (opened += 1)];
      else if (token.value === ')') groups = groups.slice(0, -1);
      current = fresh();
      if (done && (token.value === '|' || token.value === '|&')) current.upstream = done;
      continue;
    }
    if (token.type === 'op') {
      const target = tokens[k + 1]?.type === 'word' ? tokens[(k += 1)] : null;
      if (token.value === '<<<') current.input = target?.value ?? null;
      else if (token.value.startsWith('<<')) current.input = target?.body ?? null;
      current.redirects.push({ op: token.value, target: target?.value ?? null });
      continue;
    }
    current.words.push(token.value);
  }
  if (current.words.length || current.redirects.length) list.push(current);
  return { commands: list, substitutions };
}

// Leading keywords, env assignments and wrappers (`sudo`, `env`, `timeout 60`) are not the command.
function unwrap(words) {
  const env = [];
  let k = 0;
  while (k < words.length) {
    const word = words[k];
    if (KEYWORDS.has(word)) k += 1;
    else if (ASSIGNMENT.test(word)) {
      env.push(word);
      k += 1;
    } else if (word === 'export' || word === 'declare') {
      env.push(...words.slice(k + 1).filter((w) => ASSIGNMENT.test(w)));
      return { env, argv: [] };
    } else if (WRAPPERS.has(path.basename(word))) {
      const wrapper = path.basename(word);
      k += 1;
      while (k < words.length && words[k].startsWith('-')) {
        const takesValue = ['-n', '-u', '-s'].includes(words[k]) || WRAPPER_VALUES[wrapper]?.includes(words[k]);
        k += takesValue ? 2 : 1;
      }
      if (wrapper === 'timeout') k += 1;
    } else break;
  }
  return { env, argv: words.slice(k) };
}

// The text a sed/perl script puts into the file: replacement parts of `s` commands, plus whatever
// is not an `s` command (a/i/c text). The pattern side and the addresses are left out, so
// `s/it.only(/it(/` and `/it.only(/d` add nothing suspicious.
export function scriptAdded(script) {
  const added = [];
  const rest = String(script).replace(
    /s([^\w\s\\])((?:\\.|(?!\1)[^\\])*)\1((?:\\.|(?!\1)[^\\])*)\1[a-zA-Z0-9]*/g,
    (_, _delimiter, _pattern, replacement) => {
      added.push(replacement);
      return '\n';
    },
  ).replace(ADDRESS, '$1');
  if (rest.trim()) added.push(rest);
  return added.join('\n');
}

function positional(args, takesValue = new Set()) {
  const out = [];
  for (let k = 0; k < args.length; k += 1) {
    if (args[k] === '--') return out.concat(args.slice(k + 1));
    if (args[k].startsWith('-') && args[k] !== '-') {
      if (takesValue.has(args[k])) k += 1;
      continue;
    }
    out.push(args[k]);
  }
  return out;
}

// sed/perl: in-place flag, scripts and files. A cluster stops at `i` (the rest is the backup
// suffix) or at the script flag (the rest, or the next word, is the script).
function inPlaceEdit(args, scriptFlags) {
  let inPlace = false;
  const scripts = [];
  const rest = [];
  for (let k = 0; k < args.length; k += 1) {
    const arg = args[k];
    if (arg === '--') {
      rest.push(...args.slice(k + 1));
      break;
    }
    if (arg.startsWith('--')) {
      if (arg === '--in-place' || arg.startsWith('--in-place=')) inPlace = true;
      else if (arg === '--expression') scripts.push(args[(k += 1)] ?? '');
      else if (arg.startsWith('--expression=')) scripts.push(arg.slice('--expression='.length));
      continue;
    }
    if (arg.startsWith('-') && arg.length > 1) {
      const cluster = arg.slice(1);
      for (let c = 0; c < cluster.length; c += 1) {
        if (cluster[c] === 'i') {
          inPlace = true;
          // macOS takes the backup suffix as a word of its own: `-i ''`, `-i .bak`.
          if (c === cluster.length - 1 && /^(?:\.\w+)?$/.test(args[k + 1] ?? 'x')) k += 1;
          break;
        }
        if (scriptFlags.includes(cluster[c])) {
          scripts.push(cluster.slice(c + 1) || (args[(k += 1)] ?? ''));
          break;
        }
      }
      continue;
    }
    rest.push(arg);
  }
  return { inPlace, scripts, rest };
}

// Without -e, sed's first operand is the script; perl's is a script file, unreadable here.
function editScripts(name, args) {
  const { inPlace, scripts, rest } = inPlaceEdit(args, name === 'sed' ? 'ef' : 'eE');
  const operandScript = name === 'sed' && !scripts.length;
  const literal = operandScript ? rest.slice(0, 1) : scripts;
  return {
    inPlace,
    files: operandScript ? rest.slice(1) : rest,
    added: literal.length ? literal.map(scriptAdded).join('\n') : null,
  };
}

function copyTarget(args, takesValue) {
  const target = args.find((a) => a.startsWith('--target-directory='));
  const t = args.indexOf('-t');
  const files = positional(args, new Set([...takesValue, '-t']));
  if (target || t >= 0) {
    return { dest: target ? target.split('=')[1] : args[t + 1], sources: files };
  }
  return files.length >= 2 ? { dest: files.at(-1), sources: files.slice(0, -1) } : null;
}

// A shell without `-c` and without a script runs what it receives.
function readsInput(args) {
  for (let k = 0; k < args.length; k += 1) {
    if (/^-[a-zA-Z]*s$/.test(args[k])) return true;
    if (!/^[-+]/.test(args[k])) return false;
    if (/^[-+][a-zA-Z]*[oO]$/.test(args[k])) k += 1;
  }
  return true;
}

function gitInvocation(args) {
  const config = [];
  const dirs = [];
  const workTrees = [];
  const gitDirs = [];
  let k = 0;
  while (k < args.length && args[k].startsWith('-')) {
    const arg = args[k];
    if (arg === '-c') config.push(args[(k += 1)] ?? '');
    else if (arg === '-C') dirs.push(args[(k += 1)] ?? '.');
    else if (arg.startsWith('--config-env=')) config.push(arg.slice('--config-env='.length));
    else if (arg === '--work-tree') workTrees.push(args[(k += 1)] ?? '.');
    else if (arg.startsWith('--work-tree=')) workTrees.push(arg.slice('--work-tree='.length));
    else if (arg === '--git-dir') gitDirs.push(args[(k += 1)] ?? '.');
    else if (arg.startsWith('--git-dir=')) gitDirs.push(arg.slice('--git-dir='.length));
    else if (arg === '--namespace') k += 1;
    k += 1;
  }
  return { config, dirs, workTrees, gitDirs, sub: args[k] ?? '', args: args.slice(k + 1) };
}

// Text that a command sends to stdout when the command itself contains it.
function emitted(name, args, command) {
  if (name === 'echo') return args.filter((a) => !/^-[neE]+$/.test(a)).join(' ');
  if (name === 'printf') return args.join(' ');
  if (name === 'sed' || name === 'perl') return editScripts(name, args).added;
  if (name === 'cat' && positional(args).length === 0)
    return command.input ?? command.upstream?.emitted ?? null;
  return null;
}

/**
 * @returns {{ env: string[],
 *   git: {config: string[], dirs: string[], workTrees: string[], gitDirs: string[], cwd: string[],
 *     sub: string, args: string[]}[],
 *   writes: {file: string, cwd: string[], added: string|null, append: boolean, rename?: boolean,
 *     sources?: string[], partial?: boolean}[],
 *   runs: string[][], finds: {args: string[], cwd: string[]}[], sql: {name: string, text: string}[] }}
 * `runs` is the argv of every simple command, wrappers stripped (`bash x.sh` keeps `bash`).
 * `cwd` is the chain of literal `cd` arguments before the write, to resolve against the tool cwd.
 * `rename` marks a move or removal (mv, rm, git mv, git rm) rather than new content; `recursive` an `rm -r`.
 * `partial`: `added` is only the new piece of the file (sed, perl), not its whole text.
 * `finds` are the arguments of every `find`, with its folder: it can remove files too.
 * `sql` is what a database client is given, by argument or by standard input.
 */
export function bashEffects(src, depth = 0, cds = []) {
  const effects = { env: [], git: [], writes: [], runs: [], finds: [], sql: [] };
  if (depth > MAX_DEPTH) return effects;
  let cwd = [...cds];
  let previous = cwd;
  let groups = [];
  const outside = [];
  const merge = (nested) => {
    effects.env.push(...nested.env);
    effects.git.push(...nested.git);
    effects.writes.push(...nested.writes);
    effects.runs.push(...nested.runs);
    effects.finds.push(...nested.finds);
    effects.sql.push(...nested.sql);
  };
  const { commands, substitutions } = parseCommands(String(src ?? ''));
  for (const inner of substitutions) merge(bashEffects(inner, depth + 1, cwd));

  for (const command of commands) {
    while (groups.some((group, i) => command.groups[i] !== group)) {
      [cwd, previous] = outside.pop();
      groups = groups.slice(0, -1);
    }
    for (const group of command.groups.slice(groups.length)) {
      outside.push([cwd, previous]);
      groups = [...groups, group];
    }
    const { env, argv } = unwrap(command.words);
    effects.env.push(...env);
    const name = path.basename(argv[0] ?? '');
    const args = argv.slice(1);
    if (argv.length) effects.runs.push(argv);
    const write = (file, added, append = false, extra = {}) =>
      effects.writes.push({ file, cwd: [...cwd], added, append, ...extra });
    command.emitted = emitted(name, args, command);
    if (DATABASES.has(name)) effects.sql.push({ name, text: [...args, command.input ?? command.upstream?.emitted ?? ''].join('\n') });

    for (const { op, target } of command.redirects) {
      if (OUTPUT.has(op) && target && !target.startsWith('/dev/')) {
        write(target, command.emitted, op.endsWith('>>'));
      }
    }

    if ((name === 'cd' || name === 'pushd') && args[0]) [cwd, previous] = [args[0] === '-' ? previous : [...cwd, args[0]], cwd];
    else if (name === 'popd') [cwd, previous] = [previous, cwd];
    else if (name === 'find') effects.finds.push({ args, cwd: [...cwd] });
    else if (name === 'sed' || name === 'perl') {
      const edit = editScripts(name, args);
      if (edit.inPlace) for (const file of edit.files) write(file, edit.added, false, { partial: true });
    } else if (name === 'tee') {
      const added = command.input ?? command.upstream?.emitted ?? null;
      const append = args.includes('-a') || args.includes('--append');
      for (const file of positional(args)) write(file, added, append);
    } else if (name === 'cp' || name === 'install' || name === 'ln' || name === 'mv') {
      const takes = name === 'install' ? ['-m', '-o', '-g', '-S'] : ['-S'];
      const copy = copyTarget(args, takes);
      if (copy) {
        const rename = name === 'mv' ? { rename: true } : {};
        write(copy.dest, null, false, {
          ...rename,
          sources: copy.sources.map((s) => path.basename(s)),
        });
        if (name === 'mv') for (const source of copy.sources) write(source, null, false, rename);
      }
    } else if (['rm', 'unlink', 'truncate', 'shred'].includes(name)) {
      const recursive = name === 'rm' && args.some((a) => a === '--recursive' || /^-[a-zA-Z]*[rR]/.test(a));
      const rename = name === 'truncate' ? {} : { rename: true, ...(recursive ? { recursive } : {}) };
      for (const file of positional(args, new Set(['-s', '-n']))) {
        write(file, null, false, rename);
      }
    } else if (name === 'dd') {
      for (const arg of args) if (arg.startsWith('of=')) write(arg.slice(3), null);
    } else if (name === 'git') {
      const git = { ...gitInvocation(args), cwd: [...cwd] };
      effects.git.push(git);
      const move = git.sub === 'mv' ? copyTarget(git.args, []) : null;
      if (move) write(move.dest, null, false, { rename: true, sources: move.sources.map((s) => path.basename(s)) });
      if (git.sub === 'rm' || git.sub === 'mv') {
        for (const file of move ? move.sources : positional(git.args)) write(file, null, false, { rename: true });
      }
    } else if (SHELLS.has(name)) {
      const flag = args.findIndex((a) => /^-[a-zA-Z]*c[a-zA-Z]*$/.test(a));
      if (flag >= 0 && args[flag + 1] !== undefined)
        merge(bashEffects(args[flag + 1], depth + 1, cwd));
      else if (flag < 0 && readsInput(args)) merge(bashEffects(command.input ?? command.upstream?.emitted, depth + 1, cwd));
    } else if (name === 'eval') {
      merge(bashEffects(args.join(' '), depth + 1, cwd));
    }
  }
  return effects;
}
