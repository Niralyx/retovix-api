import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { AUDIT_ACTIONS, type AuditAction } from '../admin.schemas';

export class AuditQueryDto {
  @ApiPropertyOptional({ description: 'Only about one shop' }) @IsOptional() @IsString() @MaxLength(50) shopId?: string;
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100_000) page = 1;
}
export class AuditView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() at: string;
  @ApiProperty({ example: 'Asha Kumar' }) admin: string;
  @ApiProperty({ enum: AUDIT_ACTIONS }) action: AuditAction;
  @ApiProperty({ type: String, nullable: true }) shopId: string | null;
  @ApiProperty({ description: 'Empty: not about a shop' }) shop: string;
  @ApiProperty() details: string;
  @ApiProperty() reason: string;
  @ApiProperty() ip: string;
}
export class AuditPageView {
  @ApiProperty({ type: [AuditView] }) items: AuditView[];
  @ApiProperty() total: number;
  @ApiProperty() page: number;
  @ApiProperty() pageSize: number;
}
