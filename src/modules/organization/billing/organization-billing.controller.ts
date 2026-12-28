import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Endpoint } from '../../../common/http/endpoint';
import { CurrentUser, type CurrentUserInfo } from '../auth/current-user.decorator';
import { AskForPlanDto, ChangePlanDto, PlanView, SubscriptionView } from './organization-billing.dto';
import { OrganizationBillingService } from './organization-billing.service';

@ApiTags('5. Organization: plan and billing')
@Controller()
export class OrganizationBillingController {
  constructor(private readonly billing: OrganizationBillingService) {}

  @Get('organization/plans')
  @Endpoint({ summary: 'Plans and prices', message: 'Plans loaded.', data: [PlanView], public: true })
  plans() {
    return this.billing.plans();
  }

  @Get('organizations/:id/subscription')
  @Endpoint({
    summary: 'Current plan, trial and price', message: 'Plan loaded.', data: SubscriptionView,
    description: 'Only for the owner of the business.', errors: ['NOT_FOUND', 'ORGANIZATION_NOT_READY', 'ORGANIZATION_SUSPENDED'],
  })
  view(@CurrentUser() user: CurrentUserInfo, @Param('id') id: string) {
    return this.billing.view(user.id, id);
  }

  @Patch('organizations/:id/subscription')
  @Endpoint({
    summary: 'Change plan or billing cycle', message: 'Plan changed.', data: SubscriptionView,
    description: 'Free of charge while the 15-day trial runs. After it, a paid plan answers 402, because online payment is not built yet. A plan that is too small for the open stores and people answers 409.',
    errors: ['VALIDATION_FAILED', 'PAYMENT_REQUIRED', 'PLAN_TOO_SMALL', 'NOT_FOUND', 'ORGANIZATION_NOT_READY', 'ORGANIZATION_SUSPENDED'],
  })
  change(@CurrentUser() user: CurrentUserInfo, @Param('id') id: string, @Body() body: ChangePlanDto) {
    return this.billing.change(user.id, id, body);
  }

  @Post('organizations/:id/plan-request')
  @Endpoint({
    summary: 'Ask our team for a plan', message: 'Request sent.', data: SubscriptionView,
    description: 'Nothing changes and nothing is charged yet. A new request replaces the one before.', errors: ['VALIDATION_FAILED', 'NOT_FOUND', 'ORGANIZATION_NOT_READY', 'ORGANIZATION_SUSPENDED'],
  })
  ask(@CurrentUser() user: CurrentUserInfo, @Param('id') id: string, @Body() body: AskForPlanDto) {
    return this.billing.ask(user.id, id, body);
  }

  @Delete('organizations/:id/plan-request')
  @Endpoint({ summary: 'Take the request back', message: 'Request cancelled.', data: SubscriptionView, errors: ['NOT_FOUND', 'ORGANIZATION_NOT_READY', 'ORGANIZATION_SUSPENDED'] })
  cancelRequest(@CurrentUser() user: CurrentUserInfo, @Param('id') id: string) {
    return this.billing.cancelRequest(user.id, id);
  }
}
