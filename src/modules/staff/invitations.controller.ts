import { Body, Controller, Inject, Post, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Endpoint } from '../../common/http/endpoint';
import { ENV, type Env } from '../../config/env';
import { deviceOf, sendSession } from '../organization/auth/organization-session.cookie';
import { InvitationsService } from './invitations.service';
import { AcceptedInvitationView, AcceptInvitationDto, InvitationTokenDto, InvitationView } from './staff.dto';

@ApiTags('14. Invitations')
@Controller('invitations')
export class InvitationsController {
  constructor(private readonly invitations: InvitationsService, @Inject(ENV) private readonly env: Env) {}

  @Post('view')
  @Endpoint({ summary: 'What an invitation is for', message: 'Invitation loaded.', data: InvitationView, public: true, strict: true, errors: ['VALIDATION_FAILED', 'LINK_INVALID', 'ORGANIZATION_SUSPENDED'], description: 'A POST, so that the secret link does not get into logs.' })
  view(@Body() { token }: InvitationTokenDto) {
    return this.invitations.view(token);
  }

  @Post('accept')
  @Endpoint({
    summary: 'Accept an invitation', message: 'Welcome.', data: AcceptedInvitationView, public: true, strict: true, cookie: 'sets',
    errors: ['VALIDATION_FAILED', 'LINK_INVALID', 'WEAK_PASSWORD', 'WRONG_PASSWORD', 'ACCOUNT_LOCKED', 'ORGANIZATION_SUSPENDED', 'PLAN_PEOPLE_FULL', 'CONFLICT'],
    description: 'Creates the account, or uses the one of this address with its password. Signs in and sets the refresh cookie.',
  })
  async accept(@Body() body: AcceptInvitationDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const { issued, user, tenantId } = await this.invitations.accept(body, deviceOf(req));
    return { ...sendSession(res, issued, this.env), user, tenantId };
  }
}
