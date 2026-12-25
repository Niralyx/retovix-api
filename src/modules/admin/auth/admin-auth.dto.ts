import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, Matches, MaxLength } from 'class-validator';
import { Trim } from '../../../common/http/validation';
import { EmailDto } from '../../organization/auth/organization-auth.dto';

export class AdminLoginDto extends EmailDto {
  @ApiProperty() @IsString() @MaxLength(128) @IsNotEmpty({ message: 'Enter your password' }) password: string;
}
export class AdminCodeDto {
  @ApiProperty({ description: 'From the answer of the login' }) @IsString() @MaxLength(100) @IsNotEmpty() loginToken: string;
  @ApiProperty({ example: '123456', description: 'From the authenticator app' }) @Trim() @IsString() @Matches(/^\d{6}$/, { message: 'Enter the 6-digit code' }) code: string;
}
class TotpSetupView {
  @ApiProperty({ description: 'To type into the authenticator app' }) secret: string;
  @ApiProperty({ description: 'To show as a QR code' }) uri: string;
}
export class AdminLoginStepView {
  @ApiProperty({ description: 'Send it with the code, within 10 minutes' }) loginToken: string;
  @ApiProperty({ type: TotpSetupView, nullable: true, description: 'Only at the first sign-in: add this to the authenticator app first' }) setup: TotpSetupView | null;
}
export class AdminTokenView {
  @ApiProperty() accessToken: string;
}
export class AdminView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() name: string;
  @ApiProperty() email: string;
}
