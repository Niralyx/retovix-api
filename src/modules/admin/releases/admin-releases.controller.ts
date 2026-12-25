import { Body, Controller, Delete, Get, Param, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Endpoint } from '../../../common/http/endpoint';
import { CurrentAdmin, type CurrentAdminInfo } from '../auth/admin.guard';
import { AdminReleaseView, PublishReleaseDto, ReleaseDto } from './admin-releases.dto';
import { AdminReleasesService } from './admin-releases.service';

@ApiTags('21. Owner console: releases')
@Controller('admin/releases')
export class AdminReleasesController {
  constructor(private readonly releases: AdminReleasesService) {}

  @Get()
  @Endpoint({ summary: 'All versions', message: 'Versions loaded.', data: [AdminReleaseView], admin: true, description: 'Released, planned and hidden ones, highest number first.' })
  list() {
    return this.releases.list();
  }

  @Get(':id')
  @Endpoint({ summary: 'One version', message: 'Version loaded.', data: AdminReleaseView, admin: true, errors: ['NOT_FOUND'] })
  view(@Param('id') id: string) {
    return this.releases.view(id);
  }

  @Post()
  @Endpoint({ summary: 'Plan a version', status: 201, message: 'Version saved.', data: AdminReleaseView, admin: true, errors: ['VALIDATION_FAILED'] })
  create(@CurrentAdmin() admin: CurrentAdminInfo, @Body() body: ReleaseDto) {
    return this.releases.create(admin, body);
  }

  @Put(':id')
  @Endpoint({ summary: 'Change a version', message: 'Version saved.', data: AdminReleaseView, admin: true, errors: ['VALIDATION_FAILED', 'NOT_FOUND'] })
  update(@CurrentAdmin() admin: CurrentAdminInfo, @Param('id') id: string, @Body() body: ReleaseDto) {
    return this.releases.update(admin, id, body);
  }

  @Post(':id/publish')
  @Endpoint({ summary: 'Publish a version', message: 'Version published.', data: AdminReleaseView, admin: true, errors: ['VALIDATION_FAILED', 'NOT_FOUND', 'CONFLICT'], description: 'Everyone who already has an account is told about it once.' })
  publish(@CurrentAdmin() admin: CurrentAdminInfo, @Param('id') id: string, @Body() body: PublishReleaseDto) {
    return this.releases.publish(admin, id, body);
  }

  @Delete(':id')
  @Endpoint({ summary: 'Delete a planned version', message: 'Version deleted.', admin: true, errors: ['NOT_FOUND', 'CONFLICT'], description: 'A released version cannot be deleted, only hidden.' })
  async remove(@CurrentAdmin() admin: CurrentAdminInfo, @Param('id') id: string) {
    await this.releases.remove(admin, id);
    return null;
  }
}
