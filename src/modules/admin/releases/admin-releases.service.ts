import { Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import type { ClientSession, Connection, Model } from 'mongoose';
import { AppError } from '../../../common/errors/app-error';
import { orderOf, Release, ReleaseRead } from '../../releases/releases.schemas';
import { toReleaseView } from '../../releases/releases.service';
import type { AuditAction } from '../admin.schemas';
import { type Actor, AdminAuditService } from '../audit/admin-audit.service';
import type { AdminReleaseView, PublishReleaseDto, ReleaseDto } from './admin-releases.dto';

/** Somewhere on earth it is already the next day. */
const latestDay = () => new Date(Date.now() + 14 * 3600_000).toISOString().slice(0, 10);

/** Release notes and roadmap, as our team writes them. */
@Injectable()
export class AdminReleasesService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(Release.name) private readonly releases: Model<Release>,
    @InjectModel(ReleaseRead.name) private readonly reads: Model<ReleaseRead>,
    private readonly audit: AdminAuditService,
  ) {}

  async list(): Promise<AdminReleaseView[]> {
    return (await this.releases.find().sort({ order: -1 }).lean()).map(toView);
  }

  async view(id: string) {
    return toView(await this.find(id));
  }

  create(actor: Actor, dto: ReleaseDto) {
    if (dto.status === 'released') throw publishFirst();
    return this.change(actor, 'release_saved', async (session) => {
      const [saved] = await this.releases.create([{ ...dto, releaseDate: null, order: orderOf(dto.number) }], { session });
      return (saved as NonNullable<typeof saved>).toObject();
    });
  }

  update(actor: Actor, id: string, dto: ReleaseDto) {
    return this.change(actor, 'release_saved', async (session) => {
      const before = await this.find(id, session);
      const released = before.status === 'released';
      if (!released && dto.status === 'released') throw publishFirst();
      if (released && dto.status !== 'released') throw AppError.onField('VALIDATION_FAILED', 'status', 'A released version stays released. Hide it instead');
      if (released) requirePast(dto.releaseDate);
      return this.releases.findByIdAndUpdate(id, { $set: { ...dto, releaseDate: released ? dto.releaseDate : null, order: orderOf(dto.number) } }, { returnDocument: 'after', session }).orFail().lean();
    });
  }

  publish(actor: Actor, id: string, { releaseDate }: PublishReleaseDto) {
    requirePast(releaseDate);
    return this.change(actor, 'release_published', async (session) => {
      const { status, entries } = await this.find(id, session);
      if (status === 'released') throw new AppError('CONFLICT');
      if (!entries.length) throw AppError.onField('VALIDATION_FAILED', 'releaseDate', 'Write down at least one change first');
      return this.releases.findByIdAndUpdate(id, { $set: { status: 'released', visible: true, releaseDate, publishedAt: new Date() } }, { returnDocument: 'after', session }).orFail().lean();
    });
  }

  /** What shops were told stays; only a plan can be deleted. */
  async remove(actor: Actor, id: string) {
    await this.change(actor, 'release_deleted', async (session) => {
      const release = await this.find(id, session);
      if (release.status === 'released') throw new AppError('CONFLICT');
      await this.releases.deleteOne({ _id: id }, { session });
      await this.reads.deleteMany({ releaseId: id }, { session });
      return release;
    });
  }

  /** No change without its record. */
  private async change(actor: Actor, action: AuditAction, work: (session: ClientSession) => Promise<Release>) {
    try {
      return await this.connection.transaction(async (session) => {
        const release = await work(session);
        await this.audit.write(actor, { action, details: `${release.number} ${release.name}` }, session);
        return toView(release);
      });
    } catch (error) {
      if ((error as { code?: unknown }).code === 11000) throw AppError.onField('VALIDATION_FAILED', 'number', 'There is already a version with this number');
      throw error;
    }
  }

  private async find(id: string, session?: ClientSession) {
    const release = await this.releases.findById(id).session(session ?? null).lean();
    if (!release) throw new AppError('NOT_FOUND');
    return release;
  }
}

const publishFirst = () => AppError.onField('VALIDATION_FAILED', 'status', 'Save it first, then use Publish');
function requirePast(day: string | null) {
  if (day && day > latestDay()) throw AppError.onField('VALIDATION_FAILED', 'releaseDate', 'Choose today or an earlier day');
}
const toView = (release: Release): AdminReleaseView => ({
  ...toReleaseView(release), priority: release.priority, visible: release.visible, createdAt: release.createdAt.toISOString(), updatedAt: release.updatedAt.toISOString(),
});
