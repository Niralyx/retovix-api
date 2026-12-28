import { Body, Controller, Get, Param, Patch, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Endpoint } from '../../common/http/endpoint';
import { CurrentBusiness, type CurrentBusinessInfo } from '../organization/access/business.guard';
import type { Permission } from '../organization/access/permissions';
import { NewStoreDto, StoreDto, StoreStatusDto, StoresView } from './stores.dto';
import { StoresService } from './stores.service';

/** Only the owner has it: a store changes what the plan costs. */
const business: Permission[] = ['business.manage'];

@ApiTags('22. Shop: stores')
@Controller('tenant/stores')
export class StoresController {
  constructor(private readonly stores: StoresService) {}

  @Get()
  @Endpoint({ summary: 'Stores, and what they cost', message: 'Stores loaded.', data: StoresView, business, description: 'With the price of the plan for one store more and one less.' })
  list(@CurrentBusiness() current: CurrentBusinessInfo) {
    return this.stores.list(current);
  }

  @Post()
  @Endpoint({
    summary: 'Add a store', status: 201, message: 'Store added.', data: StoresView, business, errors: ['VALIDATION_FAILED', 'PAYMENT_REQUIRED', 'PLAN_PRICE_CHANGED', 'PLAN_STORES_FULL'],
    description: 'It works at once. `priceMinor` is the new price that the owner has accepted. Items are shared by all stores; the stock of the new one starts empty.',
  })
  create(@CurrentBusiness() current: CurrentBusinessInfo, @Body() body: NewStoreDto) {
    return this.stores.create(current, body);
  }

  @Put(':id')
  @Endpoint({
    summary: 'Change a store', message: 'Store saved.', data: StoresView, business, errors: ['VALIDATION_FAILED'],
    description: 'Bills that exist stay as they are. While there is one store only, its phone, address and GSTIN are the ones of the business profile and are not changed here.',
  })
  update(@CurrentBusiness() current: CurrentBusinessInfo, @Param('id') id: string, @Body() body: StoreDto) {
    return this.stores.update(current, id, body);
  }

  @Patch(':id/status')
  @Endpoint({
    summary: 'Close a store or open it again', message: 'Store saved.', data: StoresView, business, errors: ['VALIDATION_FAILED', 'LAST_STORE', 'STORE_REGISTER_OPEN', 'STORE_HAS_HELD_BILLS', 'PAYMENT_REQUIRED', 'PLAN_PRICE_CHANGED', 'PLAN_STORES_FULL'],
    description: 'A closed store costs nothing and sells nothing. Its bills, stock and reports stay.',
  })
  setActive(@CurrentBusiness() current: CurrentBusinessInfo, @Param('id') id: string, @Body() body: StoreStatusDto) {
    return this.stores.setActive(current, id, body);
  }
}
