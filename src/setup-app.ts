import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import type { Env } from './common/env';
import { requestContext, validation } from './common/http';

/** Everything around the routes. The tests use it too, so they check the real thing. */
export function setupApp(app: NestExpressApplication, env: Env) {
  app.set('trust proxy', env.trustProxy);
  app.use(requestContext);
  app.use(helmet());
  app.enableCors({ origin: [env.webOrigin, env.adminOrigin], credentials: true, exposedHeaders: ['X-Request-Id', 'Retry-After'], maxAge: 600 });
  app.use(cookieParser());
  app.setGlobalPrefix('v1', { exclude: ['health/live', 'health/ready'] });
  app.useGlobalPipes(validation());
  app.enableShutdownHooks();
  if (!env.production) {
    const config = new DocumentBuilder().setTitle('Retovix API').setVersion('1').addBearerAuth().build();
    SwaggerModule.setup('docs', app, () => SwaggerModule.createDocument(app, config));
  }
}
