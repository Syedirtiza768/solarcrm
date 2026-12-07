import 'reflect-metadata';
import { config } from 'dotenv';
import { resolve } from 'path';
import { DataSource, DataSourceOptions } from 'typeorm';
import { SnakeNamingStrategy } from '@/common/naming.strategy';
import { ENTITIES } from './entities';

config({ path: resolve(__dirname, '../../../../.env') });

export function dataSourceOptions(url = process.env.DATABASE_URL): DataSourceOptions {
  return {
    type: 'postgres',
    url,
    entities: ENTITIES,
    migrations: [resolve(__dirname, 'migrations/*.{ts,js}')],
    namingStrategy: new SnakeNamingStrategy(),
    synchronize: false,
    migrationsRun: false,
    logging: process.env.TYPEORM_LOGGING === 'true',
    extra: { max: Number(process.env.DB_POOL_MAX ?? 20) },
  };
}

export default new DataSource(dataSourceOptions());
