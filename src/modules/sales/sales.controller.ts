import { Body, Controller, Get, Headers, Param, Post, Query } from '@nestjs/common';
import { ApiHeader, ApiTags } from '@nestjs/swagger';
import { Endpoint } from '../../common/http/endpoint';
import { CurrentBusiness, type CurrentBusinessInfo } from '../organization/access/business.guard';
import type { Permission } from '../organization/access/permissions';
import { CurrentUser, type CurrentUserInfo } from '../organization/auth/current-user.decorator';
import { CheckoutService } from './checkout.service';
import { PosItemsService } from './pos-items.service';
import { SaleReturnsService } from './sale-returns.service';
import { SaleQuotesService } from './sale-quotes.service';
import { CheckoutDto, PosItemPageView, PosItemsQueryDto, PosItemView, PosScanQueryDto, PosView, QuoteDto, QuoteView, ReturnDto, ReturnPageView, ReturnQuoteDto, ReturnView, SalePageView, SalesQueryDto, SaleView, TotalsView } from './sales.dto';
import { SalesService } from './sales.service';

const bill: Permission[] = ['pos.use'];
const see: Permission[] = ['sale.view'];
const refund: Permission[] = ['sale.return'];

@ApiTags('12. Shop: billing')
@Controller('tenant')
export class SalesController {
  constructor(private readonly items: PosItemsService, private readonly quotes: SaleQuotesService, private readonly checkouts: CheckoutService, private readonly sales: SalesService, private readonly returns: SaleReturnsService) {}

  @Get('pos/sessions/:id')
  @Endpoint({ summary: 'Start the billing screen', message: 'Register loaded.', data: PosView, business: bill, errors: ['REGISTER_NOT_OPEN'], description: 'The open register, and the categories that have items for sale.' })
  start(@CurrentBusiness() current: CurrentBusinessInfo, @Param('id') id: string) {
    return this.items.start(current, id);
  }

  @Get('pos/items')
  @Endpoint({ summary: 'Items for sale', message: 'Items loaded.', data: PosItemPageView, business: bill, errors: ['VALIDATION_FAILED', 'REGISTER_NOT_OPEN'], description: 'Each variant on its own, with its price and the stock of this store.' })
  list(@CurrentBusiness() current: CurrentBusinessInfo, @Query() query: PosItemsQueryDto) {
    return this.items.list(current, query);
  }

  @Get('pos/scan')
  @Endpoint({ summary: 'Find an item by its barcode or SKU', message: 'Item found.', data: PosItemView, business: bill, errors: ['VALIDATION_FAILED', 'ITEM_CODE_UNKNOWN', 'REGISTER_NOT_OPEN'] })
  scan(@CurrentBusiness() current: CurrentBusinessInfo, @Query() query: PosScanQueryDto) {
    return this.items.scan(current, query);
  }

  @Post('pos/quote')
  @Endpoint({ summary: 'Calculate a bill', message: 'Bill calculated.', data: QuoteView, business: bill, errors: ['VALIDATION_FAILED', 'REGISTER_NOT_OPEN'], description: 'Prices, discounts, taxes and total. Saves nothing.' })
  quote(@CurrentBusiness() current: CurrentBusinessInfo, @Body() body: QuoteDto) {
    return this.quotes.quote(current, body);
  }

  @Post('pos/checkout')
  @ApiHeader({ name: 'Idempotency-Key', required: true, example: '0b9f2a0e-6c1c-4d0e-9d58-2f1c6b7e1a11', description: 'One UUID for each bill. After a lost answer send the same request again: the customer is never billed twice.' })
  @Endpoint({
    summary: 'Complete a sale', status: 201, message: 'Bill saved.', data: SaleView, business: bill, errors: ['VALIDATION_FAILED', 'IDEMPOTENCY_KEY_REQUIRED', 'REGISTER_NOT_OPEN', 'SALE_TOTAL_CHANGED', 'SALE_ALREADY_SAVED'],
    description: 'Saves bill, payments, stock and the cash of the register together. Card and UPI are what the cashier says: the bank is not asked.',
  })
  checkout(@CurrentBusiness() current: CurrentBusinessInfo, @CurrentUser() user: CurrentUserInfo, @Headers('idempotency-key') key: string | undefined, @Body() body: CheckoutDto) {
    return this.checkouts.checkout(current, user.id, key, body);
  }

  @Get('sales')
  @Endpoint({ summary: 'Bills', message: 'Bills loaded.', data: SalePageView, business: see, errors: ['VALIDATION_FAILED'], description: 'Newest first.' })
  listSales(@CurrentBusiness() current: CurrentBusinessInfo, @Query() query: SalesQueryDto) {
    return this.sales.list(current, query);
  }

  @Get('sales/:id')
  @Endpoint({ summary: 'One bill', message: 'Bill loaded.', data: SaleView, business: see, description: 'Everything that the receipt needs, as it was on that day.' })
  view(@CurrentBusiness() current: CurrentBusinessInfo, @Param('id') id: string) {
    return this.sales.view(current, id);
  }

  @Post('sales/:id/returns/quote')
  @Endpoint({ summary: 'Calculate a refund', message: 'Refund calculated.', data: TotalsView, business: refund, errors: ['VALIDATION_FAILED'], description: 'At the price, discount and tax of the bill. Saves nothing.' })
  quoteReturn(@CurrentBusiness() current: CurrentBusinessInfo, @Param('id') id: string, @Body() body: ReturnQuoteDto) {
    return this.returns.quote(current, id, body);
  }

  @Post('sales/:id/returns')
  @ApiHeader({ name: 'Idempotency-Key', required: true, example: '5e0c1d2a-93f4-4a57-8b1e-6a7d0c9b2f10', description: 'One UUID for each return. After a lost answer send the same request again: the money is never paid back twice.' })
  @Endpoint({
    summary: 'Take goods back', status: 201, message: 'Return saved.', data: ReturnView, business: refund, errors: ['VALIDATION_FAILED', 'IDEMPOTENCY_KEY_REQUIRED', 'REGISTER_NOT_OPEN', 'RETURN_TOTAL_CHANGED', 'RETURN_ALREADY_SAVED'],
    description: 'Saves credit note, refund, stock and the cash of the register together. Never more than was sold minus earlier returns.',
  })
  createReturn(@CurrentBusiness() current: CurrentBusinessInfo, @CurrentUser() user: CurrentUserInfo, @Headers('idempotency-key') key: string | undefined, @Param('id') id: string, @Body() body: ReturnDto) {
    return this.returns.create(current, user.id, key, id, body);
  }

  @Get('returns')
  @Endpoint({ summary: 'Returns', message: 'Returns loaded.', data: ReturnPageView, business: see, errors: ['VALIDATION_FAILED'], description: 'Newest first. The search finds the number of the return or of its bill.' })
  listReturns(@CurrentBusiness() current: CurrentBusinessInfo, @Query() query: SalesQueryDto) {
    return this.returns.list(current, query);
  }

  @Get('returns/:id')
  @Endpoint({ summary: 'One return', message: 'Return loaded.', data: ReturnView, business: see, description: 'Everything that the credit note needs.' })
  viewReturn(@CurrentBusiness() current: CurrentBusinessInfo, @Param('id') id: string) {
    return this.returns.view(current, id);
  }
}
