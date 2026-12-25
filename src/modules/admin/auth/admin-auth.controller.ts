import { Body, Controller, Get, Post, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { AppError } from '../../../common/errors/app-error';
import { Endpoint } from '../../../common/http/endpoint';
import { deviceOf } from '../../organization/auth/organization-session.cookie';
import { AdminCodeDto, AdminLoginDto, AdminLoginStepView, AdminTokenView, AdminView } from './admin-auth.dto';
import { AdminLoginService } from './admin-login.service';
import { AdminSessionService } from './admin-session.service';
import { CurrentAdmin, type CurrentAdminInfo } from './admin.guard';

@ApiTags('17. Owner console: sign-in')
@Controller('admin/auth')
export class AdminAuthController {
  constructor(private readonly logins: AdminLoginService, private readonly sessions: AdminSessionService) {}

  @Post('login')
  @Endpoint({
    summary: 'First step: email and password', message: 'Enter the code of your authenticator app.', data: AdminLoginStepView, admin: true, public: true, strict: true, cookie: 'checks',
    errors: ['VALIDATION_FAILED', 'WRONG_LOGIN', 'SIGN_IN_LOCKED'], description: 'Accounts are made with a command on the server, see api/README.',
  })
  login(@Body() body: AdminLoginDto, @Req() req: Request) {
    return this.logins.password(body, deviceOf(req));
  }

  @Post('verify-2fa')
  @Endpoint({
    summary: 'Second step: the code', message: 'Signed in.', data: AdminTokenView, admin: true, public: true, strict: true, cookie: 'sets',
    errors: ['VALIDATION_FAILED', 'CODE_INVALID', 'SIGN_IN_EXPIRED'], description: 'Also sets the refresh cookie. Each code works once.',
  })
  async code(@Body() body: AdminCodeDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.sessions.send(res, await this.logins.code(body, deviceOf(req)));
  }

  @Post('refresh')
  @Endpoint({ summary: 'Get a new access token', message: 'Session renewed.', data: AdminTokenView, admin: true, public: true, cookie: 'reads', errors: ['UNAUTHENTICATED'] })
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const issued = await this.sessions.refresh(this.sessions.readCookie(req));
    if (!issued) {
      this.sessions.clearCookie(res);
      throw new AppError('UNAUTHENTICATED');
    }
    return this.sessions.send(res, issued);
  }

  @Post('logout')
  @Endpoint({ summary: 'Sign out', message: 'Signed out.', admin: true, public: true, cookie: 'reads' })
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.sessions.end(this.sessions.readCookie(req));
    this.sessions.clearCookie(res);
  }

  @Get('me')
  @Endpoint({ summary: 'Who is signed in', message: 'Account loaded.', data: AdminView, admin: true })
  me(@CurrentAdmin() { id, name, email }: CurrentAdminInfo): AdminView {
    return { id, name, email };
  }
}
