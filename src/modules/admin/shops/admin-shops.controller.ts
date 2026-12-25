import { Body, Controller, Get, Param, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Endpoint } from '../../../common/http/endpoint';
import { ReportQueryDto, SalesReportView } from '../../reports/reports.dto';
import { CurrentAdmin, type CurrentAdminInfo } from '../auth/admin.guard';
import { ReasonDto, ShopPageView, ShopPlanDto, ShopsQueryDto, ShopView } from './admin-shops.dto';
import { AdminShopsService } from './admin-shops.service';

@ApiTags('18. Owner console: shops')
@Controller('admin/tenants')
export class AdminShopsController {
  constructor(private readonly shops: AdminShopsService) {}

  @Get()
  @Endpoint({ summary: 'All shops', message: 'Shops loaded.', data: ShopPageView, admin: true, errors: ['VALIDATION_FAILED'], description: 'Newest first.' })
  list(@Query() query: ShopsQueryDto) {
    return this.shops.list(query);
  }

  @Get(':id')
  @Endpoint({ summary: 'One shop', message: 'Shop loaded.', data: ShopView, admin: true, errors: ['NOT_FOUND'] })
  view(@Param('id') id: string) {
    return this.shops.view(id);
  }

  @Get(':id/sales')
  @Endpoint({
    summary: 'Sales of one shop by day and payment method', message: 'Sales loaded.', data: SalesReportView, admin: true, errors: ['VALIDATION_FAILED', 'NOT_FOUND', 'ORGANIZATION_NOT_READY'],
    description: 'Totals only, the same as in the report of the shop. Looking at them is written into the activity.',
  })
  sales(@CurrentAdmin() admin: CurrentAdminInfo, @Param('id') id: string, @Query() query: ReportQueryDto) {
    return this.shops.sales(admin, id, query);
  }

  @Post(':id/suspend')
  @Endpoint({ summary: 'Suspend a shop', message: 'Shop suspended.', data: ShopView, admin: true, errors: ['VALIDATION_FAILED', 'NOT_FOUND', 'CONFLICT'], description: 'Nobody of the shop can work in it from now on. Its data stays. The owner gets the reason by email.' })
  suspend(@CurrentAdmin() admin: CurrentAdminInfo, @Param('id') id: string, @Body() body: ReasonDto) {
    return this.shops.suspend(admin, id, body);
  }

  @Post(':id/reactivate')
  @Endpoint({ summary: 'Open a suspended shop again', message: 'Shop opened again.', data: ShopView, admin: true, errors: ['VALIDATION_FAILED', 'NOT_FOUND', 'CONFLICT'] })
  reopen(@CurrentAdmin() admin: CurrentAdminInfo, @Param('id') id: string, @Body() body: ReasonDto) {
    return this.shops.reopen(admin, id, body);
  }

  @Put(':id/subscription')
  @Endpoint({ summary: 'Change the plan or the trial', message: 'Plan saved.', data: ShopView, admin: true, errors: ['VALIDATION_FAILED', 'NOT_FOUND'] })
  changePlan(@CurrentAdmin() admin: CurrentAdminInfo, @Param('id') id: string, @Body() body: ShopPlanDto) {
    return this.shops.changePlan(admin, id, body);
  }
}
