import { Body, Controller, Delete, Get, Param, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Endpoint } from '../../common/http/endpoint';
import { CurrentBusiness, type CurrentBusinessInfo } from '../organization/access/business.guard';
import type { Permission } from '../organization/access/permissions';
import { CurrentUser, type CurrentUserInfo } from '../organization/auth/current-user.decorator';
import { RolesView, StaffAccessDto, StaffInvitesDto, StaffView } from './staff.dto';
import { StaffService } from './staff.service';

const business: Permission[] = ['staff.manage'];

/** Every change answers with the whole list. */
@ApiTags('13. Shop: staff and roles')
@Controller('tenant')
export class StaffController {
  constructor(private readonly staff: StaffService) {}

  @Get('staff')
  @Endpoint({ summary: 'Staff and open invitations', message: 'Staff loaded.', data: StaffView, business, description: 'With the roles and stores that you may give.' })
  list(@CurrentBusiness() current: CurrentBusinessInfo, @CurrentUser() user: CurrentUserInfo) {
    return this.staff.list(current, user.id);
  }

  @Get('roles')
  @Endpoint({ summary: 'Roles and what each may do', message: 'Roles loaded.', data: RolesView, business })
  roles(@CurrentBusiness() current: CurrentBusinessInfo) {
    return this.staff.roles(current);
  }

  @Post('staff/invitations')
  @Endpoint({ summary: 'Invite staff', status: 201, message: 'Invitations sent.', data: StaffView, business, strict: true, errors: ['VALIDATION_FAILED', 'TOO_MANY_INVITATIONS', 'PLAN_PEOPLE_FULL', 'PAYMENT_REQUIRED', 'CONFLICT'], description: 'Emails each person a link that works once, for 7 days. Invites all or nobody. Also finishes step 8 of the shop setup.' })
  invite(@CurrentBusiness() current: CurrentBusinessInfo, @CurrentUser() user: CurrentUserInfo, @Body() { invites }: StaffInvitesDto) {
    return this.staff.invite(current, user.id, invites);
  }

  @Post('staff/invitations/:id/resend')
  @Endpoint({ summary: 'Send an invitation again', message: 'Invitation sent again.', data: StaffView, business, strict: true, errors: ['INVITATION_JUST_SENT'], description: 'With a new link. The old one stops working.' })
  resend(@CurrentBusiness() current: CurrentBusinessInfo, @CurrentUser() user: CurrentUserInfo, @Param('id') id: string) {
    return this.staff.resend(current, user.id, id);
  }

  @Delete('staff/invitations/:id')
  @Endpoint({ summary: 'Withdraw an invitation', message: 'Invitation withdrawn.', data: StaffView, business })
  withdraw(@CurrentBusiness() current: CurrentBusinessInfo, @CurrentUser() user: CurrentUserInfo, @Param('id') id: string) {
    return this.staff.withdraw(current, user.id, id);
  }

  @Put('staff/:id')
  @Endpoint({ summary: 'Change the role and stores of a person', message: 'Access saved.', data: StaffView, business, errors: ['VALIDATION_FAILED', 'CONFLICT'], description: 'Works from their next click. Not for yourself or the owner.' })
  change(@CurrentBusiness() current: CurrentBusinessInfo, @CurrentUser() user: CurrentUserInfo, @Param('id') id: string, @Body() body: StaffAccessDto) {
    return this.staff.change(current, user.id, id, body);
  }

  @Delete('staff/:id')
  @Endpoint({ summary: 'Remove a person', message: 'Person removed.', data: StaffView, business, description: 'Closes this business for them at once. Their account and their bills stay.' })
  remove(@CurrentBusiness() current: CurrentBusinessInfo, @CurrentUser() user: CurrentUserInfo, @Param('id') id: string) {
    return this.staff.remove(current, user.id, id);
  }
}
