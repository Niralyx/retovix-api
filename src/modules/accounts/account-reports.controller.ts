import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Endpoint } from '../../common/http/endpoint';
import { CurrentBusiness, type CurrentBusinessInfo } from '../organization/access/business.guard';
import type { Permission } from '../organization/access/permissions';
import { AccountDaysDto, CashFlowView, StatementQueryDto, StatementView } from './account-reports.dto';
import { AccountReportsService } from './account-reports.service';

const business: Permission[] = ['account.manage'];

@ApiTags('24. Shop: accounts')
@Controller('tenant/accounts')
export class AccountReportsController {
  constructor(private readonly reports: AccountReportsService) {}

  @Get('cash-flow')
  @Endpoint({
    summary: 'Money in and out of all accounts', message: 'Cash flow loaded.', data: CashFlowView, business, plan: 'reports', errors: ['VALIDATION_FAILED', 'ACCOUNTS_NOT_STARTED', 'ACCOUNTS_ALL_STORES'],
    description: 'By reason, account and day. Money between two accounts of the business is not in and not out.',
  })
  cashFlow(@CurrentBusiness() current: CurrentBusinessInfo, @Query() query: AccountDaysDto) {
    return this.reports.cashFlow(current, query);
  }

  @Get(':id/statement')
  @Endpoint({
    summary: 'Statement of one account', message: 'Statement loaded.', data: StatementView, business, plan: 'reports', errors: ['VALIDATION_FAILED', 'ACCOUNTS_NOT_STARTED', 'ACCOUNTS_ALL_STORES'],
    description: 'Bills and returns are one line for each day and way of paying. Expenses, income and transfers have their own lines.',
  })
  statement(@CurrentBusiness() current: CurrentBusinessInfo, @Param('id') id: string, @Query() query: StatementQueryDto) {
    return this.reports.statement(current, id, query);
  }
}
