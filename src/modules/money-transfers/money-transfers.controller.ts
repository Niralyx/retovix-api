import { Body, Controller, Get, Headers, Param, Post, Query } from '@nestjs/common';
import { ApiHeader, ApiTags } from '@nestjs/swagger';
import { Endpoint } from '../../common/http/endpoint';
import { ReverseRecordDto } from '../money-records/money-records.dto';
import { CurrentBusiness, type CurrentBusinessInfo } from '../organization/access/business.guard';
import type { Permission } from '../organization/access/permissions';
import { CurrentUser, type CurrentUserInfo } from '../organization/auth/current-user.decorator';
import { MoneyTransferDto, MoneyTransferFileView, MoneyTransferFilterDto, MoneyTransferOptionsView, MoneyTransferPageView, MoneyTransferQueryDto, MoneyTransferView } from './money-transfers.dto';
import { MoneyTransfersService } from './money-transfers.service';

const manage: Permission[] = ['account.manage'];

@ApiTags('27. Shop: money transfers')
@Controller('tenant/transfers')
export class MoneyTransfersController {
  constructor(private readonly transfers: MoneyTransfersService) {}

  @Get('options')
  @Endpoint({ summary: 'Registers that are open now', message: 'Options loaded.', data: MoneyTransferOptionsView, business: manage, errors: ['ACCOUNTS_ALL_STORES'], description: 'The accounts come from GET /tenant/accounts.' })
  options(@CurrentBusiness() current: CurrentBusinessInfo) {
    return this.transfers.options(current);
  }

  @Get('file')
  @Endpoint({ summary: 'Transfers for a file', message: 'Transfers loaded.', data: MoneyTransferFileView, business: manage, errors: ['VALIDATION_FAILED', 'ACCOUNTS_ALL_STORES'], description: 'All that the filters find, newest first, at most 5,000.' })
  file(@CurrentBusiness() current: CurrentBusinessInfo, @Query() query: MoneyTransferFilterDto) {
    return this.transfers.file(current, query);
  }

  @Get()
  @Endpoint({ summary: 'Transfers, newest first', message: 'Transfers loaded.', data: MoneyTransferPageView, business: manage, errors: ['VALIDATION_FAILED', 'ACCOUNTS_ALL_STORES'] })
  list(@CurrentBusiness() current: CurrentBusinessInfo, @Query() query: MoneyTransferQueryDto) {
    return this.transfers.list(current, query);
  }

  @Get(':id')
  @Endpoint({ summary: 'One transfer', message: 'Transfer loaded.', data: MoneyTransferView, business: manage, errors: ['ACCOUNTS_ALL_STORES'] })
  view(@CurrentBusiness() current: CurrentBusinessInfo, @Param('id') id: string) {
    return this.transfers.view(current, id);
  }

  @Post()
  @ApiHeader({ name: 'Idempotency-Key', required: true, example: 'c0a8012e-5f3b-4b7a-9d53-0f0f6c1b2a34', description: 'A new UUID each time. Sending the same one again does not save it twice.' })
  @Endpoint({
    summary: 'Move money', status: 201, message: 'Transfer saved.', data: MoneyTransferView, business: manage, errors: ['VALIDATION_FAILED', 'IDEMPOTENCY_KEY_REQUIRED', 'ACCOUNTS_NOT_STARTED', 'ACCOUNTS_ALL_STORES', 'REGISTER_NOT_OPEN'],
    description: 'Between two accounts, or from or to the owner. It is never income or an expense, and it cannot be changed later.',
  })
  create(@CurrentBusiness() current: CurrentBusinessInfo, @CurrentUser() user: CurrentUserInfo, @Headers('idempotency-key') key: string | undefined, @Body() body: MoneyTransferDto) {
    return this.transfers.create(current, user.id, key, body);
  }

  @Post(':id/reverse')
  @Endpoint({ summary: 'Reverse a transfer', message: 'Transfer reversed.', data: MoneyTransferView, business: manage, errors: ['VALIDATION_FAILED', 'ACCOUNTS_ALL_STORES', 'REGISTER_CASH_SHORT'], description: 'It stays in the list. The money goes back today.' })
  reverse(@CurrentBusiness() current: CurrentBusinessInfo, @CurrentUser() user: CurrentUserInfo, @Param('id') id: string, @Body() { reason }: ReverseRecordDto) {
    return this.transfers.reverse(current, user.id, id, reason);
  }
}
