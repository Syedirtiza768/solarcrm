import { INestApplication, ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppConfig } from './config';

/** Shared HTTP setup used by main.ts and the e2e/integration tests. */
export function configureApp(app: INestApplication, cfg: Pick<AppConfig, 'webOrigin' | 'isProd'>) {
  app.setGlobalPrefix('api/v1');
  // Number of reverse proxies in front of the API (nginx → Next.js → API = 2) so req.ip is the real client.
  (app as any).set?.('trust proxy', Number(process.env.TRUST_PROXY_HOPS ?? 1));
  app.use(helmet({ contentSecurityPolicy: cfg.isProd ? undefined : false, crossOriginResourcePolicy: { policy: 'same-site' } }));
  app.use(cookieParser());
  app.enableCors({ origin: cfg.webOrigin, credentials: true });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: false } }));
  const doc = SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle('SolarOS CRM API')
      .setDescription('Versioned REST API. Browser sessions use HTTP-only cookies + X-CSRF-Token; service integrations use scoped API keys.')
      .setVersion('1.0.0')
      .addBearerAuth()
      .addCookieAuth('sc_access')
      .build(),
  );
  SwaggerModule.setup('api/docs', app, doc, { jsonDocumentUrl: 'api/docs.json' });
  return app;
}
