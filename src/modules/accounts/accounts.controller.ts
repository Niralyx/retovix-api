import { Body, Controller, Delete, Get, Param, Patch, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Endpoint } from '../../common/http/endpoint';
import { CurrentBusiness, type CurrentBusinessInfo } from '../organization/access/business.guard';
import type { Permission } from '../organization/access/permissions';
import { AccountDto, AccountStatusDto, AccountsView, NewAccountDto, SalesRouteDto, StartAccountsDto, StartDateDto } from './accounts.dto';
import { AccountsService } from './accounts.service';

const business: Permission[] = ['account.manage'];
const data = AccountsView;

@ApiTags('24. Shop: accounts')
@Controller('tenant/accounts')
export class AccountsController {
  constructor(private readonly accounts: AccountsService) {}

  @Get()
  @Endpoint({
    summary: 'Accounts and their balances', message: 'Accounts loaded.', data, business, errors: ['ACCOUNTS_ALL_STORES'],
    description: 'Balances come from the bills, returns and register closings since the start date. Nothing is typed twice, and cancelled bills do not count. Only for people who may use all stores.',
  })
  list(@CurrentBusiness() current: CurrentBusinessInfo) {
    return this.accounts.list(current);
  }

  @Post('start')
  @Endpoint({
    summary: 'Start using accounts', status: 201, message: 'Your accounts are ready.', data, business, errors: ['VALIDATION_FAILED', 'ACCOUNTS_STARTED', 'ACCOUNTS_ALL_STORES'],
    description: 'Makes a cash and a bank account. Cash of bills goes to the first, card and UPI to the second. The start date may be in the past: the bills since then count at once.',
  })
  start(@CurrentBusiness() current: CurrentBusinessInfo, @Body() body: StartAccountsDto) {
    return this.accounts.start(current, body);
  }

  @Post()
  @Endpoint({ summary: 'Add an account', status: 201, message: 'Account added.', data, business, errors: ['VALIDATION_FAILED', 'ACCOUNTS_NOT_STARTED', 'ACCOUNTS_ALL_STORES'] })
  create(@CurrentBusiness() current: CurrentBusinessInfo, @Body() body: NewAccountDto) {
    return this.accounts.create(current, body);
  }

  @Put('start-date')
  @Endpoint({ summary: 'Change the start date', message: 'Start date saved.', data, business, errors: ['VALIDATION_FAILED', 'ACCOUNTS_NOT_STARTED', 'ACCOUNTS_ALL_STORES'] })
  setStartDate(@CurrentBusiness() current: CurrentBusinessInfo, @Body() { startDate }: StartDateDto) {
    return this.accounts.setStartDate(current, startDate);
  }

  @Put('sales')
  @Endpoint({
    summary: 'Choose where the money of bills goes', message: 'Saved.', data, business, errors: ['VALIDATION_FAILED', 'ACCOUNTS_NOT_STARTED', 'ACCOUNTS_ALL_STORES'],
    description: 'From a day on. It replaces what was chosen for that day and later ones; earlier days keep their accounts.',
  })
  setSales(@CurrentBusiness() current: CurrentBusinessInfo, @Body() body: SalesRouteDto) {
    return this.accounts.setSales(current, body);
  }

  @Put(':id')
  @Endpoint({ summary: 'Change an account', message: 'Account saved.', data, business, errors: ['VALIDATION_FAILED', 'ACCOUNTS_NOT_STARTED', 'ACCOUNTS_ALL_STORES'], description: 'Its kind stays.' })
  update(@CurrentBusiness() current: CurrentBusinessInfo, @Param('id') id: string, @Body() body: AccountDto) {
    return this.accounts.update(current, id, body);
  }

  @Patch(':id/status')
  @Endpoint({ summary: 'Stop using an account, or use it again', message: 'Account saved.', data, business, errors: ['VALIDATION_FAILED', 'ACCOUNT_GETS_SALES', 'ACCOUNTS_NOT_STARTED', 'ACCOUNTS_ALL_STORES'] })
  setActive(@CurrentBusiness() current: CurrentBusinessInfo, @Param('id') id: string, @Body() { active }: AccountStatusDto) {
    return this.accounts.setActive(current, id, active);
  }

  @Delete(':id')
  @Endpoint({ summary: 'Delete an account', message: 'Account deleted.', data, business, errors: ['ACCOUNT_IN_USE', 'ACCOUNTS_NOT_STARTED', 'ACCOUNTS_ALL_STORES'], description: 'Only one that never got money of bills.' })
  remove(@CurrentBusiness() current: CurrentBusinessInfo, @Param('id') id: string) {
    return this.accounts.remove(current, id);
  }
}
