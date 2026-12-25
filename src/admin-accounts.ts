import { NestFactory } from '@nestjs/core';
import { getConnectionToken } from '@nestjs/mongoose';
import { isEmail } from 'class-validator';
import type { Connection } from 'mongoose';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { AppError } from './common/errors/app-error';
import { readEnv } from './config/load-env-file';
import { ensureIndexes } from './database/ensure-indexes';
import { AdminAccountsService } from './modules/admin/auth/admin-accounts.service';
import { WorkerModule } from './worker.module';

const HELP = `Accounts of the owner console:
  npm run admin -- save you@example.com "Your Name"   new account, or a new password and authenticator app
  npm run admin -- remove you@example.com
  npm run admin -- list`;

/** Never as an argument: that would stay in the history of the terminal. */
function askPassword() {
  const { stdin, stdout } = process;
  const silent = new Writable({ write: (_chunk, _encoding, done) => { done(); } });
  const lines = createInterface({ input: stdin, output: silent, terminal: Boolean(stdin.isTTY) });
  const ask = (question: string) => new Promise<string>((resolve) => {
    stdout.write(question);
    lines.once('line', (line) => { stdout.write('\n'); resolve(line); });
  });
  return (async () => {
    const password = await ask('Password: ');
    if (stdin.isTTY && (await ask('Password again: ')) !== password) throw new Error('The two passwords are not the same.');
    return password;
  })().finally(() => { lines.close(); });
}

async function run([command, given = '', name = '']: string[]) {
  const email = given.trim().toLowerCase();
  const known = command === 'list' || (command === 'remove' && isEmail(email)) || (command === 'save' && isEmail(email) && name.trim());
  if (!known) throw new Error(HELP);
  const password = command === 'save' ? await askPassword() : '';
  const app = await NestFactory.createApplicationContext(WorkerModule.forRoot(readEnv()), { logger: ['error'] });
  try {
    const accounts = app.get(AdminAccountsService, { strict: false });
    if (command === 'save') {
      await ensureIndexes(app.get<Connection>(getConnectionToken()));
      await accounts.save(email, name.trim(), password);
      console.log(`${email} is saved. Sign in to the owner console and add the authenticator app.`);
    } else if (command === 'remove') console.log((await accounts.remove(email)) ? `${email} is removed.` : `There is no account ${email}.`);
    else for (const one of await accounts.list()) console.log(`${one.email}  ${one.name}`);
  } finally {
    await app.close();
  }
}

run(process.argv.slice(2)).catch((error: unknown) => {
  console.error(error instanceof AppError ? (error.errors[0]?.message ?? error.message) : error instanceof Error ? error.message : error);
  process.exit(1);
});
