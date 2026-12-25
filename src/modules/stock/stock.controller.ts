import { Body, Controller, Get, Headers, Param, Post, Query } from '@nestjs/common';
import { ApiHeader, ApiTags } from '@nestjs/swagger';
import { Endpoint } from '../../common/http/endpoint';
import { CurrentBusiness, type CurrentBusinessInfo } from '../organization/access/business.guard';
import { CurrentUser, type CurrentUserInfo } from '../organization/auth/current-user.decorator';
import { StockAdjustmentsService } from './stock-adjustments.service';
import { StockItemsService } from './stock-items.service';
import { StockAdjustmentDto, StockAdjustmentPageView, StockAdjustmentQueryDto, StockAdjustmentView, StockOptionsView, StockPageView, StockQueryDto } from './stock.dto';

const business = ['owner'];

@ApiTags('10. Shop: stock')
@Controller('tenant/stock')
export class StockController {
  constructor(private readonly items: StockItemsService, private readonly adjustments: StockAdjustmentsService) {}

  @Get()
  @Endpoint({ summary: 'Stock of one store', message: 'Stock loaded.', data: StockPageView, business, errors: ['VALIDATION_FAILED'], description: 'Active items with stock tracking, each variant as a row. Sorted by name.' })
  list(@CurrentBusiness() current: CurrentBusinessInfo, @Query() query: StockQueryDto) {
    return this.items.list(current, query);
  }

  @Get('options')
  @Endpoint({ summary: 'Stores and the business day', message: 'Lists loaded.', data: StockOptionsView, business })
  options(@CurrentBusiness() current: CurrentBusinessInfo) {
    return this.items.options(current);
  }

  @Get('adjustments')
  @Endpoint({ summary: 'Stock adjustments', message: 'Adjustments loaded.', data: StockAdjustmentPageView, business, errors: ['VALIDATION_FAILED'], description: 'Newest first. Searches number, reference, note and items.' })
  listAdjustments(@CurrentBusiness() current: CurrentBusinessInfo, @Query() query: StockAdjustmentQueryDto) {
    return this.adjustments.list(current, query);
  }

  @Post('adjustments')
  @ApiHeader({ name: 'Idempotency-Key', required: true, example: 'c0a8012e-5f3b-4b7a-9d53-0f0f6c1b2a34', description: 'A new UUID per adjustment. Sending the same one again answers with the same adjustment.' })
  @Endpoint({
    summary: 'Adjust the stock', status: 201, message: 'Stock adjusted.', data: StockAdjustmentView, business, errors: ['VALIDATION_FAILED', 'IDEMPOTENCY_KEY_REQUIRED'],
    description: 'Saves all lines or none. Stock never goes below 0. The first one also finishes step 4 of the shop setup.',
  })
  create(@CurrentBusiness() current: CurrentBusinessInfo, @CurrentUser() user: CurrentUserInfo, @Headers('idempotency-key') key: string | undefined, @Body() body: StockAdjustmentDto) {
    return this.adjustments.create(current, user.id, key, body);
  }

  @Get('adjustments/:id')
  @Endpoint({ summary: 'One stock adjustment', message: 'Adjustment loaded.', data: StockAdjustmentView, business })
  view(@CurrentBusiness() current: CurrentBusinessInfo, @Param('id') id: string) {
    return this.adjustments.view(current, id);
  }

  @Post('adjustments/:id/reverse')
  @Endpoint({ summary: 'Undo a stock adjustment', message: 'Adjustment undone.', data: StockAdjustmentView, business, errors: ['STOCK_ALREADY_USED'], description: 'Writes the opposite movements. The adjustment stays in the list.' })
  reverse(@CurrentBusiness() current: CurrentBusinessInfo, @CurrentUser() user: CurrentUserInfo, @Param('id') id: string) {
    return this.adjustments.reverse(current, user.id, id);
  }
}
