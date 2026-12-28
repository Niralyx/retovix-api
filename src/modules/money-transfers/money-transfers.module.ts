import { Module } from '@nestjs/common';
import { OrganizationAccessModule } from '../organization/access/organization-access.module';
import { MoneyTransfersController } from './money-transfers.controller';
import { MoneyTransfersService } from './money-transfers.service';

/** Money that only changes its place. */
@Module({ imports: [OrganizationAccessModule], controllers: [MoneyTransfersController], providers: [MoneyTransfersService] })
export class MoneyTransfersModule {}
