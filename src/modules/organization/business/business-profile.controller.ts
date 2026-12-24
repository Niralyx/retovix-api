import { Body, Controller, Get, Param, Patch } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Endpoint } from '../../../common/http/endpoint';
import { CurrentUser, type CurrentUserInfo } from '../auth/current-user.decorator';
import { BusinessProfileView, UpdateBusinessProfileDto } from './business-profile.dto';
import { BusinessProfileService } from './business-profile.service';

@ApiTags('4. Organization: business settings')
@Controller('organizations/:id/business-profile')
export class BusinessProfileController {
  constructor(private readonly profiles: BusinessProfileService) {}

  @Get()
  @Endpoint({
    summary: 'Business settings', message: 'Business settings loaded.', data: BusinessProfileView,
    description: 'Only for the owner of the business.', errors: ['NOT_FOUND', 'ORGANIZATION_NOT_READY', 'ORGANIZATION_SUSPENDED'],
  })
  view(@CurrentUser() user: CurrentUserInfo, @Param('id') id: string) {
    return this.profiles.view(user.id, id);
  }

  @Patch()
  @Endpoint({
    summary: 'Change business settings', message: 'Business settings saved.', data: BusinessProfileView,
    description: 'Send only the fields to change. Country and business type cannot change after setup.',
    errors: ['VALIDATION_FAILED', 'NOT_FOUND', 'ORGANIZATION_NOT_READY', 'ORGANIZATION_SUSPENDED'],
  })
  update(@CurrentUser() user: CurrentUserInfo, @Param('id') id: string, @Body() body: UpdateBusinessProfileDto) {
    return this.profiles.update(user.id, id, body);
  }
}
