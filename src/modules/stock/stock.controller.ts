import { Body, Controller, Get, Headers, Param, Post, Query } from '@nestjs/common';
import { ApiHeader, ApiTags } from '@nestjs/swagger';
import { Endpoint } from '../../common/http/endpoint';
import { CurrentBusiness, type CurrentBusinessInfo } from '../organization/access/business.guard';
import type { Permission } from '../organization/access/permissions';
import { CurrentUser, type CurrentUserInfo } from '../organization/auth/current-user.decorator';
import { StockAdjustmentsService } from './stock-adjustments.service';
import { StockHistoryService } from './stock-history.service';
import { StockItemsService } from './stock-items.service';
import { StockAdjustmentDto, StockAdjustmentPageView, StockAdjustmentQueryDto, StockAdjustmentView, StockHistoryQueryDto, StockHistoryView, StockOptionsView, StockPageView, StockQueryDto } from './stock.dto';

const see: Permission[] = ['stock.view'];
/** They show what the stock has cost. */
const seeCosts: Permission[] = ['cost.view'];
const manage: Permission[] = ['stock.manage'];

@ApiTags('10. Shop: stock')
@Controller('tenant/stock')
export class StockController {
  constructor(private readonly items: StockItemsService, private readonly adjustments: StockAdjustmentsService, private readonly histories: StockHistoryService) {}

  @Get()
  @Endpoint({ summary: 'Stock of one store', message: 'Stock loaded.', data: StockPageView, business: see, errors: ['VALIDATION_FAILED'], description: 'Active items with stock tracking, each variant as a row. Sorted by name.' })
  async list(@CurrentBusiness() current: CurrentBusinessInfo, @Query() query: StockQueryDto) {
    const page = await this.items.list(current, query);
    return current.can('cost.view') ? page : { ...page, items: page.items.map((item) => ({ ...item, unitCost: null })) };
  }

  @Get('options')
  @Endpoint({ summary: 'Stores and the business day', message: 'Lists loaded.', data: StockOptionsView, business: see })
  options(@CurrentBusiness() current: CurrentBusinessInfo) {
    return this.items.options(current);
  }

  @Get('history/:itemId')
  @Endpoint({ summary: 'Stock history of an item', message: 'History loaded.', data: StockHistoryView, business: see, errors: ['VALIDATION_FAILED'], description: 'Every time its stock changed, newest first. Shows no costs.' })
  history(@CurrentBusiness() current: CurrentBusinessInfo, @Param('itemId') itemId: string, @Query() query: StockHistoryQueryDto) {
    return this.histories.view(current, itemId, query);
  }

  @Get('adjustments')
  @Endpoint({ summary: 'Stock adjustments', message: 'Adjustments loaded.', data: StockAdjustmentPageView, business: seeCosts, errors: ['VALIDATION_FAILED'], description: 'Newest first. Searches number, reference, note and items.' })
  listAdjustments(@CurrentBusiness() current: CurrentBusinessInfo, @Query() query: StockAdjustmentQueryDto) {
    return this.adjustments.list(current, query);
  }

  @Post('adjustments')
  @ApiHeader({ name: 'Idempotency-Key', required: true, example: 'c0a8012e-5f3b-4b7a-9d53-0f0f6c1b2a34', description: 'A new UUID per adjustment. Sending the same one again answers with the same adjustment.' })
  @Endpoint({
    summary: 'Adjust the stock', status: 201, message: 'Stock adjusted.', data: StockAdjustmentView, business: manage, errors: ['VALIDATION_FAILED', 'IDEMPOTENCY_KEY_REQUIRED'],
    description: 'Saves all lines or none. Stock never goes below 0. The first one also finishes step 4 of the shop setup.',
  })
  create(@CurrentBusiness() current: CurrentBusinessInfo, @CurrentUser() user: CurrentUserInfo, @Headers('idempotency-key') key: string | undefined, @Body() body: StockAdjustmentDto) {
    return this.adjustments.create(current, user.id, key, body);
  }

  @Get('adjustments/:id')
  @Endpoint({ summary: 'One stock adjustment', message: 'Adjustment loaded.', data: StockAdjustmentView, business: seeCosts })
  view(@CurrentBusiness() current: CurrentBusinessInfo, @Param('id') id: string) {
    return this.adjustments.view(current, id);
  }

  @Post('adjustments/:id/reverse')
  @Endpoint({ summary: 'Undo a stock adjustment', message: 'Adjustment undone.', data: StockAdjustmentView, business: manage, errors: ['STOCK_ALREADY_USED'], description: 'Writes the opposite movements. The adjustment stays in the list.' })
  reverse(@CurrentBusiness() current: CurrentBusinessInfo, @CurrentUser() user: CurrentUserInfo, @Param('id') id: string) {
    return this.adjustments.reverse(current, user.id, id);
  }
}
