import { type DynamicModule, Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import type { Env } from './common/env';
import { EnvelopeInterceptor, ErrorFilter } from './common/http';
import { AuthController, MeController } from './platform/auth/auth.controller';
import { AuthGuard } from './platform/auth/auth.guard';
import { AuthService } from './platform/auth/auth.service';
import { SessionsService } from './platform/auth/sessions.service';
import { HealthController } from './platform/health/health.controller';
import { PlatformModule } from './platform/platform.module';

@Module({})
export class AppModule {
  static forRoot(env: Env): DynamicModule {
    return {
      module: AppModule,
      imports: [
        PlatformModule.forRoot(env),
        JwtModule.register({}),
        // Counted per API process. Move to a shared store before running more than one.
        ThrottlerModule.forRoot([{ ttl: 60_000, limit: env.rateLimit }]),
      ],
      controllers: [AuthController, MeController, HealthController],
      providers: [
        AuthService,
        SessionsService,
        { provide: APP_GUARD, useClass: ThrottlerGuard },
        { provide: APP_GUARD, useClass: AuthGuard },
        { provide: APP_INTERCEPTOR, useClass: EnvelopeInterceptor },
        { provide: APP_FILTER, useClass: ErrorFilter },
      ],
    };
  }
}
