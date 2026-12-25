import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Endpoint } from '../../../common/http/endpoint';
import { AuditPageView, AuditQueryDto } from './admin-audit.dto';
import { AdminAuditService } from './admin-audit.service';

@ApiTags('19. Owner console: activity')
@Controller('admin/audit-logs')
export class AdminAuditController {
  constructor(private readonly audit: AdminAuditService) {}

  @Get()
  @Endpoint({ summary: 'What our team did', message: 'Activity loaded.', data: AuditPageView, admin: true, errors: ['VALIDATION_FAILED'], description: 'Newest first.' })
  list(@Query() query: AuditQueryDto) {
    return this.audit.list(query);
  }
}
