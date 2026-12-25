import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested,
} from 'class-validator';
import { Trim } from '../../common/http/validation';

export const ITEM_LISTS = ['categories', 'brands', 'manufacturers'] as const;
export type ItemList = (typeof ITEM_LISTS)[number];
export const UNIT_DECIMALS = [0, 3];
export const MAX_VARIANTS = 100;
export const MAX_IMAGES = 15;

const NULLABLE = { type: Number, nullable: true } as const;
const filled = (key: string) => ValidateIf((dto: Record<string, unknown>) => dto[key] !== null);
const code = (key: string) => ValidateIf((dto: Record<string, unknown>) => dto[key] !== '');
const price = { maxDecimalPlaces: 3 };

export class ItemAttributeDto {
  @ApiProperty({ example: 'Size' }) @Trim() @IsString() @MaxLength(40) @IsNotEmpty({ message: 'Enter a name' })
  name: string;
  @ApiProperty({ type: [String], example: ['S', 'M'] })
  @IsArray() @ArrayMaxSize(MAX_VARIANTS) @ArrayUnique((option: unknown) => String(option).toLowerCase()) @IsString({ each: true }) @MaxLength(60, { each: true }) @IsNotEmpty({ each: true })
  @ArrayMinSize(1, { message: 'Add at least one option' })
  options: string[];
}

export class ItemIdentifiersDto {
  @ApiProperty({ example: '8901234567890' }) @Trim() @code('ean') @Matches(/^(\d{8}|\d{13})$/, { message: 'An EAN has 8 or 13 digits' })
  ean: string;
  @ApiProperty({ example: '' }) @Trim() @code('upc') @Matches(/^\d{12}$/, { message: 'A UPC has 12 digits' })
  upc: string;
  @ApiProperty({ example: '' }) @Trim() @code('isbn') @Matches(/^(\d{9}[\dXx]|\d{13})$/, { message: 'An ISBN has 10 or 13 digits' })
  isbn: string;
  @ApiProperty({ example: '' }) @Trim() @IsString() @MaxLength(70)
  mpn: string;
}

export class ItemVariantDto {
  @ApiProperty({ type: [String], example: ['S'], description: 'One option for each attribute, in the same order' })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(3) @IsString({ each: true })
  options: string[];
  @ApiProperty({ example: 'TSHIRT-S', description: 'May be empty' }) @Trim() @IsString() @MaxLength(60)
  sku: string;
  @ApiProperty({ ...NULLABLE, description: 'Null: the price of the item' }) @filled('sellingPrice') @IsNumber(price) @Min(0) @Max(1e9)
  sellingPrice: number | null;
  @ApiProperty({ ...NULLABLE, description: 'Null: the cost price of the item' }) @filled('costPrice') @IsNumber(price) @Min(0) @Max(1e9)
  costPrice: number | null;
  @ApiPropertyOptional({ type: ItemIdentifiersDto, description: 'Left out: they stay as they are' }) @IsOptional() @ValidateNested() @Type(() => ItemIdentifiersDto)
  identifiers?: ItemIdentifiersDto;
}

export class ItemSizeDto {
  @ApiProperty(NULLABLE) @filled('length') @IsNumber() @Min(0) @Max(1e6) length: number | null;
  @ApiProperty(NULLABLE) @filled('width') @IsNumber() @Min(0) @Max(1e6) width: number | null;
  @ApiProperty(NULLABLE) @filled('height') @IsNumber() @Min(0) @Max(1e6) height: number | null;
  @ApiProperty({ enum: ['cm', 'mm', 'in'] }) @IsIn(['cm', 'mm', 'in']) unit: string;
  @ApiProperty(NULLABLE) @filled('weight') @IsNumber() @Min(0) @Max(1e6) weight: number | null;
  @ApiProperty({ enum: ['kg', 'g', 'lb', 'oz'] }) @IsIn(['kg', 'g', 'lb', 'oz']) weightUnit: string;
}

export class ItemImagesDto {
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) @filled('front') @IsUUID() front: string | null;
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) @filled('rear') @IsUUID() rear: string | null;
  @ApiProperty({ type: [String] }) @IsArray() @ArrayMaxSize(MAX_IMAGES) @IsUUID(undefined, { each: true }) others: string[];
}

/** Field names are the ones of the item form, so errors appear below the right field. */
export class ItemDto {
  @ApiProperty({ example: 'Cotton T-Shirt' }) @Trim() @IsString() @MaxLength(150) @IsNotEmpty({ message: 'Enter the item name' })
  name: string;
  @ApiProperty({ enum: ['goods', 'service'] }) @IsIn(['goods', 'service'])
  kind: 'goods' | 'service';
  @ApiProperty({ type: String, nullable: true, example: 'Clothing', description: 'A new name is added to the categories' }) @Trim() @filled('category') @IsString() @MaxLength(60)
  category: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'A new name is added to the brands' }) @Trim() @filled('brand') @IsString() @MaxLength(60)
  brand: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'A new name is added to the manufacturers' }) @Trim() @filled('manufacturer') @IsString() @MaxLength(60)
  manufacturer: string | null;
  @ApiProperty({ type: String, nullable: true, example: 'piece', description: 'Code or name of a unit. A new name is added. Goods need one.' }) @Trim() @filled('unit') @IsString() @MaxLength(40)
  unit: string | null;
  @ApiProperty() @Trim() @IsString() @MaxLength(2000)
  description: string;
  @ApiProperty({ type: ItemImagesDto, description: 'IDs from `POST /tenant/item-images`' }) @IsNotEmpty() @ValidateNested() @Type(() => ItemImagesDto)
  images: ItemImagesDto;

  @ApiProperty({ type: [ItemAttributeDto], description: 'Empty: the item has no variants' }) @IsArray() @ArrayMaxSize(3) @ValidateNested({ each: true }) @Type(() => ItemAttributeDto)
  attributes: ItemAttributeDto[];
  @ApiProperty({ type: [ItemVariantDto], description: 'Only with attributes' })
  @IsArray() @ArrayMaxSize(MAX_VARIANTS, { message: `An item can have up to ${MAX_VARIANTS} variants` }) @ValidateNested({ each: true }) @Type(() => ItemVariantDto)
  variants: ItemVariantDto[];
  @ApiProperty({ example: '', description: 'Ignored when the item has variants' }) @Trim() @IsString() @MaxLength(60)
  sku: string;
  @ApiProperty({ type: ItemIdentifiersDto, description: 'Ignored when the item has variants' }) @IsNotEmpty() @ValidateNested() @Type(() => ItemIdentifiersDto)
  identifiers: ItemIdentifiersDto;

  @ApiProperty() @IsBoolean()
  forSale: boolean;
  @ApiProperty({ ...NULLABLE, example: 399 }) @filled('sellingPrice') @IsNumber(price, { message: 'Enter the selling price' }) @Min(0) @Max(1e9)
  sellingPrice: number | null;
  @ApiProperty({ ...NULLABLE, example: 499 }) @filled('mrp') @IsNumber(price, { message: 'Enter the MRP' }) @Min(0) @Max(1e9)
  mrp: number | null;
  @ApiProperty({ example: 'Sales' }) @Trim() @IsString() @MaxLength(60)
  salesAccount: string;
  @ApiProperty() @Trim() @IsString() @MaxLength(2000)
  salesDescription: string;
  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: 'Null: no tax' }) @filled('taxRateId') @IsString()
  taxRateId: string | null;
  @ApiProperty({ example: '6109' }) @Trim() @code('hsnCode') @Matches(/^(\d{4}|\d{6}|\d{8})$/, { message: 'Enter 4, 6 or 8 digits' })
  hsnCode: string;

  @ApiProperty() @IsBoolean()
  forPurchase: boolean;
  @ApiProperty({ ...NULLABLE, example: 250 }) @filled('costPrice') @IsNumber(price, { message: 'Enter the cost price' }) @Min(0) @Max(1e9)
  costPrice: number | null;
  @ApiProperty({ example: 'Cost of Goods Sold' }) @Trim() @IsString() @MaxLength(60)
  purchaseAccount: string;
  @ApiProperty() @Trim() @IsString() @MaxLength(2000)
  purchaseDescription: string;

  @ApiProperty() @IsBoolean()
  tracked: boolean;
  @ApiProperty({ example: 'Inventory Asset' }) @Trim() @IsString() @MaxLength(60)
  inventoryAccount: string;
  @ApiProperty({ enum: ['fifo', 'average'] }) @IsIn(['fifo', 'average'])
  valuation: string;
  @ApiProperty({ ...NULLABLE, example: 10 }) @filled('reorderPoint') @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) @Max(1e9)
  reorderPoint: number | null;
  @ApiProperty() @IsBoolean()
  returnable: boolean;
  @ApiProperty({ type: ItemSizeDto }) @IsNotEmpty() @ValidateNested() @Type(() => ItemSizeDto)
  size: ItemSizeDto;
}

export class ItemStatusDto {
  @ApiProperty({ description: 'Inactive items stay, but cannot be sold' }) @IsBoolean()
  active: boolean;
}

export class ItemQueryDto {
  @ApiPropertyOptional({ description: 'Part of the name, start of a SKU, or a whole barcode' }) @Trim() @IsOptional() @IsString() @MaxLength(100)
  search = '';
  @ApiPropertyOptional({ enum: ['active', 'inactive', 'low', 'all'], default: 'active', description: '`low`: active items at or below their reorder point' }) @IsOptional() @IsIn(['active', 'inactive', 'low', 'all'])
  status: 'active' | 'inactive' | 'low' | 'all' = 'active';
  @ApiPropertyOptional({ default: 1 }) @Type(() => Number) @IsOptional() @IsInt() @Min(1) @Max(100_000)
  page = 1;
  @ApiPropertyOptional({ default: 25, maximum: 100 }) @Type(() => Number) @IsOptional() @IsInt() @Min(1) @Max(100)
  pageSize = 25;
}

export class ItemNameDto {
  @ApiProperty({ example: 'Snacks' }) @Trim() @IsString() @MaxLength(60) @IsNotEmpty({ message: 'Enter a name' })
  name: string;
}

export class UnitDto {
  @ApiProperty({ example: 'Dozen' }) @Trim() @IsString() @MaxLength(60) @IsNotEmpty({ message: 'Enter a name' })
  name: string;
  @ApiProperty({ enum: UNIT_DECIMALS, description: 'Digits after the point that a quantity may have. 0: whole numbers only' }) @IsIn(UNIT_DECIMALS, { message: 'Select how it is counted' })
  decimals: number;
}

export class ItemRowView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() name: string;
  @ApiProperty({ enum: ['goods', 'service'] }) kind: string;
  @ApiProperty() active: boolean;
  @ApiProperty({ description: 'Empty when the item has variants or no SKU' }) sku: string;
  @ApiProperty({ description: '0: the item has no variants' }) variantsCount: number;
  @ApiProperty() category: string;
  @ApiProperty({ description: 'Name of the unit' }) unit: string;
  @ApiProperty({ ...NULLABLE, description: 'With variants the lowest one' }) sellingPrice: number | null;
  @ApiProperty({ ...NULLABLE, description: 'With variants the lowest one' }) costPrice: number | null;
  @ApiProperty({ ...NULLABLE, description: 'In all stores and variants. Null: stock is not tracked' }) onHand: number | null;
  @ApiProperty({ ...NULLABLE, description: 'For each variant' }) reorderPoint: number | null;
  @ApiProperty({ description: 'Variants at or below the reorder point, in all stores together. 1 for an item without variants that is low' }) lowVariants: number;
  @ApiProperty({ type: String, nullable: true, description: 'Small front picture as a data URL' }) thumbnail: string | null;
}

export class ItemPageView {
  @ApiProperty({ type: [ItemRowView] }) items: ItemRowView[];
  @ApiProperty() total: number;
  @ApiProperty() page: number;
  @ApiProperty() pageSize: number;
}

export class ItemVariantView extends ItemVariantDto {
  @ApiProperty({ format: 'uuid' }) id: string;
}

export class ItemView extends ItemDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() active: boolean;
  @ApiProperty({ type: [ItemVariantView] }) declare variants: ItemVariantView[];
}

export class NameView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() name: string;
}
export class UnitView {
  @ApiProperty({ example: 'kg' }) code: string;
  @ApiProperty({ example: 'Kilogram' }) name: string;
}
export class ItemOptionsView {
  @ApiProperty({ type: [NameView] }) categories: NameView[];
  @ApiProperty({ type: [NameView] }) brands: NameView[];
  @ApiProperty({ type: [NameView] }) manufacturers: NameView[];
  @ApiProperty({ type: [UnitView] }) units: UnitView[];
}

export class NameInUseView extends NameView {
  @ApiProperty({ description: 'How many items use it, inactive ones too' }) items: number;
}
export class UnitInUseView extends NameInUseView {
  @ApiProperty({ description: 'Digits after the point that a quantity may have' }) decimals: number;
}
export class ItemSetupView {
  @ApiProperty({ type: [NameInUseView] }) categories: NameInUseView[];
  @ApiProperty({ type: [NameInUseView] }) brands: NameInUseView[];
  @ApiProperty({ type: [NameInUseView] }) manufacturers: NameInUseView[];
  @ApiProperty({ type: [UnitInUseView] }) units: UnitInUseView[];
}

export class ItemImageView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ description: 'The picture as a data URL' }) url: string;
}
export class UploadedItemImageView {
  @ApiProperty({ format: 'uuid' }) id: string;
}
