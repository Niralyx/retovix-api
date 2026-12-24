import { Body, Controller, Get, Headers, Param, Post } from '@nestjs/common';
import { ApiHeader, ApiTags } from '@nestjs/swagger';
import { Endpoint } from '../../../common/http/endpoint';
import { CurrentUser, type CurrentUserInfo } from '../auth/current-user.decorator';
import { BUSINESS_TYPES, VERTICALS } from './business-types';
import { BusinessSetupDto, MyOrganizationsView, ProvisioningView, VerticalView } from './organization-setup.dto';
import { OrganizationSetupService } from './organization-setup.service';

@ApiTags('3. Organization: business setup')
@Controller()
export class OrganizationSetupController {
  constructor(private readonly organizations: OrganizationSetupService) {}

  @Get('organization/business-types')
  @Endpoint({ summary: 'Business types to choose from', message: 'Business types loaded.', data: [VerticalView], public: true })
  businessTypes(): VerticalView[] {
    return VERTICALS.map((vertical) => ({ vertical, types: BUSINESS_TYPES[vertical] }));
  }

  @Post('organizations')
  @ApiHeader({
    name: 'Idempotency-Key', required: true, example: 'c0a8012e-5f3b-4b7a-9d53-0f0f6c1b2a34',
    description: 'A new UUID per form. Sending the same one again returns the same business instead of creating a second.',
  })
  @Endpoint({
    summary: 'Create a business', status: 202, message: 'Your workspace is being created.', data: ProvisioningView,
    description: 'Reserves the workspace and answers at once. A background job then creates its private database. Ask the provisioning endpoint for progress.',
    errors: ['VALIDATION_FAILED', 'IDEMPOTENCY_KEY_REQUIRED', 'ORGANIZATION_LIMIT', 'CONFLICT'],
  })
  create(@CurrentUser() user: CurrentUserInfo, @Headers('idempotency-key') key: string | undefined, @Body() body: BusinessSetupDto) {
    return this.organizations.create(user.id, key, body);
  }

  @Get('organizations/:id/provisioning')
  @Endpoint({
    summary: 'Setup progress', message: 'Progress loaded.', data: ProvisioningView, errors: ['NOT_FOUND'],
    description: 'Ask every second until the status is `active` or `provisioning_failed`. Only for the person who created the business.',
  })
  provisioning(@CurrentUser() user: CurrentUserInfo, @Param('id') id: string) {
    return this.organizations.provisioning(user.id, id);
  }

  @Get('organizations')
  @Endpoint({ summary: 'My businesses', message: 'Businesses loaded.', data: MyOrganizationsView })
  mine(@CurrentUser() user: CurrentUserInfo) {
    return this.organizations.listMine(user.id);
  }
}
