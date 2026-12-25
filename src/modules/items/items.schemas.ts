import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { BaseRecord, collection } from '../../database/base.schema';

/** Categories, brands and manufacturers: a name that items refer to. */
class NameRecord extends BaseRecord {
  @Prop({ type: String, required: true }) name: string;
  /** The name in lower case: "Snacks" and "snacks" are the same. */
  @Prop({ type: String, required: true }) key: string;
}
@Schema(collection('categories'))
export class Category extends NameRecord {}
@Schema(collection('brands'))
export class Brand extends NameRecord {}
@Schema(collection('manufacturers'))
export class Manufacturer extends NameRecord {}

@Schema({ _id: false })
export class ProductAttribute {
  @Prop({ type: String, required: true }) name: string;
  @Prop({ type: [String], required: true }) options: string[];
}

@Schema({ _id: false })
export class ProductSize {
  @Prop({ type: Number, default: null }) length: number | null;
  @Prop({ type: Number, default: null }) width: number | null;
  @Prop({ type: Number, default: null }) height: number | null;
  @Prop({ type: String, default: 'cm' }) unit: string;
  @Prop({ type: Number, default: null }) weight: number | null;
  @Prop({ type: String, default: 'kg' }) weightUnit: string;
}

/** What all variants of an item share. What is sold are its variants; an item without attributes has one. */
@Schema(collection('products'))
export class Product extends BaseRecord {
  @Prop({ type: String, required: true }) name: string;
  @Prop({ type: String, required: true, enum: ['goods', 'service'] }) kind: 'goods' | 'service';
  @Prop({ type: Boolean, default: true }) active: boolean;
  @Prop({ type: String, default: '' }) description: string;
  @Prop({ type: String, default: '' }) categoryId: string;
  @Prop({ type: String, default: '' }) brandId: string;
  @Prop({ type: String, default: '' }) manufacturerId: string;
  /** Code of a unit; empty for a service without one. */
  @Prop({ type: String, default: '' }) unitCode: string;
  /** Empty: one variant. */
  @Prop({ type: [ProductAttribute], default: [] }) attributes: ProductAttribute[];

  @Prop({ type: Boolean, required: true }) forSale: boolean;
  @Prop({ type: Number, default: null }) sellingMinor: number | null;
  @Prop({ type: Number, default: null }) mrpMinor: number | null;
  @Prop({ type: String, default: '' }) salesAccount: string;
  @Prop({ type: String, default: '' }) salesDescription: string;
  /** Empty: no tax. */
  @Prop({ type: String, default: '' }) taxRateId: string;
  @Prop({ type: String, default: '' }) hsnCode: string;

  @Prop({ type: Boolean, required: true }) forPurchase: boolean;
  @Prop({ type: Number, default: null }) costMinor: number | null;
  @Prop({ type: String, default: '' }) purchaseAccount: string;
  @Prop({ type: String, default: '' }) purchaseDescription: string;

  @Prop({ type: Boolean, required: true }) tracked: boolean;
  @Prop({ type: String, default: '' }) inventoryAccount: string;
  @Prop({ type: String, default: 'fifo' }) valuation: string;
  @Prop({ type: Number, default: null }) reorderMilli: number | null;
  @Prop({ type: Boolean, default: true }) returnable: boolean;
  @Prop({ type: ProductSize, default: () => ({}) }) size: ProductSize;
}

/** What is scanned, sold and counted. Empty prices are the ones of the product. */
@Schema(collection('product_variants'))
export class ProductVariant extends BaseRecord {
  @Prop({ type: String, required: true }) productId: string;
  /** One option for each attribute: ["Red", "S"]. */
  @Prop({ type: [String], default: [] }) options: string[];
  @Prop({ type: String, default: '' }) sku: string;
  /** SKU in lower case. Missing without a SKU, because the index allows each value once. */
  @Prop({ type: String }) skuKey?: string;
  @Prop({ type: String, default: '' }) ean: string;
  @Prop({ type: String, default: '' }) upc: string;
  @Prop({ type: String, default: '' }) isbn: string;
  @Prop({ type: String, default: '' }) mpn: string;
  /** EAN, UPC and ISBN: what a scanner reads. Missing without any. */
  @Prop({ type: [String], default: undefined }) barcodes?: string[];
  @Prop({ type: Number, default: null }) sellingMinor: number | null;
  @Prop({ type: Number, default: null }) costMinor: number | null;
}

/** Uploaded before the item is saved. One that no item takes is removed after a day. */
@Schema(collection('product_images'))
export class ProductImage extends BaseRecord {
  @Prop({ type: String }) productId?: string;
  /** front, rear, or other */
  @Prop({ type: String, default: '' }) place: string;
  @Prop({ type: Number, default: 0 }) position: number;
  @Prop({ type: Buffer, required: true }) content: Buffer;
  @Prop({ type: Buffer }) thumbnail?: Buffer;
  @Prop({ type: Date }) expiresAt?: Date;
}

const names = [Category, Brand, Manufacturer].map((type) => {
  const schema = SchemaFactory.createForClass(type);
  schema.index({ key: 1 }, { unique: true });
  return { name: type.name, schema };
});
const products = SchemaFactory.createForClass(Product);
products.index({ categoryId: 1 });
products.index({ name: 1 });
const variants = SchemaFactory.createForClass(ProductVariant);
variants.index({ productId: 1 });
variants.index({ skuKey: 1 }, { unique: true, sparse: true });
variants.index({ barcodes: 1 }, { unique: true, sparse: true });
const images = SchemaFactory.createForClass(ProductImage);
images.index({ productId: 1 });
images.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const ITEM_MODELS = [
  ...names, { name: Product.name, schema: products }, { name: ProductVariant.name, schema: variants }, { name: ProductImage.name, schema: images },
];
