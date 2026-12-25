import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import type { Env } from './config/env';
import { requestContext } from './common/http/request-context';
import { validation } from './common/http/validation';
import { REFRESH_COOKIE } from './modules/organization/auth/organization-session.cookie';

/** Everything around the routes. The tests use it too, so they check the real thing. */
export function setupApp(app: NestExpressApplication, env: Env) {
  app.set('trust proxy', env.trustProxy);
  app.use(requestContext);
  app.use(helmet());
  app.enableCors({ origin: [...env.shopOrigins, ...env.adminOrigins], credentials: true, exposedHeaders: ['X-Request-Id', 'Retry-After'], maxAge: 600 });
  app.use(cookieParser());
  app.setGlobalPrefix('v1', { exclude: ['health/live', 'health/ready'] });
  app.useGlobalPipes(validation());
  app.enableShutdownHooks();
  if (!env.production) SwaggerModule.setup('docs', app, () => apiDocument(app), { swaggerOptions: { persistAuthorization: true } });
}

export function apiDocument(app: NestExpressApplication) {
  const config = new DocumentBuilder()
    .setTitle('Retovix API')
    .setVersion('1')
    .setDescription(
      [
        'Every answer has the same shape.',
        '- Success: `{ success: true, message, data, meta }`',
        '- Error: `{ success: false, message, code, errors: [{ field, message }], meta }`',
        '',
        'To try it: `signup`, copy the code from the email, `verify-email`, then put `accessToken` into **Authorize** and create a business.',
      ].join('\n'),
    )
    .addBearerAuth()
    .addCookieAuth(REFRESH_COOKIE)
    .build();
  const document = SwaggerModule.createDocument(app, config);
  const tags = Object.values(document.paths).flatMap((path) => Object.values(path as Record<string, { tags?: string[] }>)).flatMap((o) => o.tags ?? []);
  document.tags = [...new Set(tags)].sort().map((name) => ({ name }));
  return document;
}
