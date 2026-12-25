import { Module } from '@nestjs/common';
import { ItemsModule } from '../items/items.module';
import { OrganizationAccessModule } from '../organization/access/organization-access.module';
import { CheckoutService } from './checkout.service';
import { PosItemsService } from './pos-items.service';
import { SaleQuotesService } from './sale-quotes.service';
import { SalesController } from './sales.controller';
import { SalesService } from './sales.service';

/** The billing screen and the bills it makes. */
@Module({ imports: [OrganizationAccessModule, ItemsModule], controllers: [SalesController], providers: [PosItemsService, SaleQuotesService, CheckoutService, SalesService] })
export class SalesModule {}
