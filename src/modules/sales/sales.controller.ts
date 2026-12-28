import { Body, Controller, Delete, Get, Headers, Param, Post, Put, Query } from '@nestjs/common';
import { ApiHeader, ApiTags } from '@nestjs/swagger';
import { Endpoint } from '../../common/http/endpoint';
import { CurrentBusiness, type CurrentBusinessInfo } from '../organization/access/business.guard';
import type { Permission } from '../organization/access/permissions';
import { CurrentUser, type CurrentUserInfo } from '../organization/auth/current-user.decorator';
import { BillingSettingsService } from './billing-settings.service';
import { CheckoutService } from './checkout.service';
import { HeldBillsService } from './held-bills.service';
import { PosItemsService } from './pos-items.service';
import { SaleCancelService } from './sale-cancel.service';
import { SaleFiltersService } from './sale-filters.service';
import { SaleReturnsService } from './sale-returns.service';
import { SaleQuotesService } from './sale-quotes.service';
import { BillingSettingsDto, CancelSaleDto, CheckoutDto, HeldBillView, HeldListView, HeldQueryDto, HeldRowView, HoldDto, PosItemPageView, PosItemsQueryDto, PosItemView, PosScanQueryDto, PosView, QuoteDto, QuoteView, ReturnDto, ReturnPageView, ReturnQuoteDto, ReturnView, SalePageView, SaleFiltersView, SalesQueryDto, SaleView, TotalsView } from './sales.dto';
import { SalesService } from './sales.service';

const bill: Permission[] = ['pos.use'];
const see: Permission[] = ['sale.view'];
const refund: Permission[] = ['sale.return'];
const cancel: Permission[] = ['sale.cancel'];
const manage: Permission[] = ['business.manage'];

@ApiTags('12. Shop: billing')
@Controller('tenant')
export class SalesController {
  constructor(
    private readonly items: PosItemsService, private readonly quotes: SaleQuotesService, private readonly checkouts: CheckoutService, private readonly sales: SalesService,
    private readonly returns: SaleReturnsService, private readonly cancels: SaleCancelService, private readonly filters: SaleFiltersService, private readonly held: HeldBillsService, private readonly settings: BillingSettingsService,
  ) {}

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

  @Get('pos/held')
  @Endpoint({ summary: 'Bills on hold', message: 'Held bills loaded.', data: HeldListView, business: bill, errors: ['VALIDATION_FAILED', 'REGISTER_NOT_OPEN'], description: 'All of the store, from any register. Newest first.' })
  listHeld(@CurrentBusiness() current: CurrentBusinessInfo, @Query() { sessionId }: HeldQueryDto) {
    return this.held.list(current, sessionId);
  }

  @Post('pos/held')
  @ApiHeader({ name: 'Idempotency-Key', required: true, example: '0b9f2a0e-6c1c-4d0e-9d58-2f1c6b7e1a11', description: 'The UUID that the checkout of this bill would use. Sent again, it replaces what is on hold.' })
  @Endpoint({
    summary: 'Put a bill on hold', status: 201, message: 'Bill is on hold.', data: HeldRowView, business: bill, errors: ['VALIDATION_FAILED', 'IDEMPOTENCY_KEY_REQUIRED', 'REGISTER_NOT_OPEN', 'SALE_ALREADY_SAVED', 'HELD_BILL_TAKEN', 'HELD_BILLS_FULL'],
    description: 'It waits for the store, also after the register is closed. No number is used and no stock is taken.',
  })
  hold(@CurrentBusiness() current: CurrentBusinessInfo, @CurrentUser() user: CurrentUserInfo, @Headers('idempotency-key') key: string | undefined, @Body() body: HoldDto) {
    return this.held.hold(current, user.id, key, body);
  }

  @Post('pos/held/:id/resume')
  @ApiHeader({ name: 'Idempotency-Key', required: true, example: '7d3c5b1a-2e4f-4b6a-8c9d-0e1f2a3b4c5d', description: 'After a lost answer send the same request again. Nobody else gets the bill.' })
  @Endpoint({ summary: 'Take a held bill back', message: 'Bill loaded.', data: HeldBillView, business: bill, errors: ['IDEMPOTENCY_KEY_REQUIRED', 'HELD_BILL_TAKEN'], description: 'It leaves the list. Calculate it again: prices may be different now.' })
  resume(@CurrentBusiness() current: CurrentBusinessInfo, @Headers('idempotency-key') key: string | undefined, @Param('id') id: string) {
    return this.held.resume(current, key, id);
  }

  @Delete('pos/held/:id')
  @Endpoint({ summary: 'Delete a held bill', message: 'Held bill deleted.', business: bill, errors: ['HELD_BILL_TAKEN'] })
  async deleteHeld(@CurrentBusiness() current: CurrentBusinessInfo, @Param('id') id: string) {
    await this.held.remove(current, id);
  }

  @Get('billing-settings')
  @Endpoint({ summary: 'Billing preferences', message: 'Billing preferences loaded.', data: BillingSettingsDto, business: manage })
  billingSettings(@CurrentBusiness() current: CurrentBusinessInfo) {
    return this.settings.get(current);
  }

  @Put('billing-settings')
  @Endpoint({ summary: 'Change the billing preferences', message: 'Billing preferences saved.', data: BillingSettingsDto, business: manage, errors: ['VALIDATION_FAILED'], description: 'For new bills. Saved ones stay as they are.' })
  saveBillingSettings(@CurrentBusiness() current: CurrentBusinessInfo, @Body() body: BillingSettingsDto) {
    return this.settings.save(current, body);
  }

  @Get('sale-filters')
  @Endpoint({ summary: 'What bills and returns can be filtered by', message: 'Filters loaded.', data: SaleFiltersView, business: see })
  saleFilters(@CurrentBusiness() current: CurrentBusinessInfo) {
    return this.filters.options(current);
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

  @Post('sales/:id/cancel')
  @Endpoint({
    summary: 'Cancel a bill', message: 'Bill cancelled.', data: SaleView, business: cancel, errors: ['VALIDATION_FAILED', 'SALE_CANCEL_TOO_LATE', 'SALE_HAS_RETURNS', 'REGISTER_CASH_SHORT'],
    description: 'Only on its day, while its register is open. Stock and cash go back, and the number stays used. Asked again, it answers with the cancelled bill.',
  })
  cancel(@CurrentBusiness() current: CurrentBusinessInfo, @CurrentUser() user: CurrentUserInfo, @Param('id') id: string, @Body() { reason }: CancelSaleDto) {
    return this.cancels.cancel(current, user.id, id, reason);
  }

  @Post('sales/:id/returns/quote')
  @Endpoint({ summary: 'Calculate a refund', message: 'Refund calculated.', data: TotalsView, business: refund, errors: ['VALIDATION_FAILED', 'SALE_CANCELLED'], description: 'At the price, discount and tax of the bill. Saves nothing.' })
  quoteReturn(@CurrentBusiness() current: CurrentBusinessInfo, @Param('id') id: string, @Body() body: ReturnQuoteDto) {
    return this.returns.quote(current, id, body);
  }

  @Post('sales/:id/returns')
  @ApiHeader({ name: 'Idempotency-Key', required: true, example: '5e0c1d2a-93f4-4a57-8b1e-6a7d0c9b2f10', description: 'One UUID for each return. After a lost answer send the same request again: the money is never paid back twice.' })
  @Endpoint({
    summary: 'Take goods back', status: 201, message: 'Return saved.', data: ReturnView, business: refund, errors: ['VALIDATION_FAILED', 'IDEMPOTENCY_KEY_REQUIRED', 'REGISTER_NOT_OPEN', 'RETURN_TOTAL_CHANGED', 'RETURN_ALREADY_SAVED', 'SALE_CANCELLED'],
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
