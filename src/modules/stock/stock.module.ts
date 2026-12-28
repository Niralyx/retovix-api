import { Module } from '@nestjs/common';
import { ImportsModule } from '../imports/imports.module';
import { ItemsModule } from '../items/items.module';
import { OrganizationAccessModule } from '../organization/access/organization-access.module';
import { OpeningStockImport } from './opening-stock-import.service';
import { StockAdjustmentsService } from './stock-adjustments.service';
import { StockHistoryService } from './stock-history.service';
import { StockItemsService } from './stock-items.service';
import { StockController } from './stock.controller';

/** How much of each item is in each store. Sales, purchases and returns will write through its ledger too. */
@Module({ imports: [OrganizationAccessModule, ImportsModule, ItemsModule], controllers: [StockController], providers: [StockHistoryService, StockItemsService, StockAdjustmentsService, OpeningStockImport] })
export class StockModule {}
