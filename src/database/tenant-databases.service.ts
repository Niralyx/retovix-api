import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { ClientSession, Connection, Model, Schema } from 'mongoose';
import { ensureIndexes } from './ensure-indexes';
import { TENANT_MODELS, TENANT_SCHEMA_VERSION, TenantMeta } from './tenant.schemas';

export interface TenantLocation {
  _id: string;
  dbName: string;
}

export const databaseName = (tenantId: string) => `t_${tenantId.replaceAll('-', '')}`;

/** The only way to a tenant's private database. */
@Injectable()
export class TenantDatabases {
  private readonly checked = new Set<string>();

  constructor(@InjectConnection() private readonly platform: Connection) {}

  /** Creates what is missing, and marks whose database it is. Safe to repeat. */
  async prepare(tenant: TenantLocation) {
    const db = this.connect(tenant);
    await ensureIndexes(db);
    await model(db, TenantMeta).updateOne(
      { _id: tenant._id }, { $setOnInsert: { schemaVersion: TENANT_SCHEMA_VERSION } }, { upsert: true },
    );
    return this.open(tenant);
  }

  /** Refuses a database that belongs to someone else. Adds what is newer than the database. */
  async open(tenant: TenantLocation) {
    const db = this.connect(tenant);
    if (!this.checked.has(tenant._id)) {
      const owners = await model(db, TenantMeta).find().limit(2).lean();
      if (owners.length !== 1 || owners[0]?._id !== tenant._id) throw new Error(`Database ${tenant.dbName} does not belong to tenant ${tenant._id}`);
      if (owners[0].schemaVersion < TENANT_SCHEMA_VERSION) {
        await ensureIndexes(db);
        await model(db, TenantMeta).updateOne({ _id: tenant._id }, { $set: { schemaVersion: TENANT_SCHEMA_VERSION } });
      }
      this.checked.add(tenant._id);
    }
    return {
      model: <T>(type: new () => T) => model(db, type),
      transaction: async (work: (session: ClientSession) => Promise<unknown>) => { await db.transaction(work); },
    };
  }

  private connect({ dbName }: TenantLocation) {
    const db = this.platform.useDb(dbName, { useCache: true });
    for (const { name, schema } of TENANT_MODELS) if (!db.models[name]) db.model(name, schema as Schema);
    return db;
  }
}
export type TenantDatabase = Awaited<ReturnType<TenantDatabases['open']>>;

const model = <T>(db: Connection, type: new () => T) => db.model(type.name) as unknown as Model<T>;
