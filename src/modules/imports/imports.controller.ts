import { Body, Controller, Get, Headers, Param, Post, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiExtraModels, ApiHeader, ApiTags, getSchemaPath } from '@nestjs/swagger';
import { Endpoint } from '../../common/http/endpoint';
import { checkDto } from '../../common/http/validation';
import { CurrentBusiness, type CurrentBusinessInfo } from '../organization/access/business.guard';
import type { Permission } from '../organization/access/permissions';
import { CurrentUser, type CurrentUserInfo } from '../organization/auth/current-user.decorator';
import { ImportCheckView, ImportDetailsDto, ImportPageView, ImportQueryDto, ImportView, MAX_IMPORT_ROWS } from './imports.dto';
import { ImportsService } from './imports.service';
import { readCheck, readJson, readLines, type UploadedJson } from './read-upload';

/** The module of the import decides which of them is needed. */
const manage: Permission[] = ['item.manage', 'stock.manage', 'customer.manage'];
/** As files, because other requests may only be small. They are read after sign-in was checked. */
const limits = { fileSize: 30 * 1024 * 1024, files: 1 };

@ApiTags('9. Shop: imports')
@Controller('tenant/imports')
export class ImportsController {
  constructor(private readonly imports: ImportsService) {}

  @Post('check')
  @UseInterceptors(FileInterceptor('data', { limits }))
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', required: ['module', 'data'], properties: { module: { type: 'string', example: 'items' }, data: { type: 'string', format: 'binary', description: 'JSON file: `{"keys": ["RICE-1"], "names": {"category": ["Snacks"]}}`' } } } })
  @Endpoint({ summary: 'What exists already', message: 'Rows checked.', data: ImportCheckView, business: manage, plan: 'imports', errors: ['VALIDATION_FAILED', 'TOO_LARGE'], description: 'For the preview of an import. Saves nothing.' })
  check(@CurrentBusiness() current: CurrentBusinessInfo, @Body() body: { module?: string } | undefined, @UploadedFile() file: UploadedJson | undefined) {
    const { keys, names } = readCheck(file);
    return this.imports.check(current, String(body?.module), keys, names);
  }

  @Post()
  @UseInterceptors(FileInterceptor('records', { limits }))
  @ApiConsumes('multipart/form-data')
  @ApiExtraModels(ImportDetailsDto)
  @ApiHeader({ name: 'Idempotency-Key', required: true, example: 'c0a8012e-5f3b-4b7a-9d53-0f0f6c1b2a34', description: 'A new UUID per import. Sending the same one again answers with the same import.' })
  @ApiBody({ schema: { type: 'object', required: ['details', 'records'], properties: { details: { type: 'string', description: 'JSON text of ImportDetailsDto', allOf: [{ $ref: getSchemaPath(ImportDetailsDto) }] }, records: { type: 'string', format: 'binary', description: 'JSON file: `[{"row": 2, "values": {"name": "Rice"}}]`' } } } })
  @Endpoint({
    summary: 'Start an import', status: 202, message: 'The import has started.', data: ImportView, business: manage, plan: 'imports', errors: ['VALIDATION_FAILED', 'IDEMPOTENCY_KEY_REQUIRED', 'TOO_LARGE'],
    description: `At most ${MAX_IMPORT_ROWS} rows. A background job checks every row again and saves it. Ask for the import every second until its status is \`done\` or \`failed\`.`,
  })
  async start(
    @CurrentBusiness() current: CurrentBusinessInfo, @CurrentUser() user: CurrentUserInfo, @Headers('idempotency-key') key: string | undefined,
    @Body() body: { details?: string } | undefined, @UploadedFile() file: UploadedJson | undefined,
  ) {
    const details = await checkDto(ImportDetailsDto, readJson(body?.details, 'details'));
    return this.imports.start(current, user.id, key, details, readLines(file, details.fields.map((field) => field.key)));
  }

  @Get()
  @Endpoint({ summary: 'Import history of a module', message: 'Imports loaded.', data: ImportPageView, business: manage, errors: ['VALIDATION_FAILED'], description: 'Newest first, 20 a page.' })
  list(@CurrentBusiness() current: CurrentBusinessInfo, @Query() query: ImportQueryDto) {
    return this.imports.list(current, query);
  }

  @Get(':id')
  @Endpoint({ summary: 'One import', message: 'Import loaded.', data: ImportView, business: manage, description: 'Its progress, and at the end the rows that were not imported.' })
  view(@CurrentBusiness() current: CurrentBusinessInfo, @Param('id') id: string) {
    return this.imports.view(current, id);
  }

  @Post(':id/undo')
  @Endpoint({ summary: 'Undo an import', message: 'Import undone.', data: ImportView, business: manage, errors: ['IMPORT_UNDO_NOT_POSSIBLE'], description: 'Within 7 days. Removes what it added, except what is already used. What it changed stays changed.' })
  undo(@CurrentBusiness() current: CurrentBusinessInfo, @Param('id') id: string) {
    return this.imports.undo(current, id);
  }
}
