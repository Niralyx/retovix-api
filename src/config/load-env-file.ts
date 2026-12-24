import { existsSync } from 'node:fs';
import { loadEnv } from './env';

/** Local settings come from .env; on a server they are real environment variables. */
export function readEnv() {
  if (existsSync('.env')) process.loadEnvFile('.env');
  return loadEnv();
}
