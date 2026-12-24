import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { CookieOptions, Request, Response } from 'express';
import { Types } from 'mongoose';
import { AppError } from '../../common/app-error';
import { ENV, type Env } from '../../common/env';
import {
  ChangePasswordDto, EmailDto, LoginDto, RegisterDto, ResetPasswordDto, UpdateProfileDto, VerificationIdDto, VerifyEmailDto,
} from './auth.dto';
import { CheckOrigin, CurrentUser, type CurrentUserInfo, Public } from './auth.guard';
import { AuthService } from './auth.service';
import { type IssuedSession, SessionsService } from './sessions.service';

const COOKIE = 'retovix_refresh';
/** Stricter limit for endpoints that check a secret or send an email. */
const Strict = () => Throttle({ default: { ttl: 60_000, limit: () => Number(process.env.AUTH_RATE_LIMIT_PER_MINUTE || 10) } });

@ApiTags('Accounts')
@Controller('auth')
export class AuthController {
  private readonly cookie: CookieOptions;

  constructor(
    private readonly auth: AuthService,
    private readonly sessions: SessionsService,
    @Inject(ENV) env: Env,
  ) {
    this.cookie = { httpOnly: true, secure: env.production, sameSite: 'lax', path: '/v1/auth' };
  }

  @Public() @Strict() @Post('register') @HttpCode(202)
  register(@Body() body: RegisterDto) {
    return this.auth.register(body);
  }

  @Public() @Strict() @Post('verify-email') @HttpCode(200)
  verifyEmail(@Body() body: VerifyEmailDto) {
    return this.auth.verifyEmail(body);
  }

  @Public() @Strict() @Post('resend-otp') @HttpCode(202)
  resend(@Body() body: VerificationIdDto) {
    return this.auth.resendCode(body.verificationId);
  }

  @Public() @CheckOrigin() @Strict() @Post('login') @HttpCode(200)
  async login(@Body() body: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const device = { ip: req.ip ?? '', userAgent: (req.headers['user-agent'] ?? '').slice(0, 300) };
    return this.send(res, await this.auth.login(body, device));
  }

  @Public() @CheckOrigin() @Post('refresh') @HttpCode(200)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const issued = await this.sessions.refresh(readCookie(req));
    if (!issued) {
      res.clearCookie(COOKIE, this.cookie);
      throw new AppError(401, 'UNAUTHENTICATED', 'Your session has ended. Sign in again.');
    }
    return this.send(res, issued);
  }

  @Public() @CheckOrigin() @Post('logout') @HttpCode(200)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.sessions.revokeByToken(readCookie(req));
    res.clearCookie(COOKIE, this.cookie);
  }

  @ApiBearerAuth() @Post('logout-all') @HttpCode(200)
  async logoutAll(@CurrentUser() user: CurrentUserInfo, @Res({ passthrough: true }) res: Response) {
    await this.sessions.revokeAll(new Types.ObjectId(user.id));
    res.clearCookie(COOKIE, this.cookie);
  }

  @Public() @Strict() @Post('forgot-password') @HttpCode(202)
  forgot(@Body() body: EmailDto) {
    return this.auth.forgotPassword(body.email);
  }

  @Public() @Strict() @Post('reset-password') @HttpCode(200)
  reset(@Body() body: ResetPasswordDto) {
    return this.auth.resetPassword(body);
  }

  @ApiBearerAuth() @Strict() @Post('change-password') @HttpCode(200)
  change(@CurrentUser() user: CurrentUserInfo, @Body() body: ChangePasswordDto) {
    return this.auth.changePassword(user.id, user.sessionId, body);
  }

  @ApiBearerAuth() @Get('sessions')
  list(@CurrentUser() user: CurrentUserInfo) {
    return this.sessions.list(user.id, user.sessionId);
  }

  @ApiBearerAuth() @Delete('sessions/:id')
  revoke(@CurrentUser() user: CurrentUserInfo, @Param('id') id: string) {
    return this.sessions.revoke(user.id, id);
  }

  @ApiBearerAuth() @Get('login-history')
  history(@CurrentUser() user: CurrentUserInfo) {
    return this.auth.loginHistory(user.id);
  }

  private send(res: Response, { accessToken, refresh }: IssuedSession) {
    if (refresh) res.cookie(COOKIE, refresh.token, { ...this.cookie, ...(refresh.expires ? { expires: refresh.expires } : {}) });
    return { accessToken };
  }
}

@ApiTags('Accounts')
@ApiBearerAuth()
@Controller('me')
export class MeController {
  constructor(private readonly auth: AuthService) {}

  @Get()
  get(@CurrentUser() user: CurrentUserInfo) {
    return this.auth.profile(user.id);
  }

  @Patch()
  update(@CurrentUser() user: CurrentUserInfo, @Body() body: UpdateProfileDto) {
    return this.auth.updateProfile(user.id, body);
  }
}

const readCookie = (req: Request) => (req.cookies as Record<string, string | undefined>)[COOKIE];
