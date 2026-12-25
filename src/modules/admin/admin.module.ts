import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { MongooseModule } from '@nestjs/mongoose';
import { OrganizationAccessModule } from '../organization/access/organization-access.module';
import { OrganizationAccountModule } from '../organization/account/organization-account.module';
import { OrganizationBillingModule } from '../organization/billing/organization-billing.module';
import { ReportsModule } from '../reports/reports.module';
import { ADMIN_MODELS } from './admin.schemas';
import { AdminAuditController } from './audit/admin-audit.controller';
import { AdminAuditService } from './audit/admin-audit.service';
import { AdminAccountsService } from './auth/admin-accounts.service';
import { AdminAuthController } from './auth/admin-auth.controller';
import { AdminLoginService } from './auth/admin-login.service';
import { AdminSessionService } from './auth/admin-session.service';
import { AdminShopsController } from './shops/admin-shops.controller';
import { AdminShopsService } from './shops/admin-shops.service';

/** The owner console: our own team, with its own accounts, sessions and signing key. */
@Module({
  imports: [OrganizationAccessModule, OrganizationAccountModule, OrganizationBillingModule, ReportsModule, JwtModule.register({}), MongooseModule.forFeature(ADMIN_MODELS)],
  controllers: [AdminAuthController, AdminShopsController, AdminAuditController],
  providers: [AdminSessionService, AdminLoginService, AdminAccountsService, AdminAuditService, AdminShopsService],
  // For AdminGuard in app.module.ts and the command admin-accounts.ts.
  exports: [AdminSessionService, AdminAccountsService],
})
export class AdminModule {}
