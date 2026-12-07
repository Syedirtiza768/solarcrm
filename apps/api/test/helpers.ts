import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AddressInfo } from 'net';
import request from 'supertest';
import { DataSource } from 'typeorm';

export const TEST_PASSWORD = 'Test-password-2026!';

/** Spins up the real AppModule against the test database plus an in-process mock Solcertain endpoint. */
export async function bootstrapTestApp() {
  process.env.NODE_ENV = 'test';
  process.env.RUN_WORKER_IN_API = 'false';
  const url = process.env.TEST_DATABASE_URL ?? 'postgres://solaros:solaros@localhost:5432/solaros_test';
  process.env.DATABASE_URL = url;

  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const mock = require('../../mock-solcertain/server.js');
  await new Promise<void>((r) => mock.server.listen(0, '127.0.0.1', r));
  const port = (mock.server.address() as AddressInfo).port;
  process.env.SOLCERTAIN_MOCK_URL = `http://127.0.0.1:${port}/v1/partner/revshare/events`;
  process.env.DELIVERY_BASE_DELAY_MS = '1';
  process.env.DELIVERY_MAX_DELAY_MS = '5';
  process.env.DELIVERY_MAX_ATTEMPTS = '4';
  process.env.DELIVERY_TIMEOUT_MS = '1500';

  // reset schema & run migrations
  const { dataSourceOptions } = await import('@/database/data-source');
  const admin = new DataSource({ ...(dataSourceOptions(url) as any), migrationsRun: false });
  await admin.initialize();
  try {
    await admin.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await admin.runMigrations({ transaction: 'each' });
  } finally {
    await admin.destroy();
  }

  const { AppModule } = await import('@/app.module');
  const { configureApp } = await import('@/bootstrap');
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot({ databaseUrl: url, throttle: false })] }).compile();
  const app = moduleRef.createNestApplication();
  configureApp(app, { webOrigin: 'http://localhost:3000', isProd: false });
  await app.init();
  return { app, ds: app.get(DataSource), mock, mockPort: port };
}

/** Logged-in supertest agent with CSRF header handling. */
export async function login(app: INestApplication, email: string, password = TEST_PASSWORD) {
  const agent = request.agent(app.getHttpServer());
  const res = await agent.post('/api/v1/auth/login').send({ email, password });
  if (res.status !== 200) throw new Error(`login failed for ${email}: ${res.status} ${JSON.stringify(res.body)}`);
  const csrf = (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('sc_csrf='))!.split(';')[0].split('=')[1];
  const wrap = (m: 'post' | 'patch' | 'put' | 'delete') => (url: string) => agent[m](url).set('x-csrf-token', csrf);
  return { agent, get: (url: string) => agent.get(url), post: wrap('post'), patch: wrap('patch'), put: wrap('put'), del: wrap('delete'), csrf };
}

export const daysAgo = (n: number) => new Date(Date.now() - n * 86400_000).toISOString();
