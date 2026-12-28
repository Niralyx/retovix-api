import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { Trim } from '../../common/http/validation';

export const MAX_LABEL_ITEMS = 100;

export class ItemLabelQueryDto {
  @ApiPropertyOptional({ description: 'Part of the name, start of a SKU, or a whole barcode' }) @Trim() @IsOptional() @IsString() @MaxLength(100)
  search = '';
  @ApiPropertyOptional({ format: 'uuid', description: 'All variants of this item' }) @IsOptional() @IsUUID()
  itemId?: string;
}

export class MakeBarcodesDto {
  @ApiProperty({ type: [String], format: 'uuid' })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(MAX_LABEL_ITEMS) @ArrayUnique() @IsUUID(undefined, { each: true })
  variantIds: string[];
}

export class ItemLabelView {
  @ApiProperty({ format: 'uuid' }) variantId: string;
  @ApiProperty({ description: 'With the options of the variant' }) name: string;
  @ApiProperty() sku: string;
  @ApiProperty({ description: 'EAN, UPC or ISBN. Empty without one' }) barcode: string;
  @ApiProperty({ description: 'Name of the unit' }) unit: string;
  @ApiProperty({ description: 'More than 0: sold by weight or length' }) decimals: number;
  @ApiProperty({ type: Number, nullable: true, description: 'Null: not for sale' }) price: number | null;
  @ApiProperty({ type: Number, nullable: true }) mrp: number | null;
  @ApiProperty({ type: Number, nullable: true, description: 'In the stores that you may see. Null: stock is not tracked' }) onHand: number | null;
}
