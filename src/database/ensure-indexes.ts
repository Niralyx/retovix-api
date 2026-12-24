import type { Connection } from 'mongoose';

/** Creates missing collections and indexes. Never drops anything. */
export async function ensureIndexes(connection: Connection) {
  for (const model of Object.values(connection.models)) {
    await model.createCollection();
    await model.createIndexes();
  }
}
