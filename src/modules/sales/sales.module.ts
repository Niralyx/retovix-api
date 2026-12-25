import { Module } from '@nestjs/common';
import { ItemsModule } from '../items/items.module';
import { OrganizationAccessModule } from '../organization/access/organization-access.module';
import { CheckoutService } from './checkout.service';
import { PosItemsService } from './pos-items.service';
import { SaleReturnsService } from './sale-returns.service';
import { SaleQuotesService } from './sale-quotes.service';
import { SalesController } from './sales.controller';
import { SalesService } from './sales.service';

/** The billing screen the bills it makes, and what comes back of them. */
@Module({ imports: [OrganizationAccessModule, ItemsModule], controllers: [SalesController], providers: [PosItemsService, SaleQuotesService, CheckoutService, SalesService, SaleReturnsService] })
export class SalesModule {}
