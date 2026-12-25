import { Injectable } from '@nestjs/common';
import type { ClientSession } from 'mongoose';
import { AppError } from '../../common/errors/app-error';
import { dataUrl, pictureType, type UploadedPicture } from '../../common/utils/picture';
import { newId } from '../../common/utils/uuid';
import type { TenantDatabase } from '../../database/tenant-databases.service';
import type { ItemImagesDto } from './items.dto';
import { ProductImage } from './items.schemas';

export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
const THUMBNAIL_MAX_BYTES = 32 * 1024;
const DAY = 24 * 60 * 60_000;

/** Pictures of items, kept in the shop's own database until file storage is set up. */
@Injectable()
export class ItemImagesService {
  async upload(db: TenantDatabase, image: UploadedPicture | undefined, thumbnail: UploadedPicture | undefined) {
    if (!image || !pictureType(image.buffer)) throw AppError.onField('VALIDATION_FAILED', 'image', 'Choose a PNG, JPEG or WebP picture');
    if (thumbnail && (!pictureType(thumbnail.buffer) || thumbnail.buffer.length > THUMBNAIL_MAX_BYTES)) throw AppError.onField('VALIDATION_FAILED', 'thumbnail', 'Send a picture of at most 32 KB');
    const id = newId();
    await db.model(ProductImage).create({ _id: id, content: image.buffer, ...(thumbnail && { thumbnail: thumbnail.buffer }), expiresAt: new Date(Date.now() + DAY) });
    return { id };
  }

  async view(db: TenantDatabase, id: string) {
    const image = await db.model(ProductImage).findById(id);
    if (!image) throw new AppError('NOT_FOUND');
    return { id, url: dataUrl(image.content) };
  }

  async of(db: TenantDatabase, productId: string): Promise<ItemImagesDto> {
    const images = await db.model(ProductImage).find({ productId }, { place: 1 }).sort({ position: 1 }).lean();
    const at = (place: string) => images.filter((image) => image.place === place).map(({ _id }) => _id);
    return { front: at('front')[0] ?? null, rear: at('rear')[0] ?? null, others: at('other') };
  }

  async thumbnails(db: TenantDatabase, productIds: string[]) {
    // Not lean: that gives the driver's own Binary instead of a Buffer.
    const images = await db.model(ProductImage).find({ productId: { $in: productIds }, place: { $in: ['front', 'other'] } }, { productId: 1, place: 1, thumbnail: 1 }).sort({ place: -1, position: -1 });
    // The front picture comes last and wins; without one it is the first of the others.
    return new Map(images.flatMap(({ productId, thumbnail }) => (productId && thumbnail ? [[productId, dataUrl(thumbnail)] as const] : [])));
  }

  /** Gives the pictures to the item and removes the ones it no longer has. */
  async attach(db: TenantDatabase, productId: string, { front, rear, others }: ItemImagesDto, session: ClientSession) {
    const images = [...(front ? [{ id: front, place: 'front' }] : []), ...(rear ? [{ id: rear, place: 'rear' }] : []), ...others.map((id) => ({ id, place: 'other' }))];
    const model = db.model(ProductImage);
    await model.deleteMany({ productId, _id: { $nin: images.map(({ id }) => id) } }, { session });
    if (!images.length) return;
    const { matchedCount } = await model.bulkWrite(images.map(({ id, place }, position) => ({
      updateOne: { filter: { _id: id, $or: [{ productId }, { productId: { $exists: false } }] }, update: { $set: { productId, place, position }, $unset: { expiresAt: 1 } } },
    })), { session });
    if (matchedCount !== images.length) throw AppError.onField('VALIDATION_FAILED', 'images', 'A picture is no longer there. Remove it and add it again.');
  }

  remove(db: TenantDatabase, productIds: string[], session: ClientSession) {
    return db.model(ProductImage).deleteMany({ productId: { $in: productIds } }, { session });
  }
}
