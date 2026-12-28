import { type BeforeApplicationShutdown, Inject, Injectable, Logger } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import type { Connection, Model } from 'mongoose';
import { ENV, type Env } from '../../../config/env';
import { MailService } from '../../mail/mail.service';
import { Tenant } from '../access/organization.schemas';
import { User } from '../account/organization-user.schema';
import { Subscription } from './organization-subscription.schema';
import { planOf } from './plans';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const SOON_DAYS = 3;

/** Tells owners before their trial ends: about three days before, and on the last day. Does nothing until start() is called. */
@Injectable()
export class TrialNoticesService implements BeforeApplicationShutdown {
  private readonly logger = new Logger('TrialNotices');
  private timer: NodeJS.Timeout | undefined;
  private round: Promise<unknown> = Promise.resolve();

  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(Subscription.name) private readonly subscriptions: Model<Subscription>,
    @InjectModel(Tenant.name) private readonly tenants: Model<Tenant>,
    @InjectModel(User.name) private readonly users: Model<User>,
    private readonly mail: MailService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  start() {
    const run = () => { this.round = this.sendDue(); };
    this.timer = setInterval(run, HOUR);
    run();
  }

  async beforeApplicationShutdown() {
    clearInterval(this.timer);
    await this.round;
  }

  /** One shop that fails must not stop the others. The next round tries it again. */
  async sendDue() {
    try {
      const now = Date.now();
      const due = await this.subscriptions.find({ status: 'trialing', plan: { $ne: 'free' }, trialEndsAt: { $gt: new Date(now), $lte: new Date(now + SOON_DAYS * DAY) } }).lean();
      for (const subscription of due) await this.send(subscription).catch((error: unknown) => this.failed(error, subscription.tenantId));
    } catch (error) {
      this.failed(error);
    }
  }

  private async send({ _id, tenantId, plan, trialEndsAt }: Subscription) {
    if (!trialEndsAt) return;
    const kind = trialEndsAt.getTime() - Date.now() <= DAY ? 'last_day' : 'soon';
    const tenant = await this.tenants.findById(tenantId).lean();
    const owner = tenant?.status === 'active' ? await this.users.findById(tenant.ownerUserId).lean() : null;
    if (!tenant || !owner) return;
    await this.connection.transaction(async (session) => {
      // Written together with the email, and only when it was not sent yet: also two workers send one.
      const { modifiedCount } = await this.subscriptions.updateOne(
        { _id, status: 'trialing', trialEndsAt, $nor: [{ 'trialNotice.endsAt': trialEndsAt, 'trialNotice.kind': { $in: [kind, 'last_day'] } }] },
        { $set: { trialNotice: { endsAt: trialEndsAt, kind } } }, { session },
      );
      if (!modifiedCount) return;
      await this.mail.queue({
        template: 'trial-ending', to: owner.email, name: owner.name, businessName: tenant.name, planName: planOf(plan).name, lastDay: kind === 'last_day',
        endsAt: trialEndsAt.toLocaleString('en-GB', { timeZone: tenant.timezone, day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }),
        contactUrl: `${this.env.siteOrigin}/contact`, url: `${this.env.webOrigin}/organization/billing/${tenantId}`,
      }, { session, giveUpAt: trialEndsAt });
    });
  }

  private failed(error: unknown, tenantId?: string) {
    this.logger.error({ result: 'not sent', tenantId, reason: error instanceof Error ? error.name : 'unknown' });
  }
}
