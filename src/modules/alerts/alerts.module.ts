import { Global, Module } from '@nestjs/common';
import { AlertsService } from './alerts.service';
import { HeartbeatService } from './heartbeat.service';

/** How we hear about problems. HeartbeatService does nothing until start() is called. */
@Global()
@Module({ providers: [AlertsService, HeartbeatService], exports: [AlertsService, HeartbeatService] })
export class AlertsModule {}
