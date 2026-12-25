import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { AppError } from '../../common/errors/app-error';
import { newId } from '../../common/utils/uuid';
import { User } from '../organization/account/organization-user.schema';
import { FIRST_RELEASES } from './first-releases';
import type { ReleasesView, ReleaseView } from './releases.dto';
import { orderOf, Release, ReleaseRead } from './releases.schemas';

@Injectable()
export class ReleasesService {
  constructor(
    @InjectModel(Release.name) private readonly releases: Model<Release>,
    @InjectModel(ReleaseRead.name) private readonly reads: Model<ReleaseRead>,
    @InjectModel(User.name) private readonly users: Model<User>,
  ) {}

  /** Fills an empty list. From then on our team keeps it in the owner console. */
  async addFirst() {
    if (await this.releases.exists({})) return;
    await this.releases.create(FIRST_RELEASES.map((release) => ({ ...release, order: orderOf(release.number) })), { ordered: true });
  }

  async list(userId: string): Promise<ReleasesView> {
    const found = await this.releases.find({ visible: true }).sort({ order: -1 }).lean();
    const latest = found.find(({ status }) => status === 'released');
    return { latestId: latest?._id ?? null, unreadId: latest && (await this.isNews(userId, latest)) ? latest._id : null, items: found.map(toReleaseView) };
  }

  async read(userId: string, releaseId: string) {
    if (!(await this.releases.exists({ _id: releaseId, visible: true, status: 'released' }))) throw new AppError('NOT_FOUND');
    await this.reads.updateOne({ userId, releaseId }, { $setOnInsert: { _id: newId() } }, { upsert: true });
  }

  /** Someone who joined after a version was published has never known another one. */
  private async isNews(userId: string, { _id, publishedAt }: Release) {
    const [user, read] = await Promise.all([this.users.findById(userId, { createdAt: 1 }).lean(), this.reads.exists({ userId, releaseId: _id })]);
    return !read && Boolean(user && publishedAt && user.createdAt < publishedAt);
  }
}

export const toReleaseView = ({ _id, number, name, description, status, releaseDate, expected, entries }: Release): ReleaseView => ({
  id: _id, number, name, description, status, releaseDate, expected, entries: entries.map(({ category, text }) => ({ category, text })),
});
