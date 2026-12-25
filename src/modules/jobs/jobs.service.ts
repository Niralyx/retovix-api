import { Inject, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { ClientSession, Model } from 'mongoose';
import { open, seal } from '../../common/utils/crypto';
import { newId } from '../../common/utils/uuid';
import { ENV, type Env } from '../../config/env';
import { Job, type JobDocument } from './job.schema';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
export const RETRY_DELAYS = [1, 5, 30, 120, 720].map((minutes) => minutes * MINUTE);
const LEASE = 2 * MINUTE;
/** Emails that fail in a row before we call it a problem of ours, not of one address. */
const MANY_EMAILS = 3;

export interface NewJob {
  type: string;
  payload: unknown;
  /** No attempt after this time, for example when the code in an email has expired. */
  giveUpAt?: Date;
  dedupeKey?: string;
}

@Injectable()
export class JobsService {
  constructor(
    @InjectModel(Job.name) private readonly jobs: Model<Job>,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Pass the transaction, so the job exists only when the change it belongs to was saved. */
  async add(job: NewJob, session?: ClientSession) {
    const _id = newId();
    await this.jobs.create(
      [{
        _id, type: job.type, status: 'queued', runAt: new Date(), giveUpAt: job.giveUpAt ?? null,
        payload: seal(job.payload, this.env.encryptionKey, `job:${_id}`),
        ...(job.dedupeKey ? { dedupeKey: job.dedupeKey } : {}),
      }],
      { session },
    );
  }

  /** Takes one due job. Also takes over jobs of a worker that stopped in the middle. */
  claim(): Promise<JobDocument | null> {
    const now = new Date();
    return this.jobs
      .findOneAndUpdate(
        { $or: [{ status: 'queued', runAt: { $lte: now } }, { status: 'running', leaseUntil: { $lt: now } }] },
        { $set: { status: 'running', leaseId: newId(), leaseUntil: new Date(now.getTime() + LEASE) }, $inc: { attempts: 1 } },
        { sort: { runAt: 1 }, returnDocument: 'after' },
      )
      .exec();
  }

  /** What our team should look at now. Empty: all is well. */
  async problems() {
    const lastHour = { updatedAt: { $gte: new Date(Date.now() - 60 * MINUTE) } };
    const [late, failed, stuckEmails, sentEmail] = await Promise.all([
      this.jobs.exists({ status: 'queued', runAt: { $lt: new Date(Date.now() - 10 * MINUTE) } }),
      this.jobs.exists({ status: 'failed', type: { $ne: 'email' }, ...lastHour }),
      this.jobs.countDocuments({ status: { $in: ['queued', 'failed'] }, type: 'email', lastError: { $ne: null }, ...lastHour }),
      this.jobs.exists({ status: 'done', type: 'email', ...lastHour }),
    ]);
    return [
      ...(late ? ['work waits for more than 10 minutes'] : []),
      ...(failed ? ['a job failed for good'] : []),
      ...(stuckEmails >= MANY_EMAILS && !sentEmail ? ['no email gets through'] : []),
    ];
  }

  payload<T>(job: JobDocument): T {
    if (!job.payload) throw new Error('Job has no payload');
    return open<T>(job.payload, this.env.encryptionKey, `job:${job._id}`);
  }

  // leaseId in the filter: a slow worker must not change a job that another one took over.
  async done(job: JobDocument) {
    await this.jobs.updateOne(
      { _id: job._id, leaseId: job.leaseId },
      { $set: { status: 'done', lastError: null, deleteAt: new Date(Date.now() + 7 * DAY) }, $unset: { payload: 1 } },
    );
  }

  /** Behind the jobs that are waiting now. It got on, so its attempts start again. */
  async again(job: JobDocument) {
    await this.jobs.updateOne({ _id: job._id, leaseId: job.leaseId }, { $set: { status: 'queued', runAt: new Date(), attempts: 0, lastError: null } });
  }

  async failed(job: JobDocument, reason: string, permanent = false) {
    const delay = RETRY_DELAYS[job.attempts - 1];
    const next = delay === undefined ? null : new Date(Date.now() + delay);
    const retry = !permanent && next && (!job.giveUpAt || next < job.giveUpAt);
    await this.jobs.updateOne(
      { _id: job._id, leaseId: job.leaseId },
      retry
        ? { $set: { status: 'queued', runAt: next, lastError: reason } }
        : { $set: { status: 'failed', lastError: reason, deleteAt: new Date(Date.now() + 30 * DAY) }, $unset: { payload: 1 } },
    );
    return Boolean(retry);
  }
}
