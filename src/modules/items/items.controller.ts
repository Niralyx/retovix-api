import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiParam, ApiTags } from '@nestjs/swagger';
import { Endpoint } from '../../common/http/endpoint';
import type { UploadedPicture } from '../../common/utils/picture';
import { CurrentBusiness, type CurrentBusinessInfo } from '../organization/access/business.guard';
import type { Permission } from '../organization/access/permissions';
import { IMAGE_MAX_BYTES, ItemImagesService } from './item-images.service';
import { ItemLabelQueryDto, ItemLabelView, MakeBarcodesDto } from './item-labels.dto';
import { ItemLabelsService } from './item-labels.service';
import { ItemListsService } from './item-lists.service';
import { ITEM_LISTS, ItemDto, ItemImageView, ItemNameDto, ItemOptionsView, ItemPageView, ItemQueryDto, ItemSetupView, ItemStatusDto, ItemView, UnitDto, UploadedItemImageView } from './items.dto';
import { ItemsService } from './items.service';

const see: Permission[] = ['item.view'];
const manage: Permission[] = ['item.manage'];

@ApiTags('8. Shop: items')
@Controller('tenant')
export class ItemsController {
  constructor(private readonly items: ItemsService, private readonly lists: ItemListsService, private readonly images: ItemImagesService, private readonly labels: ItemLabelsService) {}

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

  @Get('item-labels')
  @Endpoint({ summary: 'Items for printing labels', message: 'Items loaded.', data: [ItemLabelView], business: manage, errors: ['VALIDATION_FAILED'], description: 'Active items by name, each variant on its own. At most 20 items.' })
  labelList(@CurrentBusiness() current: CurrentBusinessInfo, @Query() query: ItemLabelQueryDto) {
    return this.labels.list(current, query);
  }

  @Post('item-labels/barcodes')
  @Endpoint({ summary: 'Make barcodes', message: 'Barcodes saved.', data: [ItemLabelView], business: manage, errors: ['VALIDATION_FAILED'], description: 'Saves an EAN that starts with 200 with every variant that has no barcode. Such numbers are only for use inside one shop.' })
  makeBarcodes(@CurrentBusiness() current: CurrentBusinessInfo, @Body() { variantIds }: MakeBarcodesDto) {
    return this.labels.makeBarcodes(current, variantIds);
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

  @Get('item-setup')
  @Endpoint({ summary: 'The same lists, with how many items use each name', message: 'Lists loaded.', data: ItemSetupView, business: manage })
  setup(@CurrentBusiness() { db }: CurrentBusinessInfo) {
    return this.lists.setup(db);
  }

  @Put('item-lists/:list/:id')
  @ApiParam({ name: 'list', enum: ITEM_LISTS })
  @Endpoint({ summary: 'Rename a category, brand or manufacturer', message: 'Saved.', data: ItemSetupView, business: manage, errors: ['VALIDATION_FAILED'], description: 'All its items show the new name.' })
  renameName(@CurrentBusiness() { db }: CurrentBusinessInfo, @Param('list') list: string, @Param('id') id: string, @Body() { name }: ItemNameDto) {
    return this.lists.rename(db, list, id, name);
  }

  @Post('units')
  @Endpoint({ summary: 'Add a unit', status: 201, message: 'Added.', data: ItemSetupView, business: manage, errors: ['VALIDATION_FAILED'] })
  addUnit(@CurrentBusiness() { db }: CurrentBusinessInfo, @Body() body: UnitDto) {
    return this.lists.addUnit(db, body);
  }

  @Put('units/:id')
  @Endpoint({
    summary: 'Change a unit', message: 'Saved.', data: ItemSetupView, business: manage, errors: ['VALIDATION_FAILED'],
    description: 'Bills that exist keep the old name. It cannot change to whole numbers while stock or bills have parts of it.',
  })
  changeUnit(@CurrentBusiness() { db }: CurrentBusinessInfo, @Param('id') id: string, @Body() body: UnitDto) {
    return this.lists.changeUnit(db, id, body);
  }

  @Delete('units/:id')
  @Endpoint({ summary: 'Delete a unit', message: 'Deleted.', data: ItemSetupView, business: manage, errors: ['NAME_IN_USE'] })
  removeUnit(@CurrentBusiness() { db }: CurrentBusinessInfo, @Param('id') id: string) {
    return this.lists.removeUnit(db, id);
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
