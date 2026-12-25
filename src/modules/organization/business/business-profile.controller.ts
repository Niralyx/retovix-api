import { Body, Controller, Delete, Get, Param, Patch, Put, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { Endpoint } from '../../../common/http/endpoint';
import type { UploadedPicture } from '../../../common/utils/picture';
import { CurrentUser, type CurrentUserInfo } from '../auth/current-user.decorator';
import { BusinessProfileView, UpdateBusinessProfileDto } from './business-profile.dto';
import { BusinessProfileService } from './business-profile.service';
import { LOGO_MAX_BYTES } from './logo-file';

@ApiTags('4. Organization: business settings')
@Controller('organizations/:id/business-profile')
export class BusinessProfileController {
  constructor(private readonly profiles: BusinessProfileService) {}

  @Get()
  @Endpoint({
    summary: 'Business settings', message: 'Business settings loaded.', data: BusinessProfileView,
    description: 'Only for the owner of the business.', errors: ['NOT_FOUND', 'ORGANIZATION_NOT_READY', 'ORGANIZATION_SUSPENDED'],
  })
  view(@CurrentUser() user: CurrentUserInfo, @Param('id') id: string) {
    return this.profiles.view(user.id, id);
  }

  @Patch()
  @Endpoint({
    summary: 'Change business settings', message: 'Business settings saved.', data: BusinessProfileView,
    description: 'Send only the fields to change. The country cannot change. Saving also finishes step 1 of the shop setup.',
    errors: ['VALIDATION_FAILED', 'NOT_FOUND', 'ORGANIZATION_NOT_READY', 'ORGANIZATION_SUSPENDED'],
  })
  update(@CurrentUser() user: CurrentUserInfo, @Param('id') id: string, @Body() body: UpdateBusinessProfileDto) {
    return this.profiles.update(user.id, id, body);
  }

  @Put('logo')
  @UseInterceptors(FileInterceptor('logo', { limits: { fileSize: LOGO_MAX_BYTES, files: 1 } }))
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', required: ['logo'], properties: { logo: { type: 'string', format: 'binary' } } } })
  @Endpoint({
    summary: 'Upload the logo', message: 'Logo saved.', data: BusinessProfileView, description: 'PNG, JPEG or WebP, at most 1 MB. Replaces the old one.',
    errors: ['VALIDATION_FAILED', 'TOO_LARGE', 'NOT_FOUND', 'ORGANIZATION_NOT_READY', 'ORGANIZATION_SUSPENDED'],
  })
  saveLogo(@CurrentUser() user: CurrentUserInfo, @Param('id') id: string, @UploadedFile() file: UploadedPicture | undefined) {
    return this.profiles.saveLogo(user.id, id, file);
  }

  @Delete('logo')
  @Endpoint({
    summary: 'Remove the logo', message: 'Logo removed.', data: BusinessProfileView,
    errors: ['NOT_FOUND', 'ORGANIZATION_NOT_READY', 'ORGANIZATION_SUSPENDED'],
  })
  removeLogo(@CurrentUser() user: CurrentUserInfo, @Param('id') id: string) {
    return this.profiles.removeLogo(user.id, id);
  }
}
