import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { configureApp } from './bootstrap';
import { appConfig } from './config';
import { JsonLogger } from './common/logger';

async function main() {
  const cfg = appConfig();
  const app = await NestFactory.create<NestExpressApplication>(AppModule.forRoot(), { logger: new JsonLogger(), bodyParser: true });
  app.useBodyParser('json', { limit: '1mb' });
  configureApp(app, cfg);
  app.enableShutdownHooks();
  await app.listen(cfg.port);
  new JsonLogger().log({ msg: `SolarOS API listening on :${cfg.port}`, docs: `/api/docs`, workerInProcess: cfg.runWorkerInApi }, 'Bootstrap');
}
void main();
