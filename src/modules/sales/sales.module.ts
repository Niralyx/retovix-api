import { Module } from '@nestjs/common';
import { ItemsModule } from '../items/items.module';
import { OrganizationAccessModule } from '../organization/access/organization-access.module';
import { BillingSettingsService } from './billing-settings.service';
import { CheckoutService } from './checkout.service';
import { HeldBillsService } from './held-bills.service';
import { PosItemsService } from './pos-items.service';
import { SaleCancelService } from './sale-cancel.service';
import { SaleFiltersService } from './sale-filters.service';
import { SaleReturnsService } from './sale-returns.service';
import { SaleQuotesService } from './sale-quotes.service';
import { SalesController } from './sales.controller';
import { SalesService } from './sales.service';

/** The billing screen, the bills it makes, and what comes back of them. */
@Module({ imports: [OrganizationAccessModule, ItemsModule], controllers: [SalesController], providers: [PosItemsService, SaleQuotesService, CheckoutService, SalesService, SaleReturnsService, SaleCancelService, SaleFiltersService, HeldBillsService, BillingSettingsService] })
export class SalesModule {}
