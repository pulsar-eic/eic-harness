// What cannot be taken back: files outside the project, uncommitted work, and anything that leaves
// this machine. guard-hook.mjs denies what no task needs (`rm -rf ~`) and asks the user for the rest;
// both answers hold in bypassPermissions mode too.
//
// It reads literal text, like bash-effects.mjs: `node -e`, `python -c` and values computed at runtime
// stay invisible. A tool that is not in the table passes.
import { lstatSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const words = (list) => new RegExp(`(?:^| )(?:${list})(?= |$)`);

// Program -> the arguments that publish, deploy or destroy.
const REMOTE = {
  netlify: words('deploy|sites:delete|env:(?:set|unset|import)'),
  fly: words('deploy|launch|destroy|scale|secrets (?:set|unset|import)'),
  railway: words('up|redeploy|down|delete'),
  heroku: words('pg:reset|apps:destroy|addons:destroy|releases:rollback|rollback|container:release|config:(?:set|unset)|ps:scale'),
  wrangler: words('deploy|publish|delete|rollback|secret (?:put|delete|bulk)|--remote'),
  firebase: words('deploy|firestore:delete|database:remove|functions:delete|hosting:disable'),
  kubectl: words('apply|delete|create|replace|patch|scale|set|drain|cordon|edit|annotate|label|taint|expose|autoscale|run|rollout (?:restart|undo)'),
  helm: words('install|upgrade|uninstall|delete|rollback'),
  terraform: words('apply|destroy|import|taint|force-unlock|state (?:rm|mv|push)'),
  pulumi: words('up|update|destroy|import'),
  cdk: words('deploy|destroy'),
  sst: words('deploy|remove'),
  serverless: words('deploy|remove'),
  sam: words('deploy|delete|sync'),
  eb: words('deploy|terminate|create'),
  aws: /(?:^| )(?:s3 (?:rm|rb)|[a-z0-9-]+ (?:delete|terminate|create|update|put|modify|run|stop|start|reboot|publish|invoke|deploy)(?:-[a-z0-9-]+)?)(?= |$)/,
  gcloud: words('deploy|delete|create|update|reset|set-iam-policy|add-iam-policy-binding|storage (?:rm|mv|rsync)'),
  az: words('delete|create|update|deploy|up|start|stop|restart|purge'),
  gsutil: words('rm|mv|rb|rsync'),
  docker: words('push|--push|volume (?:rm|prune)'),
  cargo: words('publish|yank'),
  twine: words('upload'),
  uv: words('publish'),
  poetry: words('publish'),
  gem: words('push|yank'),
  mvn: words('deploy|release:perform'),
  gradle: /(?:^| |:)publish(?!\w*ToMavenLocal(?: |$))\w*(?= |$)/,
  dotnet: words('nuget (?:push|delete)'),
  dart: words('pub publish'),
  flutter: words('pub publish'),
  mix: words('hex\\.publish|ecto\\.(?:drop|reset)'),
  eas: words('submit|update'),
  prisma: words('migrate (?:deploy|reset)|db push'),
  rails: /(?:^| )db:(?:drop|reset|purge|truncate_all|migrate:reset)/,
  rake: /(?:^| )db:(?:drop|reset|purge|truncate_all|migrate:reset)/,
  'manage.py': words('flush|reset_db'),
  artisan: words('migrate:(?:fresh|reset|refresh)|db:wipe'),
  typeorm: words('schema:drop'),
  alembic: words('downgrade'),
  'redis-cli': /(?:^| )flush(?:all|db)(?= |$)/i,
  dropdb: /./,
};
const ALIASES = { ntl: 'netlify', flyctl: 'fly', oc: 'kubectl', tofu: 'terraform', terragrunt: 'terraform', sls: 'serverless', podman: 'docker', mvnw: 'mvn', gradlew: 'gradle', vc: 'vercel' };
const PACKAGE_MANAGERS = new Set(['npm', 'pnpm', 'yarn', 'bun']);
const PUBLISH = words('publish|unpublish|deprecate|dist-tag (?:add|rm)');
const TASK_RUNNERS = new Set(['make', 'gmake', 'just', 'task', 'composer', 'rake', 'nx', 'turbo', 'invoke', 'deno']);
const DEPLOY_TASK = /^(?!(?:build|test|lint|check)\b)(?:.*[:_./-])?(?:deploy|publish|release|ship)(?![:_-]?notes)(?:[:_./-].*)?$/i;
const GH_READS = /^(?:view|list|get|status|diff|checks|watch|download|clone|checkout|browse|search)$/;
const GH_GROUPS = /^(?:pr|issue|release|repo|workflow|run|secret|variable|gist|cache|label|project|ruleset)$/;
const VERCEL_READS = /^(?:ls|list|inspect|logs?|whoami|dev|build|pull|link|login|logout|switch|teams?|help|telemetry)$/;
// What a runner is asked to do before the names it is given: `cargo test publish` publishes nothing.
const CARGO_LOCAL = /^(?:test|t|nextest|run|r|bench|build|b|check|c|clippy|doc|fmt|add|remove|install|search|info|tree)$/;
const ONE_TASK_RUNNERS = new Set(['nx', 'deno']);
const CHECK_TASK = /^(?:test|lint|build|check|e2e|typecheck|serve|fmt|bench)$/;
const NOT_PUBLISHING = /^(?:add|install|i|remove|why|view|info|run|search|test(?:[:_-].*)?|t|tst|jest|vitest|mocha|ava|playwright|cypress|eslint)$/;
// `aws` options that take the next word; an unknown one does not, so that a doubt asks.
const AWS_VALUE = /^--(?:include|exclude|acl|content-(?:type|encoding|disposition|language)|cache-control|expires|metadata(?:-directive)?|copy-props|storage-class|grants|sse(?:-[\w-]+)?|website-redirect|page-size|source-region|request-payer|expected-size|checksum-(?:mode|algorithm)|profile|region|endpoint-url|output|query|color|ca-bundle|cli-[\w-]+)$/;
const HARMLESS = /^(?:--dry-?run(?:=.*)?|--help|-h|--version)$/;
const SQL_CLIENTS = new Set(['psql', 'mysql', 'mariadb', 'sqlite3', 'mongosh', 'mongo']);
const SQL_LOSS = /\bdrop\s+(?:table|database|schema|column|owned)\b|\btruncate\b|\bdelete\s+from\s+[\w."`]+\s*(?:;|$)|\bdropDatabase\b/im;

const plain = (args) => args.filter((arg) => !arg.startsWith('-'));

// `pnpm --filter web deploy`, `npm --prefix web run deploy`, `yarn workspace web deploy`: which package
// of the monorepo it is does not matter here.
function withoutPackage([name, ...args]) {
  const takesValue = new Set(['--filter', '-F', '--prefix', '-C', '--dir', '--cwd', '--workspace', '--tag', '--registry', '--otp', '--access', '--userconfig', '--cache', '--loglevel', ...(path.basename(name) === 'npm' ? ['-w'] : [])]);
  let k = 0;
  while (args[k]?.startsWith('-') || args[k] === 'workspace') k += takesValue.has(args[k]) || args[k] === 'workspace' ? 2 : 1;
  // Only options before the command go: `npm --help` and `--dry-run` still count.
  return [name, ...args.slice(k), ...args.slice(0, k).filter((arg) => HARMLESS.test(arg))];
}

/** The program behind its launchers: `npx -y vercel@latest`, `pnpm exec prisma`, `python3 -m twine`. */
export function launched(argv) {
  let rest = argv;
  for (let depth = 0; depth < 4 && rest.length; depth += 1) {
    const name = path.basename(rest[0]);
    if (PACKAGE_MANAGERS.has(name)) rest = withoutPackage(rest);
    const second = rest[1] ?? '';
    const known = (word) => Object.hasOwn(REMOTE, ALIASES[word] ?? word) || ['vercel', 'vc', 'gh'].includes(word);
    let k = 0;
    if (['npx', 'bunx', 'pnpx', 'uvx'].includes(name)) k = 1;
    else if (PACKAGE_MANAGERS.has(name) && ['exec', 'dlx', 'x'].includes(second)) k = 2;
    else if (PACKAGE_MANAGERS.has(name) && known(second)) k = 1;
    else if (['poetry', 'uv', 'pipenv', 'pdm', 'hatch', 'rye'].includes(name) && second === 'run') k = 2;
    else if (name === 'bundle' && second === 'exec') k = 2;
    else if (/^python[\d.]*$/.test(name) && second === '-m') k = 2;
    else if ((/^python[\d.]*$/.test(name) && path.basename(second) === 'manage.py') || (name === 'php' && second === 'artisan')) k = 1;
    else if (['dotenv', 'doppler', 'op', 'infisical'].includes(name) && rest.includes('--')) k = rest.indexOf('--') + 1;
    if (!k) break;
    while (rest[k]?.startsWith('-')) k += /^(?:-p|--package|--from|--with|-c|--call)$/.test(rest[k]) ? 2 : 1;
    rest = rest.slice(k);
  }
  if (!rest.length) return { name: '', args: [] };
  const base = path.basename(rest[0]).replace(/(?<=.)@[\w.^~-]+$/, '');
  return { name: ALIASES[base] ?? base, args: rest.slice(1) };
}

/** Does `aws s3` remove from a bucket or write to one? For a copy the second operand says so. */
function changesBucket(args) {
  const operands = [];
  for (let k = 0; k < args.length; k += 1) {
    if (!args[k].startsWith('--')) operands.push(args[k]);
    else if (AWS_VALUE.test(args[k])) k += 1;
  }
  const [verb, , to] = operands.slice(operands.indexOf('s3') + 1);
  return operands.includes('s3') && (/^(?:rm|rb)$/.test(verb) || (/^(?:cp|mv|sync)$/.test(verb) && Boolean(to?.startsWith('s3://'))));
}

/** Is the first word one of these? After an option it may be its value: `cargo --config test publish`. */
function startsWith(args, list) {
  const at = args.findIndex((arg) => !/^[-+]/.test(arg));
  return list.test(args[at] ?? '') && !args[at - 1]?.startsWith('-');
}

/** `docker compose down -v`, `docker system prune --volumes`. */
function dropsVolumes(args) {
  const after = (word) => (args.includes(word) ? args.slice(args.indexOf(word)) : []);
  return (!startsWith(args, /^(?:run|exec|build)$/) && after('down').some((arg) => ['-v', '--volumes'].includes(arg))) || (args.includes('system') && after('prune').includes('--volumes'));
}

function remoteAction(name, args) {
  if (args.some((arg) => HARMLESS.test(arg))) return false;
  const line = args.join(' ');
  const [first = '', second = ''] = plain(args);
  if (name === 'gh') {
    // A GraphQL query reads; only a mutation changes something.
    if (first === 'api' && second === 'graphql' && args.some((arg) => /^query=\s*(?:query\b|\{)/.test(arg)) && !/\bmutation\b/.test(line)) return false;
    if (first === 'api') return /(?:^| )(?:(?:-X|--method)[ =]?(?!GET\b)\w+|-[fF]|--field|--raw-field|--input)/.test(line) && !/(?:-X|--method)[ =]?GET\b/.test(line);
    const own = plain(args.filter((arg, i) => !/^(?:-R|--repo)$/.test(args[i - 1] ?? '')));
    return GH_GROUPS.test(own[0] ?? '') && Boolean(own[1]) && !GH_READS.test(own[1]);
  }
  if (name === 'vercel') return !VERCEL_READS.test(first) && !(first === 'env' && /^(?:ls|list|pull)$/.test(second));
  if (name === 'supabase') {
    return words('db push|functions (?:deploy|delete)|projects delete|secrets (?:set|unset)').test(line) ||
      (words('db reset|migration (?:up|down|repair)').test(line) && /--(?:linked|db-url)\b/.test(line));
  }
  if (name === 'ansible-playbook') return !args.includes('--check');
  if (name === 'fastlane') return Boolean(first) && !/^(?:lanes|list|init|env)$/.test(first);
  if (name === 'rsync' || name === 'scp') {
    // `-e`, `-f` and a few more take what follows them, in the same word or in the next.
    const dry = (arg, i) => arg === '-n' || (name === 'rsync' && /^-[a-zA-Z]+$/.test(arg) && /^-[^efBMT]*n/.test(arg) && !/^-[a-zA-Z]*[efBMT]$/.test(args[i - 1] ?? ''));
    return !args.some(dry) && /^(?:[\w.-]+@)?[\w.-]+:/.test(plain(args).at(-1) ?? '');
  }
  if (name === 'cargo' && startsWith(args, CARGO_LOCAL)) return false;
  if ((name === 'aws' && changesBucket(args)) || (name === 'docker' && dropsVolumes(args))) return true;
  if (Object.hasOwn(REMOTE, name) && REMOTE[name].test(line)) return true;
  if (PACKAGE_MANAGERS.has(name)) {
    if (PUBLISH.test(` ${plain(args).slice(0, 3).join(' ')}`) && !NOT_PUBLISHING.test(first)) return true;
    return DEPLOY_TASK.test(/^run(?:-script)?$/.test(first) ? second : name === 'npm' ? '' : first);
  }
  if (ONE_TASK_RUNNERS.has(name) && startsWith(args, CHECK_TASK)) return false;
  if (TASK_RUNNERS.has(name)) return plain(args).slice(0, 3).some((word) => !word.includes('=') && DEPLOY_TASK.test(word));
  return false;
}

/** Why a git command loses work that no commit holds, or null. */
export function gitLoss({ sub, args }) {
  const has = (...flags) => args.some((arg) => flags.includes(arg));
  const cluster = (letter) => args.some((arg) => /^-[a-zA-Z]+$/.test(arg) && arg.includes(letter));
  const whole = args.some((arg) => ['.', './', ':/', '*', ':/*'].includes(arg));
  // Git accepts a shortened option: `--har` is `--hard`.
  if (sub === 'reset' && args.some((arg) => /^--h(?:a(?:rd?)?)?$/.test(arg))) return 'git reset --hard butta le modifiche non committate';
  if (sub === 'clean' && (cluster('f') || has('--force')) && !cluster('n') && !has('--dry-run')) return 'git clean cancella file che Git non conserva';
  if (sub === 'checkout' && (whole || cluster('f') || has('--force'))) return 'git checkout butta le modifiche non committate';
  if (sub === 'restore' && whole && !((has('--staged') || cluster('S')) && !has('--worktree') && !cluster('W'))) return 'git restore butta le modifiche non committate';
  if (sub === 'switch' && (cluster('f') || has('--force', '--discard-changes'))) return 'git switch butta le modifiche non committate';
  if (sub === 'branch' && (cluster('D') || ((cluster('d') || has('--delete')) && (cluster('f') || has('--force'))))) return 'git branch -D cancella un ramo non unito';
  if (sub === 'stash' && ['drop', 'clear'].includes(args[0])) return `git stash ${args[0]} cancella lavoro messo da parte`;
  if (sub === 'worktree' && args[0] === 'remove' && (cluster('f') || has('--force'))) return 'git worktree remove --force butta le modifiche non committate';
  if (['filter-branch', 'filter-repo'].includes(sub) || (sub === 'reflog' && ['expire', 'delete'].includes(args[0])) || (sub === 'update-ref' && has('-d'))) return `git ${sub} riscrive o cancella la storia`;
  return null;
}

/** The path as the disk names it: on macOS `~/projects` and `~/Projects` are one folder, and a link names another. */
export function realPath(file) {
  try {
    return realpathSync.native(file);
  } catch {
    // Not there yet, or unreadable: the nearest folder that can be read decides.
    const parent = path.dirname(file);
    return parent === file ? file : path.join(realPath(parent), path.basename(file));
  }
}

/** The same, but a link in the last place stays itself: removing a link leaves what it names. */
export function onDisk(file) {
  try {
    if (lstatSync(file).isSymbolicLink()) return path.join(realPath(path.dirname(file)), path.basename(file));
  } catch {
    // realPath handles what is missing.
  }
  return realPath(file);
}

const inside = (child, parent) => child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : parent + path.sep);

/** `{ decision, reason }` for a recursive removal, or null when it stays inside the project. */
function removal(file, chain, { root: givenRoot, cwd, home: givenHome }) {
  const [root, home] = [onDisk(givenRoot), onDisk(givenHome)];
  if (/^\$\{?\w+\}?\/\*?$/.test(file) && !/^\$\{?(?:HOME|PWD)\}?\//.test(file)) return { decision: 'ask', reason: `rm -r ${file}: se la variabile è vuota cancella la radice del disco` };
  const expand = (part) => part.replace(/^(?:~|\$HOME|\$\{HOME\})(?=\/|$)/, home).replace(/^~(?=[a-z_])/i, `${path.dirname(home)}/`).replace(/^(?:\$PWD|\$\{PWD\}|\$\(pwd\))(?=\/|$)/, '.');
  const parts = [...chain, file].map(expand);
  if (parts.some((part) => /[$`]/.test(part))) return null;
  // `dir/*` and `dir/.` empty the directory: the same loss as removing it.
  parts.push(parts.pop().replace(/(^|\/)(?:\*|\.\*|\.\[\^?!?\.\]\*)$/, '$1.'));
  // `link/`, `link/.` and `link/*` reach what the link names.
  const target = (/(?:^|\/)\.?$/.test(parts.at(-1)) ? realPath : onDisk)(path.resolve(cwd, ...parts));
  if (inside(home, target) || inside(root, target)) return { decision: 'deny', target, reason: `rm -r ${file} cancella ${target}: il progetto intero o la cartella personale` };
  if (target === path.join(root, '.git')) return { decision: 'deny', reason: 'rm -r .git cancella tutta la storia del progetto' };
  if (inside(target, root)) return null;
  const temporary = [os.tmpdir(), '/tmp', '/private/tmp', '/var/folders', '/private/var/folders', '/var/tmp'];
  if (!inside(target, home) && temporary.some((dir) => target !== dir && inside(target, dir))) return null;
  return { decision: 'ask', target, reason: `rm -r ${file} cancella ${target}, fuori dal progetto` };
}

// Tests that choose which files go; all the files (`-type f`) or a depth alone are still the whole tree.
const FIND_FILTER = /^-(?:i?name|i?path|i?wholename|i?regex|lname|ilname|empty|size|[acmB]time|[acmB]min|[acB]?newer\w*|used|xtype|executable|readable|writable|xattr\w*|acl|fstype|quit|false|user|group|uid|gid|nouser|nogroup|perm|inum|links|samefile|flags|prune)$/;
const FIND_OPTION = /^-(?:[HLPEXdsx]+|O\d)$/;

/** What `find … -delete` or `-exec rm` removes. A filtered find inside the project is ordinary cleaning. */
function findLosses(given, chain, { root, cwd, home }) {
  if (!given.includes('-delete') && !given.some((arg, i) => /^-(?:exec|execdir|ok)$/.test(arg) && path.basename(given[i + 1] ?? '') === 'rm')) return [];
  let start = 0;
  while (FIND_OPTION.test(given[start] ?? '') && given[start] !== '-delete') start += 1;
  const args = given.slice(start);
  const places = args.slice(0, args.findIndex((arg) => /^[-(!]/.test(arg)));
  const chosen = args.some((arg, i) => {
    const next = args[i + 1] ?? '';
    if (arg === '-type') return !(/^(?:!|-not)$/.test(args[i - 1] ?? '') ? /^d$/ : /^f(?:,|$)/).test(next);
    // `-exec grep -q x {} \;` lets through what it finds.
    return FIND_FILTER.test(arg) || (/^-(?:exec|execdir|ok|okdir)$/.test(arg) && path.basename(next) !== 'rm');
  });
  return (places.length ? places : ['.']).flatMap((dir) => {
    const loss = removal(dir, chain, { root, cwd, home });
    if (!loss) return [];
    if (!chosen) return [{ ...loss, reason: loss.reason.replace('rm -r', 'find') }];
    return loss.target && !inside(loss.target, onDisk(root)) ? [{ decision: 'ask', reason: `find ${dir} cancella file in ${loss.target}, fuori dal progetto` }] : [];
  });
}

/** The worst thing a command does, from its effects (bash-effects.mjs), or null. */
export function danger(effects, { root, cwd = root, home = os.homedir() }) {
  const found = [];
  for (const write of effects.writes) if (write.recursive) found.push(removal(write.file, write.cwd, { root, cwd, home }));
  for (const { args, cwd: chain } of effects.finds ?? []) found.push(...findLosses(args, chain, { root, cwd, home }));
  for (const argv of effects.runs) {
    const { name, args } = launched(argv);
    if (/^mkfs/.test(name) || (name === 'diskutil' && /^(?:erase|partition|zero)/i.test(args[0] ?? '')) || (name === 'dd' && args.some((arg) => /^of=\/dev\/(?:r?disk|sd|nvme|vd|hd)/.test(arg)))) {
      found.push({ decision: 'deny', reason: `${name} cancella un disco` });
    } else if (remoteAction(name, args)) {
      found.push({ decision: 'ask', reason: `${[name, ...args].join(' ').slice(0, 80)} pubblica, distribuisce o cancella dati` });
    }
  }
  for (const { name, text } of effects.sql ?? []) if (SQL_CLIENTS.has(name) && SQL_LOSS.test(text)) found.push({ decision: 'ask', reason: `${name}: il comando SQL cancella dati` });
  const real = found.filter(Boolean);
  return real.find((item) => item.decision === 'deny') ?? real[0] ?? null;
}
