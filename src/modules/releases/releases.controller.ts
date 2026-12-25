import { Controller, Get, Param, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Endpoint } from '../../common/http/endpoint';
import { CurrentUser, type CurrentUserInfo } from '../organization/auth/current-user.decorator';
import { ReleasesView } from './releases.dto';
import { ReleasesService } from './releases.service';

@ApiTags('20. What is new')
@Controller('releases')
export class ReleasesController {
  constructor(private readonly releases: ReleasesService) {}

  @Get()
  @Endpoint({ summary: 'Released and planned versions', message: 'Versions loaded.', data: ReleasesView, description: 'For everyone who is signed in. Versions that our team hides are left out.' })
  list(@CurrentUser() user: CurrentUserInfo) {
    return this.releases.list(user.id);
  }

  @Post(':id/read')
  @Endpoint({ summary: 'Mark a released version as read', message: 'Marked as read.', errors: ['NOT_FOUND'], description: 'It is not announced to this person again, on any device.' })
  async read(@CurrentUser() user: CurrentUserInfo, @Param('id') id: string) {
    await this.releases.read(user.id, id);
    return null;
  }
}
