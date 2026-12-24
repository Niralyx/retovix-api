import { Controller, Get } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { type Connection, ConnectionStates } from 'mongoose';
import { AppError } from '../../common/app-error';
import { Public } from '../auth/auth.guard';

@ApiTags('Health')
@Public()
@SkipThrottle()
@Controller('health')
export class HealthController {
  constructor(@InjectConnection() private readonly connection: Connection) {}

  @Get('live')
  live() {
    return { status: 'ok' };
  }

  @Get('ready')
  async ready() {
    try {
      await this.connection.db?.admin().ping({ timeoutMS: 2000 });
      if (this.connection.readyState !== ConnectionStates.connected) throw new Error('not connected');
      return { status: 'ok' };
    } catch {
      throw new AppError(503, 'NOT_READY', 'Not ready.');
    }
  }
}
