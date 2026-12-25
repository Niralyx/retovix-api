import { Body, Controller, Delete, Get, Headers, Param, Post, Put, Query } from '@nestjs/common';
import { ApiHeader, ApiTags } from '@nestjs/swagger';
import { Endpoint } from '../../common/http/endpoint';
import { CurrentBusiness, type CurrentBusinessInfo } from '../organization/access/business.guard';
import type { Permission } from '../organization/access/permissions';
import { CurrentUser, type CurrentUserInfo } from '../organization/auth/current-user.decorator';
import { RegisterSessionsService } from './register-sessions.service';
import { CashMoveDto, CloseRegisterDto, OpenRegisterDto, RegisterDto, RegistersView, SessionPageView, SessionQueryDto, SessionView } from './registers.dto';
import { RegistersService } from './registers.service';

const use: Permission[] = ['pos.use'];
const see: Permission[] = ['pos.use', 'sale.view'];
const manage: Permission[] = ['register.manage'];

@ApiTags('11. Shop: POS registers')
@Controller('tenant')
export class RegistersController {
  constructor(private readonly registers: RegistersService, private readonly sessions: RegisterSessionsService) {}

  @Get('registers')
  @Endpoint({ summary: 'Registers of all stores', message: 'Registers loaded.', data: RegistersView, business: see, description: 'Each with its open session, and the stores to choose from.' })
  list(@CurrentBusiness() current: CurrentBusinessInfo) {
    return this.registers.list(current);
  }

  @Post('registers')
  @Endpoint({ summary: 'Add a register', status: 201, message: 'Register added.', data: RegistersView, business: manage, errors: ['VALIDATION_FAILED'], description: 'The first one also finishes step 6 of the shop setup. Answers with the whole list.' })
  create(@CurrentBusiness() current: CurrentBusinessInfo, @Body() body: RegisterDto) {
    return this.registers.create(current, body);
  }

  @Put('registers/:id')
  @Endpoint({ summary: 'Change a register', message: 'Register saved.', data: RegistersView, business: manage, errors: ['VALIDATION_FAILED'], description: 'An open register cannot become inactive. A used one stays in its store.' })
  update(@CurrentBusiness() current: CurrentBusinessInfo, @Param('id') id: string, @Body() body: RegisterDto) {
    return this.registers.update(current, id, body);
  }

  @Delete('registers/:id')
  @Endpoint({ summary: 'Delete a register', message: 'Register deleted.', data: RegistersView, business: manage, errors: ['REGISTER_IN_USE'], description: 'Only one that was never opened.' })
  remove(@CurrentBusiness() current: CurrentBusinessInfo, @Param('id') id: string) {
    return this.registers.remove(current, id);
  }

  @Post('registers/:id/open')
  @Endpoint({ summary: 'Open a register', status: 201, message: 'Register opened.', data: SessionView, business: use, errors: ['VALIDATION_FAILED', 'REGISTER_ALREADY_OPEN', 'REGISTER_INACTIVE', 'STORE_CLOSED'], description: 'Starts a session with the cash in the drawer. One register has one open session.' })
  open(@CurrentBusiness() current: CurrentBusinessInfo, @CurrentUser() user: CurrentUserInfo, @Param('id') id: string, @Body() { openingCash }: OpenRegisterDto) {
    return this.sessions.open(current, user.id, id, openingCash);
  }

  @Get('register-sessions')
  @Endpoint({ summary: 'Sessions', message: 'Sessions loaded.', data: SessionPageView, business: see, errors: ['VALIDATION_FAILED'], description: 'Newest first.' })
  listSessions(@CurrentBusiness() current: CurrentBusinessInfo, @Query() query: SessionQueryDto) {
    return this.sessions.list(current, query);
  }

  @Get('register-sessions/:id')
  @Endpoint({ summary: 'One session', message: 'Session loaded.', data: SessionView, business: see })
  view(@CurrentBusiness() current: CurrentBusinessInfo, @Param('id') id: string) {
    return this.sessions.view(current, id);
  }

  @Post('register-sessions/:id/cash')
  @ApiHeader({ name: 'Idempotency-Key', required: true, example: 'c0a8012e-5f3b-4b7a-9d53-0f0f6c1b2a34', description: 'A new UUID each time. Sending the same one again does not move the cash twice.' })
  @Endpoint({ summary: 'Put cash in or take it out', status: 201, message: 'Cash saved.', data: SessionView, business: use, errors: ['VALIDATION_FAILED', 'IDEMPOTENCY_KEY_REQUIRED', 'REGISTER_NOT_OPEN'] })
  moveCash(@CurrentBusiness() current: CurrentBusinessInfo, @CurrentUser() user: CurrentUserInfo, @Headers('idempotency-key') key: string | undefined, @Param('id') id: string, @Body() body: CashMoveDto) {
    return this.sessions.moveCash(current, user.id, key, id, body);
  }

  @Post('register-sessions/:id/close')
  @Endpoint({ summary: 'Close a register', message: 'Register closed.', data: SessionView, business: use, errors: ['VALIDATION_FAILED', 'REGISTER_NOT_OPEN'], description: 'With the counted cash. The answer tells what was expected, and the difference. A closed session never changes.' })
  close(@CurrentBusiness() current: CurrentBusinessInfo, @CurrentUser() user: CurrentUserInfo, @Param('id') id: string, @Body() body: CloseRegisterDto) {
    return this.sessions.close(current, user.id, id, body);
  }
}
