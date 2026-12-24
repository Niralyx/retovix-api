import { Body, Controller, Get, Patch } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Endpoint } from '../../../common/http/endpoint';
import { CurrentUser, type CurrentUserInfo } from '../auth/current-user.decorator';
import { UpdateProfileDto, UserView } from './organization-account.dto';
import { OrganizationAccountService } from './organization-account.service';

@ApiTags('6. Organization: my account')
@Controller('organization/account')
export class OrganizationAccountController {
  constructor(private readonly users: OrganizationAccountService) {}

  @Get()
  @Endpoint({ summary: 'My profile', message: 'Profile loaded.', data: UserView })
  get(@CurrentUser() user: CurrentUserInfo) {
    return this.users.profile(user.id);
  }

  @Patch()
  @Endpoint({ summary: 'Change my name or phone', message: 'Profile saved.', data: UserView, errors: ['VALIDATION_FAILED'] })
  update(@CurrentUser() user: CurrentUserInfo, @Body() body: UpdateProfileDto) {
    return this.users.update(user.id, body);
  }
}
