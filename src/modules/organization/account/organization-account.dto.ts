import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsPhoneNumber, IsString, MaxLength } from 'class-validator';
import { Trim } from '../../../common/http/validation';

export class UpdateProfileDto {
  @ApiPropertyOptional({ example: 'Asha Kumar' })
  @Trim() @IsOptional() @IsString() @MaxLength(100) @IsNotEmpty({ message: 'Enter your name' })
  name?: string;

  @ApiPropertyOptional({ example: '+919840112233' })
  @Trim() @IsOptional() @IsPhoneNumber(undefined, { message: 'Enter a valid mobile number' })
  phone?: string;
}

export class UserView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'asha@example.com' }) email: string;
  @ApiProperty({ example: 'Asha Kumar' }) name: string;
  @ApiProperty({ example: '+919840112233' }) phone: string;
  @ApiProperty({ example: 'grocery' }) industry: string;
  @ApiProperty({ example: 'Tamil Nadu' }) state: string;
  @ApiProperty({ example: 'professional' }) plan: string;
  @ApiProperty({ example: 'yearly' }) billing: string;
}
