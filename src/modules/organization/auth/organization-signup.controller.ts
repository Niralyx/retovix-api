import { Body, Controller, Inject, Post, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Endpoint } from '../../../common/http/endpoint';
import { ENV, type Env } from '../../../config/env';
import { SignupDto, SignedInView, VerificationIdDto, VerificationView, VerifyEmailDto } from './organization-auth.dto';
import { deviceOf, sendSession } from './organization-session.cookie';
import { OrganizationSessionService } from './organization-session.service';
import { OrganizationSignupService } from './organization-signup.service';

@ApiTags('1. Organization: sign-up')
@Controller('organization/auth')
export class OrganizationSignupController {
  constructor(
    private readonly signup: OrganizationSignupService,
    private readonly sessions: OrganizationSessionService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Post('signup')
  @Endpoint({
    summary: 'Sign up', status: 202, message: 'We sent a code to your email address.', data: VerificationView, public: true, strict: true,
    description: 'Emails a 6-digit code. The account is created when the code is confirmed.',
    errors: ['VALIDATION_FAILED', 'WEAK_PASSWORD', 'EMAIL_EXISTS', 'TOO_MANY_CODES'],
  })
  signUp(@Body() body: SignupDto) {
    return this.signup.signUp(body);
  }

  @Post('verify-email')
  @Endpoint({
    summary: 'Confirm the emailed code', message: 'Email verified. Now set up your business profile.', data: SignedInView,
    public: true, strict: true, cookie: 'sets',
    description: 'Creates the account and signs the person in, so business setup can follow directly.',
    errors: ['VALIDATION_FAILED', 'CODE_INVALID', 'CODE_EXPIRED', 'CODE_LOCKED', 'VERIFICATION_ENDED', 'EMAIL_EXISTS'],
  })
  async verifyEmail(@Body() body: VerifyEmailDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const user = await this.signup.verifyEmail(body);
    const issued = await this.sessions.start(user.id, false, deviceOf(req));
    return { ...sendSession(res, issued, this.env), user };
  }

  @Post('resend-otp')
  @Endpoint({
    summary: 'Send a new code', status: 202, message: 'We sent a new code to your email address.', data: VerificationView, public: true, strict: true,
    description: 'Once a minute, at most 5 codes per sign-up. The old code stops working.',
    errors: ['VALIDATION_FAILED', 'VERIFICATION_ENDED', 'RESEND_TOO_SOON', 'TOO_MANY_CODES'],
  })
  resend(@Body() body: VerificationIdDto) {
    return this.signup.resendCode(body.verificationId);
  }
}
