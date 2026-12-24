import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Equals, IsBoolean, IsEmail, IsIn, IsNotEmpty, IsOptional, IsPhoneNumber, IsString, Matches, MaxLength } from 'class-validator';
import { LowerCase, Trim } from '../../../common/http/validation';
import { TenantView } from '../access/organization-access.dto';
import { BILLING_CYCLES, type BillingCycle, type Plan, PLAN_CODES } from '../billing/plans';
import { INDUSTRIES } from '../business/business-types';
import { UserView } from '../account/organization-account.dto';
import { MIN_PASSWORD } from './organization-password';

export class EmailDto {
  @ApiProperty({ example: 'asha@example.com', maxLength: 254 })
  @LowerCase() @MaxLength(254) @IsEmail({}, { message: 'Enter a valid email address' })
  email: string;
}

export class SignupDto extends EmailDto {
  @ApiProperty({ example: 'Asha Kumar', maxLength: 100 })
  @Trim() @IsString() @MaxLength(100) @IsNotEmpty({ message: 'Enter your name' })
  name: string;

  @ApiProperty({ example: 'Mango-river-42', minLength: MIN_PASSWORD, maxLength: 128, description: 'Must not contain the name, email address or phone number.' })
  @IsString() @MaxLength(128) @IsNotEmpty({ message: 'Enter a password' })
  password: string;

  @ApiProperty({ enum: INDUSTRIES, example: 'grocery' })
  @IsIn(INDUSTRIES, { message: 'Select your industry' })
  industry: string;

  @ApiProperty({ example: '+919840112233', description: 'With country code' })
  @Trim() @IsPhoneNumber(undefined, { message: 'Enter a valid mobile number' })
  phone: string;

  @ApiProperty({ example: 'Tamil Nadu', maxLength: 80 })
  @Trim() @IsString() @MaxLength(80) @IsNotEmpty({ message: 'Select your state or union territory' })
  state: string;

  @ApiProperty({ enum: [true], example: true })
  @Equals(true, { message: 'Accept the Terms of Service and Privacy Policy' })
  terms: boolean;

  @ApiPropertyOptional({ enum: PLAN_CODES, default: 'professional' })
  @IsOptional() @IsIn(PLAN_CODES, { message: 'Select a plan' })
  plan?: Plan;

  @ApiPropertyOptional({ enum: BILLING_CYCLES, default: 'yearly' })
  @IsOptional() @IsIn(BILLING_CYCLES, { message: 'Select monthly or yearly' })
  billing?: BillingCycle;
}

export class VerificationIdDto {
  @ApiProperty({ description: 'From the answer of sign-up', example: 'pX0m3b7hJ2v9QkTn5sWcYd1rLzA8uEfG4iHoKjMqNtU' })
  @IsString() @MaxLength(100) @IsNotEmpty({ message: 'Sign up again' })
  verificationId: string;
}

export class VerifyEmailDto extends VerificationIdDto {
  @ApiProperty({ example: '123456' })
  @IsString() @Matches(/^\d{6}$/, { message: 'Enter the 6-digit code' })
  code: string;
}

export class LoginDto extends EmailDto {
  @ApiProperty({ example: 'Mango-river-42' })
  @IsString() @MaxLength(128) @IsNotEmpty({ message: 'Enter your password' })
  password: string;

  @ApiPropertyOptional({ default: false, description: 'Stay signed in for 30 days instead of 12 hours' })
  @IsOptional() @IsBoolean()
  remember?: boolean;
}

export class RefreshDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'The business open in this browser tab. Ignored when it cannot be opened any more.' })
  @IsOptional() @IsString() @MaxLength(100)
  tenantId?: string;
}

export class SelectTenantDto {
  @ApiProperty({ format: 'uuid', description: 'From GET /organizations' }) @IsString() @MaxLength(100) @IsNotEmpty({ message: 'Choose a business' })
  tenantId: string;
}

export class ResetPasswordDto {
  @ApiProperty({ description: 'From the link in the email' }) @IsString() @MaxLength(100)
  token: string;

  @ApiProperty({ example: 'Another-tree-91', minLength: MIN_PASSWORD, maxLength: 128 })
  @IsString() @MaxLength(128) @IsNotEmpty({ message: 'Enter a password' })
  password: string;
}

export class ChangePasswordDto {
  @ApiProperty({ example: 'Mango-river-42' })
  @IsString() @MaxLength(128) @IsNotEmpty({ message: 'Enter your current password' })
  currentPassword: string;

  @ApiProperty({ example: 'Another-tree-91', minLength: MIN_PASSWORD, maxLength: 128 })
  @IsString() @MaxLength(128) @IsNotEmpty({ message: 'Enter a password' })
  password: string;
}

export class VerificationView {
  @ApiProperty({ description: 'Keep it in the browser. Needed to confirm the code.' }) verificationId: string;
  @ApiProperty({ example: 'asha@example.com' }) email: string;
  @ApiProperty({ example: 600 }) codeExpiresInSeconds: number;
  @ApiProperty({ example: 60 }) resendAfterSeconds: number;
}

export class AccessTokenView {
  @ApiProperty({ description: 'Send as `Authorization: Bearer ...`. Works for 15 minutes; keep it in memory only.' }) accessToken: string;
}

export class BusinessSessionView extends AccessTokenView {
  @ApiProperty({ type: TenantView, nullable: true, description: 'The business this token opens' }) tenant: TenantView | null;
}

export class SignedInView extends AccessTokenView {
  @ApiProperty({ type: UserView }) user: UserView;
}

export class DeviceView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ description: 'The device asking' }) current: boolean;
  @ApiProperty() userAgent: string;
  @ApiProperty() ip: string;
  @ApiProperty() signedInAt: Date;
  @ApiProperty() lastUsedAt: Date;
}

export class LoginEventView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() at: Date;
  @ApiProperty({ enum: ['success', 'failed', 'blocked'] }) result: string;
  @ApiProperty() ip: string;
  @ApiProperty() userAgent: string;
}
