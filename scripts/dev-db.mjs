// Local MongoDB replica set on port 27018 without Docker. Data stays in .dev-db.
// Uses an installed mongod when found, otherwise downloads one.
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';

export function systemMongod() {
  try {
    const found = execFileSync(process.platform === 'win32' ? 'where' : 'which', ['mongod'], { encoding: 'utf8' });
    return found.split(/\r?\n/)[0].trim();
  } catch {
    return undefined;
  }
}

const systemBinary = systemMongod();
mkdirSync('.dev-db', { recursive: true });
const db = await MongoMemoryReplSet.create({
  replSet: { name: 'rs0', count: 1, storageEngine: 'wiredTiger' },
  instanceOpts: [{ port: 27018, dbPath: '.dev-db', storageEngine: 'wiredTiger', launchTimeout: 60_000 }],
  binary: { version: '8.0.12', ...(systemBinary ? { systemBinary } : {}) },
});
console.log(`MongoDB ready: ${db.getUri()}`);
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => void db.stop({ doCleanup: false }).then(() => process.exit(0)));
}
