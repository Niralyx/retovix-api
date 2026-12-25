import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Endpoint } from '../../common/http/endpoint';
import { CurrentBusiness, type CurrentBusinessInfo } from '../organization/access/business.guard';
import type { Permission } from '../organization/access/permissions';
import { CustomerDto, CustomerPageView, CustomersQueryDto, CustomerView } from './customers.dto';
import { CustomersService } from './customers.service';

const see: Permission[] = ['customer.view'];
const add: Permission[] = ['customer.add'];
const manage: Permission[] = ['customer.manage'];

@ApiTags('15. Shop: customers')
@Controller('tenant/customers')
export class CustomersController {
  constructor(private readonly customers: CustomersService) {}

  @Get()
  @Endpoint({ summary: 'Customers', message: 'Customers loaded.', data: CustomerPageView, business: see, errors: ['VALIDATION_FAILED'], description: 'By name. Their bills: `GET /tenant/sales?customerId=`.' })
  list(@CurrentBusiness() current: CurrentBusinessInfo, @Query() query: CustomersQueryDto) {
    return this.customers.list(current, query);
  }

  @Post()
  @Endpoint({ summary: 'Add a customer', status: 201, message: 'Customer added.', data: CustomerView, business: add, errors: ['VALIDATION_FAILED'], description: 'Only the name is needed.' })
  create(@CurrentBusiness() current: CurrentBusinessInfo, @Body() body: CustomerDto) {
    return this.customers.create(current, body);
  }

  @Get(':id')
  @Endpoint({ summary: 'One customer', message: 'Customer loaded.', data: CustomerView, business: see })
  view(@CurrentBusiness() current: CurrentBusinessInfo, @Param('id') id: string) {
    return this.customers.view(current, id);
  }

  @Put(':id')
  @Endpoint({ summary: 'Change a customer', message: 'Customer saved.', data: CustomerView, business: manage, errors: ['VALIDATION_FAILED'], description: 'For new bills. Saved ones stay as they are.' })
  update(@CurrentBusiness() current: CurrentBusinessInfo, @Param('id') id: string, @Body() body: CustomerDto) {
    return this.customers.update(current, id, body);
  }

  @Delete(':id')
  @Endpoint({ summary: 'Delete a customer', message: 'Customer deleted.', business: manage, description: 'Saved bills keep the name and number that they were printed with.' })
  async remove(@CurrentBusiness() current: CurrentBusinessInfo, @Param('id') id: string) {
    await this.customers.remove(current, id);
  }
}
