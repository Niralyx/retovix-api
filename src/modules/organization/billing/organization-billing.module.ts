import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { OrganizationAccessModule } from '../access/organization-access.module';
import { OrganizationBillingController } from './organization-billing.controller';
import { OrganizationBillingService } from './organization-billing.service';
import { Subscription, SubscriptionSchema } from './organization-subscription.schema';

@Module({
  imports: [OrganizationAccessModule, MongooseModule.forFeature([{ name: Subscription.name, schema: SubscriptionSchema }])],
  controllers: [OrganizationBillingController],
  providers: [OrganizationBillingService],
  exports: [OrganizationBillingService],
})
export class OrganizationBillingModule {}
