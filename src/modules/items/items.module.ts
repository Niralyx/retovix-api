import { Module } from '@nestjs/common';
import { OrganizationAccessModule } from '../organization/access/organization-access.module';
import { ImportsModule } from '../imports/imports.module';
import { ItemImagesService } from './item-images.service';
import { ItemImport } from './item-import.service';
import { ItemLabelsService } from './item-labels.service';
import { ItemListsService } from './item-lists.service';
import { ItemsController } from './items.controller';
import { ItemsService } from './items.service';

/** What a shop sells: items with their variants, pictures, categories, brands and manufacturers. */
@Module({ imports: [OrganizationAccessModule, ImportsModule], controllers: [ItemsController], providers: [ItemsService, ItemListsService, ItemImagesService, ItemImport, ItemLabelsService], exports: [ItemsService, ItemImagesService] })
export class ItemsModule {}
