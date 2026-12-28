import { Body, Controller, Delete, Get, Inject, Param, Post, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { AppError } from '../../../common/errors/app-error';
import { Endpoint } from '../../../common/http/endpoint';
import { ENV, type Env } from '../../../config/env';
import { CurrentUser, type CurrentUserInfo } from './current-user.decorator';
import { AccessTokenView, BusinessSessionView, ChangePasswordDto, DeviceView, EmailDto, LoginDto, LoginEventView, RefreshDto, ResetPasswordDto, SelectTenantDto } from './organization-auth.dto';
import { OrganizationLoginService } from './organization-login.service';
import { clearSession, deviceOf, readRefreshCookie, sendSession } from './organization-session.cookie';
import { OrganizationSessionService } from './organization-session.service';

@ApiTags('2. Organization: sign-in and password')
@Controller('organization/auth')
export class OrganizationLoginController {
  constructor(
    private readonly auth: OrganizationLoginService,
    private readonly sessions: OrganizationSessionService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Post('login')
  @Endpoint({
    summary: 'Sign in', message: 'Signed in.', data: AccessTokenView, public: true, strict: true, cookie: 'sets',
    description: 'Also sets the refresh cookie. After 10 wrong passwords in 15 minutes the address is locked for a while.',
    errors: ['VALIDATION_FAILED', 'WRONG_LOGIN', 'ACCOUNT_LOCKED'],
  })
  async login(@Body() body: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return sendSession(res, await this.auth.login(body, deviceOf(req)), this.env);
  }

  @Post('refresh')
  @Endpoint({
    summary: 'Get a new access token', message: 'Session renewed.', data: BusinessSessionView, public: true, cookie: 'reads',
    description: 'Uses the refresh cookie and replaces it. Using an old cookie again ends the session.', errors: ['UNAUTHENTICATED'],
  })
  async refresh(@Body() body: RefreshDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const issued = await this.sessions.refresh(readRefreshCookie(req), body.tenantId);
    if (!issued) {
      clearSession(res, this.env);
      throw new AppError('UNAUTHENTICATED');
    }
    return { ...sendSession(res, issued, this.env), tenant: issued.tenant };
  }

  @Post('select-tenant')
  @Endpoint({
    summary: 'Open a business', message: 'Business opened.', data: BusinessSessionView,
    description: 'Answers with a new access token for this business. The shop endpoints take the business only from the token.',
    errors: ['VALIDATION_FAILED', 'NOT_FOUND', 'ORGANIZATION_NOT_READY', 'ORGANIZATION_SUSPENDED'],
  })
  selectTenant(@CurrentUser() user: CurrentUserInfo, @Body() { tenantId }: SelectTenantDto) {
    return this.sessions.openBusiness(user.id, user.sessionId, tenantId);
  }

  @Post('logout')
  @Endpoint({ summary: 'Sign out this device', message: 'Signed out.', public: true, cookie: 'reads' })
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.sessions.revokeByToken(readRefreshCookie(req));
    clearSession(res, this.env);
  }

  @Post('logout-all')
  @Endpoint({ summary: 'Sign out all devices', message: 'Signed out from all devices.' })
  async logoutAll(@CurrentUser() user: CurrentUserInfo, @Res({ passthrough: true }) res: Response) {
    await this.sessions.revokeAll(user.id);
    clearSession(res, this.env);
  }

  @Post('forgot-password')
  @Endpoint({
    summary: 'Ask for a password link', status: 202, message: 'If this address has an account, we sent a link to it.', public: true, strict: true,
    description: 'The answer is the same for unknown addresses.', errors: ['VALIDATION_FAILED'],
  })
  forgot(@Body() body: EmailDto) {
    return this.auth.forgotPassword(body.email);
  }

  @Post('reset-password')
  @Endpoint({
    summary: 'Set a new password with the link', message: 'Password changed. Sign in with the new one.', public: true, strict: true,
    description: 'Works once and signs out every device.', errors: ['VALIDATION_FAILED', 'WEAK_PASSWORD', 'LINK_INVALID'],
  })
  reset(@Body() body: ResetPasswordDto) {
    return this.auth.resetPassword(body);
  }

  @Post('change-password')
  @Endpoint({
    summary: 'Change my password', message: 'Password changed.', strict: true,
    description: 'Signs out the other devices.', errors: ['VALIDATION_FAILED', 'WEAK_PASSWORD', 'WRONG_PASSWORD'],
  })
  change(@CurrentUser() user: CurrentUserInfo, @Body() body: ChangePasswordDto) {
    return this.auth.changePassword(user.id, user.sessionId, body);
  }

  @Get('sessions')
  @Endpoint({ summary: 'Devices I am signed in on', message: 'Devices loaded.', data: [DeviceView] })
  list(@CurrentUser() user: CurrentUserInfo) {
    return this.sessions.list(user.id, user.sessionId);
  }

  @Delete('sessions')
  @Endpoint({ summary: 'Sign out all other devices', message: 'Other devices signed out.', description: 'This one stays signed in.' })
  revokeOthers(@CurrentUser() user: CurrentUserInfo) {
    return this.sessions.revokeAll(user.id, { except: user.sessionId });
  }

  @Delete('sessions/:id')
  @Endpoint({ summary: 'Sign out one device', message: 'Device signed out.', errors: ['NOT_FOUND'] })
  revoke(@CurrentUser() user: CurrentUserInfo, @Param('id') id: string) {
    return this.sessions.revoke(user.id, id);
  }

  @Get('login-history')
  @Endpoint({ summary: 'My last 20 sign-ins', message: 'Sign-ins loaded.', data: [LoginEventView] })
  history(@CurrentUser() user: CurrentUserInfo) {
    return this.auth.loginHistory(user.id);
  }
}
