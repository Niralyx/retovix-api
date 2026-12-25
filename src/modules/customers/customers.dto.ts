import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsInt, IsNotEmpty, IsOptional, IsPhoneNumber, IsString, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { Trim, UpperCase } from '../../common/http/validation';

/** "+91 98401-12233" and "+919840112233" are the same number. */
const PlainPhone = () => Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.replace(/[\s().-]/g, '') : value));

export class CustomerDto {
  @ApiProperty({ example: 'Meena Stores' }) @Trim() @IsString() @MaxLength(100) @IsNotEmpty({ message: 'Enter the name' }) name: string;
  @ApiProperty({ example: '+919840112233', description: 'May be empty. Two customers cannot have the same one' }) @PlainPhone() @ValidateIf(({ phone }: CustomerDto) => phone !== '') @IsPhoneNumber(undefined, { message: 'Enter a valid phone number' }) phone: string;
  @ApiProperty({ example: '33AABCS1429B1ZS', description: 'In India the GSTIN. May be empty' }) @UpperCase() @IsString() @MaxLength(30) taxNumber: string;
  @ApiProperty({ example: '12 Bazaar Street, Madurai 625001', description: 'Printed on the bill. May be empty' }) @Trim() @IsString() @MaxLength(200) address: string;
}
export class CustomersQueryDto {
  @ApiPropertyOptional({ description: 'Part of the name, phone number or GSTIN' }) @IsOptional() @Trim() @IsString() @MaxLength(100) search = '';
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100_000) page = 1;
}

export class CustomerView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() name: string;
  @ApiProperty() phone: string;
  @ApiProperty() taxNumber: string;
  @ApiProperty() address: string;
  @ApiProperty({ description: 'Bills in the stores that you may see, without the cancelled ones' }) bills: number;
  @ApiProperty({ description: 'Of these bills, without what was paid back for returns' }) spent: number;
  @ApiProperty({ type: String, nullable: true }) lastBillAt: string | null;
}
export class CustomerPageView {
  @ApiProperty({ type: [CustomerView] }) items: CustomerView[];
  @ApiProperty() total: number;
  @ApiProperty() page: number;
  @ApiProperty() pageSize: number;
}
