import { type DynamicModule, Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ENV, type Env } from '../config/env';
import { TenantDatabases } from './tenant-databases.service';

/** Settings, the platform database and access to the tenant databases, for the API and the worker. */
@Global()
@Module({})
export class DatabaseModule {
  static forRoot(env: Env): DynamicModule {
    return {
      module: DatabaseModule,
      imports: [MongooseModule.forRoot(env.dbUri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 5000 })],
      providers: [{ provide: ENV, useValue: env }, TenantDatabases],
      exports: [ENV, TenantDatabases],
    };
  }
}
