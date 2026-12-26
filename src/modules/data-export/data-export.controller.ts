import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Endpoint } from '../../common/http/endpoint';
import { CurrentBusiness, type CurrentBusinessInfo } from '../organization/access/business.guard';
import type { Permission } from '../organization/access/permissions';
import { ExportOverviewView, ExportPartView, ExportQueryDto } from './data-export.dto';
import { DataExportService } from './data-export.service';

/** Only the owner has it: this is everything, also customers and costs. */
const business: Permission[] = ['business.manage'];

@ApiTags('23. Shop: data download')
@Controller('tenant/export')
export class DataExportController {
  constructor(private readonly exports: DataExportService) {}

  @Get()
  @Endpoint({ summary: 'What a copy of the data contains', message: 'Lists loaded.', data: ExportOverviewView, business })
  overview(@CurrentBusiness() current: CurrentBusinessInfo) {
    return this.exports.overview(current);
  }

  @Get(':list')
  @Endpoint({ summary: 'A part of one list', message: 'Part loaded.', data: ExportPartView, business, errors: ['VALIDATION_FAILED'], description: 'Up to 1000 records, oldest first. Ask again with `after` until `next` is null.' })
  part(@CurrentBusiness() current: CurrentBusinessInfo, @Param('list') list: string, @Query() { after }: ExportQueryDto) {
    return this.exports.part(current, list, after);
  }
}
