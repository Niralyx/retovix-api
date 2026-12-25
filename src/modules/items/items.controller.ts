import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiParam, ApiTags } from '@nestjs/swagger';
import { Endpoint } from '../../common/http/endpoint';
import type { UploadedPicture } from '../../common/utils/picture';
import { CurrentBusiness, type CurrentBusinessInfo } from '../organization/access/business.guard';
import type { Permission } from '../organization/access/permissions';
import { IMAGE_MAX_BYTES, ItemImagesService } from './item-images.service';
import { ItemListsService } from './item-lists.service';
import { ITEM_LISTS, ItemDto, ItemImageView, ItemNameDto, ItemOptionsView, ItemPageView, ItemQueryDto, ItemStatusDto, ItemView, UploadedItemImageView } from './items.dto';
import { ItemsService } from './items.service';

const see: Permission[] = ['item.view'];
const manage: Permission[] = ['item.manage'];

@ApiTags('8. Shop: items')
@Controller('tenant')
export class ItemsController {
  constructor(private readonly items: ItemsService, private readonly lists: ItemListsService, private readonly images: ItemImagesService) {}

  @Get('items')
  @Endpoint({ summary: 'Items', message: 'Items loaded.', data: ItemPageView, business: see, errors: ['VALIDATION_FAILED'], description: 'Sorted by name. Cost prices are null without the permission `cost.view`.' })
  async list(@CurrentBusiness() current: CurrentBusinessInfo, @Query() query: ItemQueryDto) {
    const page = await this.items.list(current, query);
    return current.can('cost.view') ? page : { ...page, items: page.items.map((item) => ({ ...item, costPrice: null })) };
  }

  @Post('items')
  @Endpoint({
    summary: 'Add an item', status: 201, message: 'Item saved.', data: ItemView, business: manage, errors: ['VALIDATION_FAILED'],
    description: 'The first item also finishes step 3 of the shop setup. Upload its pictures first. SKUs and barcodes belong to one item only.',
  })
  create(@CurrentBusiness() current: CurrentBusinessInfo, @Body() body: ItemDto) {
    return this.items.create(current, body);
  }

  @Get('items/:id')
  @Endpoint({ summary: 'One item', message: 'Item loaded.', data: ItemView, business: see })
  async view(@CurrentBusiness() current: CurrentBusinessInfo, @Param('id') id: string) {
    const item = await this.items.view(current, id);
    return current.can('cost.view') ? item : { ...item, costPrice: null, variants: item.variants.map((variant) => ({ ...variant, costPrice: null })) };
  }

  @Put('items/:id')
  @Endpoint({ summary: 'Change an item', message: 'Item saved.', data: ItemView, business: manage, errors: ['VALIDATION_FAILED'], description: 'Send the whole item. Pictures that are left out are deleted.' })
  update(@CurrentBusiness() current: CurrentBusinessInfo, @Param('id') id: string, @Body() body: ItemDto) {
    return this.items.update(current, id, body);
  }

  @Patch('items/:id/status')
  @Endpoint({ summary: 'Make an item active or inactive', message: 'Item saved.', data: ItemView, business: manage, errors: ['VALIDATION_FAILED'] })
  setActive(@CurrentBusiness() current: CurrentBusinessInfo, @Param('id') id: string, @Body() { active }: ItemStatusDto) {
    return this.items.setActive(current, id, active);
  }

  @Delete('items/:id')
  @Endpoint({ summary: 'Delete an item', message: 'Item deleted.', business: manage, errors: ['ITEM_HAS_STOCK'], description: 'With its variants and pictures. One with a stock history can only become inactive.' })
  remove(@CurrentBusiness() current: CurrentBusinessInfo, @Param('id') id: string) {
    return this.items.remove(current, id);
  }

  @Get('item-options')
  @Endpoint({ summary: 'Categories, brands, manufacturers and units', message: 'Lists loaded.', data: ItemOptionsView, business: see })
  options(@CurrentBusiness() { db }: CurrentBusinessInfo) {
    return this.lists.options(db);
  }

  @Post('item-lists/:list')
  @ApiParam({ name: 'list', enum: ITEM_LISTS })
  @Endpoint({ summary: 'Add a category, brand or manufacturer', status: 201, message: 'Added.', data: ItemOptionsView, business: manage, errors: ['VALIDATION_FAILED'], description: 'Answers with all lists.' })
  addName(@CurrentBusiness() { db }: CurrentBusinessInfo, @Param('list') list: string, @Body() { name }: ItemNameDto) {
    return this.lists.add(db, list, name);
  }

  @Delete('item-lists/:list/:id')
  @ApiParam({ name: 'list', enum: ITEM_LISTS })
  @Endpoint({ summary: 'Delete a category, brand or manufacturer', message: 'Deleted.', data: ItemOptionsView, business: manage, errors: ['NAME_IN_USE'], description: 'Answers with all lists.' })
  removeName(@CurrentBusiness() { db }: CurrentBusinessInfo, @Param('list') list: string, @Param('id') id: string) {
    return this.lists.remove(db, list, id);
  }

  @Post('item-images')
  @UseInterceptors(FileFieldsInterceptor([{ name: 'image', maxCount: 1 }, { name: 'thumbnail', maxCount: 1 }], { limits: { fileSize: IMAGE_MAX_BYTES, files: 2 } }))
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', required: ['image'], properties: { image: { type: 'string', format: 'binary' }, thumbnail: { type: 'string', format: 'binary', description: 'For lists, at most 32 KB' } } } })
  @Endpoint({
    summary: 'Upload a picture for an item', status: 201, message: 'Picture uploaded.', data: UploadedItemImageView, business: manage, errors: ['VALIDATION_FAILED', 'TOO_LARGE'],
    description: 'PNG, JPEG or WebP, at most 5 MB. Put the ID into `images` of the item. A picture without an item is deleted after a day.',
  })
  upload(@CurrentBusiness() { db }: CurrentBusinessInfo, @UploadedFiles() files: { image?: UploadedPicture[]; thumbnail?: UploadedPicture[] } | undefined) {
    return this.images.upload(db, files?.image?.[0], files?.thumbnail?.[0]);
  }

  @Get('item-images/:id')
  @Endpoint({ summary: 'One picture', message: 'Picture loaded.', data: ItemImageView, business: see })
  image(@CurrentBusiness() { db }: CurrentBusinessInfo, @Param('id') id: string) {
    return this.images.view(db, id);
  }
}
