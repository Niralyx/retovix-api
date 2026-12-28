import { Body, Controller, Delete, Get, Headers, Param, Post, Put, Query } from '@nestjs/common';
import { ApiHeader, ApiTags } from '@nestjs/swagger';
import { Endpoint } from '../../common/http/endpoint';
import { CurrentBusiness, type CurrentBusinessInfo } from '../organization/access/business.guard';
import type { Permission } from '../organization/access/permissions';
import { CurrentUser, type CurrentUserInfo } from '../organization/auth/current-user.decorator';
import { MoneyCategoriesService } from './money-categories.service';
import { MoneyCategoriesView, MoneyCategoryDto, MoneyRecordDto, MoneyRecordFileView, MoneyRecordFilterDto, MoneyRecordOptionsView, MoneyRecordPageView, MoneyRecordQueryDto, MoneyRecordView, ReverseRecordDto } from './money-records.dto';
import { MoneyRecordsService } from './money-records.service';
import type { RecordType } from './money-records.schemas';

interface Texts {
  one: string;
  /** With "an". */
  an: string;
  many: string;
  drawer: string;
  effect: string;
}
const TEXTS: Record<RecordType, Texts> = {
  expense: { one: 'Expense', an: 'an expense', many: 'Expenses', drawer: 'From a register, the cash leaves its drawer at once as "cash out".', effect: 'From now on it lowers the balance of its account.' },
  income: { one: 'Income', an: 'an income', many: 'Income', drawer: 'Into a register, the cash is in its drawer at once as "cash in".', effect: 'From now on it raises the balance of its account.' },
};

/** Expenses and income have the same endpoints. */
function recordsController(type: RecordType) {
  const { one, an, many, drawer, effect } = TEXTS[type];
  const approvePermission: Permission = `${type}.approve`;
  const add: Permission[] = [`${type}.add`];
  const approve = [approvePermission];

  class RecordsController {
    constructor(readonly records: MoneyRecordsService) {}

    @Get('options')
    @Endpoint({ summary: 'What the form and the filters need', message: 'Options loaded.', data: MoneyRecordOptionsView, business: add })
    options(@CurrentBusiness() current: CurrentBusinessInfo) {
      return this.records.options(current, type);
    }

    @Get('file')
    @Endpoint({ summary: `${many} for a file`, message: `${many} loaded.`, data: MoneyRecordFileView, business: add, errors: ['VALIDATION_FAILED'], description: 'All that the filters find, newest first, at most 5,000.' })
    file(@CurrentBusiness() current: CurrentBusinessInfo, @Query() query: MoneyRecordFilterDto) {
      return this.records.file(current, type, query);
    }

    @Get()
    @Endpoint({ summary: `${many}, newest first`, message: `${many} loaded.`, data: MoneyRecordPageView, business: add, errors: ['VALIDATION_FAILED'] })
    list(@CurrentBusiness() current: CurrentBusinessInfo, @Query() query: MoneyRecordQueryDto) {
      return this.records.list(current, type, query);
    }

    @Get(':id')
    @Endpoint({ summary: `View ${an}`, message: `${one} loaded.`, data: MoneyRecordView, business: add })
    view(@CurrentBusiness() current: CurrentBusinessInfo, @Param('id') id: string) {
      return this.records.view(current, type, id);
    }

    @Post()
    @ApiHeader({ name: 'Idempotency-Key', required: true, example: 'c0a8012e-5f3b-4b7a-9d53-0f0f6c1b2a34', description: 'A new UUID each time. Sending the same one again does not save it twice.' })
    @Endpoint({
      summary: `Add ${an}`, status: 201, message: `${one} saved.`, data: MoneyRecordView, business: add, errors: ['VALIDATION_FAILED', 'IDEMPOTENCY_KEY_REQUIRED', 'ACCOUNTS_NOT_STARTED', 'REGISTER_NOT_OPEN'],
      description: `Approved at once from the owner or accountant, pending from others. ${drawer}`,
    })
    create(@CurrentBusiness() current: CurrentBusinessInfo, @CurrentUser() user: CurrentUserInfo, @Headers('idempotency-key') key: string | undefined, @Body() body: MoneyRecordDto) {
      return this.records.create(current, type, user.id, key, current.can(approvePermission), body);
    }

    @Put(':id')
    @Endpoint({ summary: `Change ${an} that is pending`, message: `${one} saved.`, data: MoneyRecordView, business: add, errors: ['VALIDATION_FAILED', 'MONEY_RECORD_FIXED'], description: 'One with cash of a register keeps its amount.' })
    update(@CurrentBusiness() current: CurrentBusinessInfo, @Param('id') id: string, @Body() body: MoneyRecordDto) {
      return this.records.update(current, type, id, body);
    }

    @Post(':id/approve')
    @Endpoint({ summary: `Approve ${an}`, message: `${one} approved.`, data: MoneyRecordView, business: approve, errors: ['MONEY_RECORD_FIXED'], description: effect })
    approve(@CurrentBusiness() current: CurrentBusinessInfo, @CurrentUser() user: CurrentUserInfo, @Param('id') id: string) {
      return this.records.approve(current, type, user.id, id);
    }

    @Post(':id/reverse')
    @Endpoint({ summary: `Reverse ${an} that is approved`, message: `${one} reversed.`, data: MoneyRecordView, business: approve, errors: ['VALIDATION_FAILED', 'MONEY_RECORD_PENDING', 'REGISTER_CASH_SHORT'], description: 'It stays in the list. The account changes back today.' })
    reverse(@CurrentBusiness() current: CurrentBusinessInfo, @CurrentUser() user: CurrentUserInfo, @Param('id') id: string, @Body() { reason }: ReverseRecordDto) {
      return this.records.reverse(current, type, user.id, id, reason);
    }

    @Delete(':id')
    @Endpoint({ summary: `Delete ${an} that is pending`, message: `${one} deleted.`, business: add, errors: ['MONEY_RECORD_FIXED', 'REGISTER_CASH_SHORT'] })
    remove(@CurrentBusiness() current: CurrentBusinessInfo, @CurrentUser() user: CurrentUserInfo, @Param('id') id: string) {
      return this.records.remove(current, type, user.id, id);
    }
  }
  return RecordsController;
}

function categoriesController(type: RecordType) {
  const { one } = TEXTS[type];
  const add: Permission[] = [`${type}.add`];

  class CategoriesController {
    constructor(readonly categories: MoneyCategoriesService) {}

    @Get()
    @Endpoint({ summary: `${one} categories`, message: 'Categories loaded.', data: MoneyCategoriesView, business: add })
    list(@CurrentBusiness() { db }: CurrentBusinessInfo) {
      return this.categories.list(db, type);
    }

    @Post()
    @Endpoint({ summary: 'Add a category', status: 201, message: 'Category added.', data: MoneyCategoriesView, business: add, errors: ['VALIDATION_FAILED'] })
    create(@CurrentBusiness() { db }: CurrentBusinessInfo, @Body() body: MoneyCategoryDto) {
      return this.categories.create(db, type, body);
    }

    @Put(':id')
    @Endpoint({ summary: 'Change a category', message: 'Category saved.', data: MoneyCategoriesView, business: add, errors: ['VALIDATION_FAILED', 'MONEY_CATEGORY_FIXED'] })
    update(@CurrentBusiness() { db }: CurrentBusinessInfo, @Param('id') id: string, @Body() body: MoneyCategoryDto) {
      return this.categories.update(db, type, id, body);
    }

    @Delete(':id')
    @Endpoint({ summary: 'Delete a category', message: 'Category deleted.', data: MoneyCategoriesView, business: add, errors: ['MONEY_CATEGORY_IN_USE', 'MONEY_CATEGORY_FIXED'] })
    remove(@CurrentBusiness() { db }: CurrentBusinessInfo, @Param('id') id: string) {
      return this.categories.remove(db, type, id);
    }
  }
  return CategoriesController;
}

// Each has its own constructor: Nest reads there what to put in.
@ApiTags('25. Shop: expenses')
@Controller('tenant/expenses')
export class ExpensesController extends recordsController('expense') {
  constructor(records: MoneyRecordsService) { super(records); }
}

@ApiTags('25. Shop: expenses')
@Controller('tenant/expense-categories')
export class ExpenseCategoriesController extends categoriesController('expense') {
  constructor(categories: MoneyCategoriesService) { super(categories); }
}

@ApiTags('26. Shop: income')
@Controller('tenant/income')
export class IncomeController extends recordsController('income') {
  constructor(records: MoneyRecordsService) { super(records); }
}

@ApiTags('26. Shop: income')
@Controller('tenant/income-categories')
export class IncomeCategoriesController extends categoriesController('income') {
  constructor(categories: MoneyCategoriesService) { super(categories); }
}
