import { Module } from '@nestjs/common';
import { OrganizationAccessModule } from '../access/organization-access.module';
import { TaxesController } from './taxes.controller';
import { TaxesService } from './taxes.service';

@Module({ imports: [OrganizationAccessModule], controllers: [TaxesController], providers: [TaxesService] })
export class TaxesModule {}
