// Starts everything for developing, in one window: database, API, shop app, owner console and public site.
//   npm run dev                  everything
//   npm run dev -- web           only this and what it needs (web, admin, public-site)
// The four projects lie next to each other in one folder. Parts that run already are left alone. Ctrl+C stops the rest.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { connect } from 'node:net';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const windows = process.platform === 'win32';
const VITE = ['node_modules/vite/bin/vite.js'];
const PARTS = [
  { name: 'database', folder: 'api', port: 27018, color: 90, run: ['scripts/dev-db.mjs'] },
  { name: 'api', folder: 'api', port: 3000, color: 35, run: ['node_modules/@nestjs/cli/bin/nest.js', 'start', '--watch'], open: 'http://localhost:3000/docs', about: 'API, with Swagger' },
  { name: 'web', folder: 'web', port: 5173, color: 36, run: VITE, open: 'http://localhost:5173', about: 'Shop app' },
  { name: 'admin', folder: 'admin', port: 5174, color: 33, run: VITE, open: 'http://localhost:5174', about: 'Owner console' },
  { name: 'public-site', folder: 'public-site', port: 3600, color: 32, run: VITE, open: 'http://localhost:3600', about: 'Public site' },
];
const paint = (color, text) => `\x1b[${color}m${text}\x1b[0m`;
const say = ({ name, color }, text) => console.log(`${paint(color, name.padEnd(12))} ${text}`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const asked = process.argv.slice(2);
const unknown = asked.filter((name) => !PARTS.some((part) => part.name === name));
if (unknown.length) {
  console.error(`Unknown: ${unknown.join(', ')}. Choose from: ${PARTS.map(({ name }) => name).join(', ')}`);
  process.exit(1);
}
// Every site needs the API, and the API needs the database.
const parts = PARTS.filter(({ name }) => !asked.length || asked.includes(name) || name === 'database' || (name === 'api' && asked.some((one) => one !== 'database')));

const answers = (port, host) => new Promise((resolve) => {
  const socket = connect({ port, host });
  const end = (result) => { socket.destroy(); resolve(result); };
  socket.setTimeout(1000, () => end(false)).once('connect', () => end(true)).once('error', () => end(false));
});
const running = async ({ port }) => (await Promise.all([answers(port, '127.0.0.1'), answers(port, '::1')])).some(Boolean);

function prepare() {
  for (const folder of new Set(parts.map((part) => part.folder))) {
    const at = (file) => path.join(root, folder, file);
    if (!existsSync(at('package.json'))) throw new Error(`${path.join(root, folder)} is missing. The projects must lie next to each other.`);
    const installed = at('node_modules/.package-lock.json');
    if (!existsSync(installed) || statSync(at('package-lock.json')).mtimeMs > statSync(installed).mtimeMs) {
      console.log(`Installing the packages of ${folder} ...`);
      const { status } = spawnSync('npm install --no-audit --no-fund', { cwd: at('.'), stdio: 'inherit', shell: true });
      if (status) throw new Error(`npm install failed in ${folder}`);
    }
  }
  if (!existsSync(path.join(root, 'api/.env'))) spawnSync(process.execPath, ['scripts/setup-env.mjs'], { cwd: path.join(root, 'api'), stdio: 'inherit' });
}

const children = new Map();
let stopping = false;

function start(part) {
  const child = spawn(process.execPath, part.run, { cwd: path.join(root, part.folder), env: { ...process.env, FORCE_COLOR: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  children.set(part, child);
  for (const stream of [child.stdout, child.stderr]) {
    // Without the code that clears the window: it would wipe what the others wrote.
    createInterface({ input: stream }).on('line', (line) => { const text = line.replace(/\x1bc|\x1b\[[0-3]?J|\x1b\[H/g, ''); if (text.trim()) say(part, text); });
  }
  child.once('exit', (code) => {
    children.delete(part);
    if (!stopping) say(part, paint(31, `stopped (${code}). The others go on. Fix the problem above and start again.`));
  });
}

async function ready(part) {
  for (let i = 0; i < 240 && !stopping; i++) {
    if (await running(part)) return true;
    if (!children.has(part)) return false;
    await sleep(500);
  }
  return false;
}

async function stop() {
  if (stopping) return;
  stopping = true;
  console.log('\nStopping ...');
  // Ctrl+C reaches the children too. They get time to end well, above all the database.
  if (!windows) for (const child of children.values()) child.kill('SIGTERM');
  for (let i = 0; i < 40 && children.size; i++) await sleep(250);
  for (const child of children.values()) {
    if (windows) spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    else child.kill('SIGKILL');
  }
  process.exit(0);
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(signal, () => void stop());

try {
  prepare();
  const own = new Set();
  const launch = async (part) => {
    if (await running(part)) return say(part, `runs already on port ${part.port}, left alone`);
    own.add(part);
    start(part);
  };
  const first = parts.filter(({ name }) => name === 'database');
  for (const part of first) {
    await launch(part);
    if (!(await ready(part))) throw new Error('The database did not start.');
  }
  await Promise.all(parts.filter((part) => !first.includes(part)).map(launch));
  const results = await Promise.all(parts.map(async (part) => [part, await ready(part)]));
  if (!stopping) {
    console.log(`\n${paint(1, 'Ready:')}`);
    for (const [part, ok] of results) if (part.open) console.log(`  ${part.about.padEnd(18)} ${ok ? paint(36, part.open) : paint(31, 'did not start, see above')}`);
    console.log(own.size ? '\nChanges in the code show up on their own. Ctrl+C stops everything.\n' : '\nEverything was running already.\n');
  }
} catch (error) {
  console.error(paint(31, error.message));
  await stop();
}
