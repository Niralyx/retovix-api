const { execFileSync } = require('node:child_process');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

module.exports = async () => {
  let systemBinary;
  try {
    systemBinary = execFileSync(process.platform === 'win32' ? 'where' : 'which', ['mongod'], { encoding: 'utf8' }).split(/\r?\n/)[0].trim();
  } catch {
    // Not installed: the package downloads one.
  }
  globalThis.__REPLSET__ = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    instanceOpts: [{ launchTimeout: 60_000 }],
    binary: { version: '8.0.12', ...(systemBinary ? { systemBinary } : {}) },
  });
  process.env.TEST_DB_URI = globalThis.__REPLSET__.getUri();
};
