import { Body, Controller, Delete, Get, Headers, Param, Post, Put, Query } from '@nestjs/common';
import { ApiHeader, ApiTags } from '@nestjs/swagger';
import { Endpoint } from '../../common/http/endpoint';
import { CurrentBusiness, type CurrentBusinessInfo } from '../organization/access/business.guard';
import { CurrentUser, type CurrentUserInfo } from '../organization/auth/current-user.decorator';
import type { Permission } from '../organization/access/permissions';
import { MoneyCategoriesService } from './money-categories.service';
import { MoneyCategoriesView, MoneyCategoryDto, MoneyRecordDto, MoneyRecordFileView, MoneyRecordFilterDto, MoneyRecordOptionsView, MoneyRecordPageView, MoneyRecordQueryDto, MoneyRecordView, ReverseRecordDto } from './money-records.dto';
import { MoneyRecordsService } from './money-records.service';

const add: Permission[] = ['expense.add'];
const approve: Permission[] = ['expense.approve'];

@ApiTags('25. Shop: expenses')
@Controller('tenant/expenses')
export class ExpensesController {
  constructor(private readonly records: MoneyRecordsService) {}

  @Get('options')
  @Endpoint({ summary: 'What the form and the filters need', message: 'Options loaded.', data: MoneyRecordOptionsView, business: add })
  options(@CurrentBusiness() current: CurrentBusinessInfo) {
    return this.records.options(current, 'expense');
  }

  @Get('file')
  @Endpoint({ summary: 'Expenses for a file', message: 'Expenses loaded.', data: MoneyRecordFileView, business: add, errors: ['VALIDATION_FAILED'], description: 'All that the filters find, newest first, at most 5,000.' })
  file(@CurrentBusiness() current: CurrentBusinessInfo, @Query() query: MoneyRecordFilterDto) {
    return this.records.file(current, 'expense', query);
  }

  @Get()
  @Endpoint({ summary: 'Expenses, newest first', message: 'Expenses loaded.', data: MoneyRecordPageView, business: add, errors: ['VALIDATION_FAILED'] })
  list(@CurrentBusiness() current: CurrentBusinessInfo, @Query() query: MoneyRecordQueryDto) {
    return this.records.list(current, 'expense', query);
  }

  @Get(':id')
  @Endpoint({ summary: 'One expense', message: 'Expense loaded.', data: MoneyRecordView, business: add })
  view(@CurrentBusiness() current: CurrentBusinessInfo, @Param('id') id: string) {
    return this.records.view(current, 'expense', id);
  }

  @Post()
  @ApiHeader({ name: 'Idempotency-Key', required: true, example: 'c0a8012e-5f3b-4b7a-9d53-0f0f6c1b2a34', description: 'A new UUID each time. Sending the same one again does not save it twice.' })
  @Endpoint({
    summary: 'Add an expense', status: 201, message: 'Expense saved.', data: MoneyRecordView, business: add, errors: ['VALIDATION_FAILED', 'IDEMPOTENCY_KEY_REQUIRED', 'ACCOUNTS_NOT_STARTED', 'REGISTER_NOT_OPEN'],
    description: 'Approved at once from the owner or accountant, pending from others. From a register, the cash leaves its drawer at once as "cash out".',
  })
  create(@CurrentBusiness() current: CurrentBusinessInfo, @CurrentUser() user: CurrentUserInfo, @Headers('idempotency-key') key: string | undefined, @Body() body: MoneyRecordDto) {
    return this.records.create(current, 'expense', user.id, key, current.can('expense.approve'), body);
  }

  @Put(':id')
  @Endpoint({ summary: 'Change a pending expense', message: 'Expense saved.', data: MoneyRecordView, business: add, errors: ['VALIDATION_FAILED', 'MONEY_RECORD_FIXED'], description: 'One that a register paid keeps its amount.' })
  update(@CurrentBusiness() current: CurrentBusinessInfo, @Param('id') id: string, @Body() body: MoneyRecordDto) {
    return this.records.update(current, 'expense', id, body);
  }

  @Post(':id/approve')
  @Endpoint({ summary: 'Approve an expense', message: 'Expense approved.', data: MoneyRecordView, business: approve, errors: ['MONEY_RECORD_FIXED'], description: 'From now on it lowers the balance of its account.' })
  approve(@CurrentBusiness() current: CurrentBusinessInfo, @CurrentUser() user: CurrentUserInfo, @Param('id') id: string) {
    return this.records.approve(current, 'expense', user.id, id);
  }

  @Post(':id/reverse')
  @Endpoint({ summary: 'Reverse an approved expense', message: 'Expense reversed.', data: MoneyRecordView, business: approve, errors: ['VALIDATION_FAILED', 'MONEY_RECORD_PENDING'], description: 'It stays in the list. Its money is back in the account today.' })
  reverse(@CurrentBusiness() current: CurrentBusinessInfo, @CurrentUser() user: CurrentUserInfo, @Param('id') id: string, @Body() { reason }: ReverseRecordDto) {
    return this.records.reverse(current, 'expense', user.id, id, reason);
  }

  @Delete(':id')
  @Endpoint({ summary: 'Delete a pending expense', message: 'Expense deleted.', business: add, errors: ['MONEY_RECORD_FIXED'] })
  remove(@CurrentBusiness() current: CurrentBusinessInfo, @CurrentUser() user: CurrentUserInfo, @Param('id') id: string) {
    return this.records.remove(current, 'expense', user.id, id);
  }
}

@ApiTags('25. Shop: expenses')
@Controller('tenant/expense-categories')
export class ExpenseCategoriesController {
  constructor(private readonly categories: MoneyCategoriesService) {}

  @Get()
  @Endpoint({ summary: 'Expense categories', message: 'Categories loaded.', data: MoneyCategoriesView, business: add })
  list(@CurrentBusiness() { db }: CurrentBusinessInfo) {
    return this.categories.list(db, 'expense');
  }

  @Post()
  @Endpoint({ summary: 'Add a category', status: 201, message: 'Category added.', data: MoneyCategoriesView, business: add, errors: ['VALIDATION_FAILED'] })
  create(@CurrentBusiness() { db }: CurrentBusinessInfo, @Body() body: MoneyCategoryDto) {
    return this.categories.create(db, 'expense', body);
  }

  @Put(':id')
  @Endpoint({ summary: 'Change a category', message: 'Category saved.', data: MoneyCategoriesView, business: add, errors: ['VALIDATION_FAILED', 'MONEY_CATEGORY_FIXED'] })
  update(@CurrentBusiness() { db }: CurrentBusinessInfo, @Param('id') id: string, @Body() body: MoneyCategoryDto) {
    return this.categories.update(db, 'expense', id, body);
  }

  @Delete(':id')
  @Endpoint({ summary: 'Delete a category', message: 'Category deleted.', data: MoneyCategoriesView, business: add, errors: ['MONEY_CATEGORY_IN_USE', 'MONEY_CATEGORY_FIXED'] })
  remove(@CurrentBusiness() { db }: CurrentBusinessInfo, @Param('id') id: string) {
    return this.categories.remove(db, 'expense', id);
  }
}
