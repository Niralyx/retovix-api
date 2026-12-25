import { Module } from '@nestjs/common';
import { OrganizationAccessModule } from '../organization/access/organization-access.module';
import { ItemImagesService } from './item-images.service';
import { ItemListsService } from './item-lists.service';
import { ItemsController } from './items.controller';
import { ItemsService } from './items.service';

/** What a shop sells: items with their variants, pictures, categories, brands and manufacturers. */
@Module({ imports: [OrganizationAccessModule], controllers: [ItemsController], providers: [ItemsService, ItemListsService, ItemImagesService] })
export class ItemsModule {}
