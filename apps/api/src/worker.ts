import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './app.module';
import { JsonLogger } from './common/logger';

async function main() {
  const app = await NestFactory.createApplicationContext(WorkerModule.forRoot(), { logger: new JsonLogger() });
  app.enableShutdownHooks();
  await app.init();
  new JsonLogger().log({ msg: 'SolarOS integration worker started' }, 'Worker');
}
void main();
