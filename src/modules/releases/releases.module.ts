import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { OrganizationAccountModule } from '../organization/account/organization-account.module';
import { ReleasesController } from './releases.controller';
import { RELEASE_MODELS } from './releases.schemas';
import { ReleasesService } from './releases.service';

/** The versions of Retovix: release notes and roadmap. Our team changes them in the owner console, see admin/releases. */
@Module({
  imports: [OrganizationAccountModule, MongooseModule.forFeature(RELEASE_MODELS)],
  controllers: [ReleasesController],
  providers: [ReleasesService],
  exports: [ReleasesService, MongooseModule],
})
export class ReleasesModule {}
