import { type DynamicModule, Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { ErrorFilter } from './common/http/error.filter';
import { ResponseInterceptor } from './common/http/response.interceptor';
import type { Env } from './config/env';
import { DatabaseModule } from './database/database.module';
import { AlertsModule } from './modules/alerts/alerts.module';
import { AdminModule } from './modules/admin/admin.module';
import { AdminGuard } from './modules/admin/auth/admin.guard';
import { CustomersModule } from './modules/customers/customers.module';
import { DataExportModule } from './modules/data-export/data-export.module';
import { HealthModule } from './modules/health/health.module';
import { ItemsModule } from './modules/items/items.module';
import { RegistersModule } from './modules/registers/registers.module';
import { AccountsModule } from './modules/accounts/accounts.module';
import { MoneyTransfersModule } from './modules/money-transfers/money-transfers.module';
import { MoneyRecordsModule } from './modules/money-records/money-records.module';
import { StoresModule } from './modules/stores/stores.module';
import { ReleasesModule } from './modules/releases/releases.module';
import { ReportsModule } from './modules/reports/reports.module';
import { SalesModule } from './modules/sales/sales.module';
import { StaffModule } from './modules/staff/staff.module';
import { StockModule } from './modules/stock/stock.module';
import { JobsModule } from './modules/jobs/jobs.module';
import { MailModule } from './modules/mail/mail.module';
import { BusinessGuard } from './modules/organization/access/business.guard';
import { OrganizationAuthGuard } from './modules/organization/auth/organization-auth.guard';
import { OrganizationBillingModule } from './modules/organization/billing/organization-billing.module';
import { PlanGuard } from './modules/organization/billing/plan.guard';
import { OrganizationModule } from './modules/organization/organization.module';

@Module({})
export class AppModule {
  static forRoot(env: Env): DynamicModule {
    return {
      module: AppModule,
      imports: [
        DatabaseModule.forRoot(env), JobsModule, MailModule, AlertsModule,
        // Counted per API process. Move to a shared store before running more than one.
        ThrottlerModule.forRoot([{ ttl: 60_000, limit: env.rateLimit }]),
        OrganizationModule, OrganizationBillingModule, ItemsModule, StockModule, RegistersModule, StoresModule, SalesModule, CustomersModule, ReportsModule, AccountsModule, MoneyRecordsModule, MoneyTransfersModule, DataExportModule, StaffModule, ReleasesModule, AdminModule, HealthModule,
      ],
      providers: [
        // In this order: first the limit, then sign-in, then the open business and its plan.
        { provide: APP_GUARD, useClass: ThrottlerGuard },
        { provide: APP_GUARD, useClass: OrganizationAuthGuard },
        { provide: APP_GUARD, useClass: AdminGuard },
        { provide: APP_GUARD, useClass: BusinessGuard },
        { provide: APP_GUARD, useClass: PlanGuard },
        { provide: APP_INTERCEPTOR, useClass: ResponseInterceptor },
        { provide: APP_FILTER, useClass: ErrorFilter },
      ],
    };
  }
}
