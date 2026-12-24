import { Controller, Get } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { ApiProperty, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { type Connection, ConnectionStates } from 'mongoose';
import { AppError } from '../../common/errors/app-error';
import { Endpoint } from '../../common/http/endpoint';

export class HealthView {
  @ApiProperty({ example: 'ok' }) status: string;
}

@ApiTags('Health')
@SkipThrottle()
@Controller('health')
export class HealthController {
  constructor(@InjectConnection() private readonly connection: Connection) {}

  @Get('live')
  @Endpoint({ summary: 'Is the process running?', message: 'Running.', data: HealthView, public: true })
  live() {
    return { status: 'ok' };
  }

  @Get('ready')
  @Endpoint({ summary: 'Can it reach the database?', message: 'Ready.', data: HealthView, public: true, errors: ['NOT_READY'] })
  async ready() {
    try {
      await this.connection.db?.admin().ping({ timeoutMS: 2000 });
      if (this.connection.readyState !== ConnectionStates.connected) throw new Error('not connected');
      return { status: 'ok' };
    } catch {
      throw new AppError('NOT_READY');
    }
  }
}
