import { type DynamicModule, Module } from '@nestjs/common';
import type { Env } from './config/env';
import { DatabaseModule } from './database/database.module';
import { AlertsModule } from './modules/alerts/alerts.module';
import { AdminModule } from './modules/admin/admin.module';
import { ItemsModule } from './modules/items/items.module';
import { JobsModule } from './modules/jobs/jobs.module';
import { MailModule } from './modules/mail/mail.module';
import { OrganizationModule } from './modules/organization/organization.module';
import { StockModule } from './modules/stock/stock.module';

/** Everything that has background jobs or collections, without the HTTP server. */
@Module({})
export class WorkerModule {
  static forRoot(env: Env): DynamicModule {
    return { module: WorkerModule, imports: [DatabaseModule.forRoot(env), JobsModule, MailModule, AlertsModule, OrganizationModule, ItemsModule, StockModule, AdminModule] };
  }
}
