import { config as loadEnv } from 'dotenv';
import { resolve } from 'path';

loadEnv({ path: resolve(__dirname, '../../../.env') });

function req(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (v === undefined || v === '') throw new Error(`Missing required environment variable ${name}`);
  return v;
}

export const appConfig = () => {
  const env = process.env.NODE_ENV ?? 'development';
  const jwtSecret = req('JWT_SECRET');
  if (env === 'production' && (jwtSecret.length < 48 || jwtSecret.includes('change-me'))) {
    throw new Error('JWT_SECRET must be a strong secret in production');
  }
  return {
    env,
    isProd: env === 'production',
    port: Number(process.env.API_PORT ?? 4000),
    webOrigin: process.env.WEB_ORIGIN ?? 'http://localhost:3000',
    databaseUrl: req('DATABASE_URL'),
    redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',
    jwtSecret,
    accessTtl: Number(process.env.ACCESS_TOKEN_TTL_SECONDS ?? 900),
    refreshTtlDays: Number(process.env.REFRESH_TOKEN_TTL_DAYS ?? 7),
    runWorkerInApi: (process.env.RUN_WORKER_IN_API ?? 'true') === 'true',
    solcertain: {
      productionUrl: process.env.SOLCERTAIN_PRODUCTION_URL ?? 'https://api.solcertain.com/v1/partner/revshare/events',
      mockUrl: process.env.SOLCERTAIN_MOCK_URL ?? 'http://localhost:4100/v1/partner/revshare/events',
      allowProduction: process.env.SOLCERTAIN_ALLOW_PRODUCTION === 'true',
    },
    delivery: {
      sweepIntervalMs: Number(process.env.OUTBOX_SWEEP_INTERVAL_MS ?? 10_000),
      maxAttempts: Number(process.env.DELIVERY_MAX_ATTEMPTS ?? 12),
      baseDelayMs: Number(process.env.DELIVERY_BASE_DELAY_MS ?? 30_000),
      maxDelayMs: Number(process.env.DELIVERY_MAX_DELAY_MS ?? 6 * 3600_000),
      timeoutMs: Number(process.env.DELIVERY_TIMEOUT_MS ?? 15_000),
      leaseMs: 60_000,
    },
    storage: {
      s3Bucket: process.env.S3_BUCKET || null,
      s3Endpoint: process.env.S3_ENDPOINT,
      s3Region: process.env.S3_REGION ?? 'us-east-1',
      localDir: resolve(process.env.LOCAL_STORAGE_DIR ?? './storage'),
    },
  };
};

export type AppConfig = ReturnType<typeof appConfig>;
export const CONFIG = 'APP_CONFIG';
