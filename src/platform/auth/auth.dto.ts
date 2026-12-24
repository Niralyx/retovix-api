import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsEmail, IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

const trim = () => Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value));
const lower = () => Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toLowerCase() : value));

export class EmailDto {
  @ApiProperty() @lower() @IsEmail({}, { message: 'Enter a valid email address' }) @MaxLength(254)
  email: string;
}

export class RegisterDto extends EmailDto {
  @ApiProperty() @trim() @IsString() @IsNotEmpty({ message: 'Enter your first name' }) @MaxLength(60)
  firstName: string;

  @ApiPropertyOptional() @trim() @IsOptional() @IsString() @MaxLength(60)
  lastName?: string;

  @ApiProperty({ minLength: 12 }) @IsString() @MaxLength(128)
  password: string;
}

export class VerificationIdDto {
  @ApiProperty() @IsString() @MaxLength(100)
  verificationId: string;
}

export class VerifyEmailDto extends VerificationIdDto {
  @ApiProperty() @IsString() @Matches(/^\d{6}$/, { message: 'Enter the 6 digits' })
  code: string;
}

export class LoginDto extends EmailDto {
  @ApiProperty() @IsString() @IsNotEmpty({ message: 'Enter your password' }) @MaxLength(128)
  password: string;

  @ApiPropertyOptional() @IsOptional() @IsBoolean()
  remember?: boolean;
}

export class ResetPasswordDto {
  @ApiProperty() @IsString() @MaxLength(100)
  token: string;

  @ApiProperty({ minLength: 12 }) @IsString() @MaxLength(128)
  password: string;
}

export class ChangePasswordDto {
  @ApiProperty() @IsString() @IsNotEmpty({ message: 'Enter your current password' }) @MaxLength(128)
  currentPassword: string;

  @ApiProperty({ minLength: 12 }) @IsString() @MaxLength(128)
  password: string;
}

export class UpdateProfileDto {
  @ApiPropertyOptional() @trim() @IsOptional() @IsString() @IsNotEmpty({ message: 'Enter your first name' }) @MaxLength(60)
  firstName?: string;

  @ApiPropertyOptional() @trim() @IsOptional() @IsString() @MaxLength(60)
  lastName?: string;
}
