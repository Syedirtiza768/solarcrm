import { DynamicModule, Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AllExceptionsFilter } from './common/errors';
import { CoreModule } from './core.module';
import { DOMAIN_MODULES } from './modules/domain.modules';
import { AuthGuard, CsrfGuard, PermissionsGuard } from './modules/identity/guards';

@Module({})
export class AppModule {
  static forRoot(opts: { databaseUrl?: string; throttle?: boolean } = {}): DynamicModule {
    return {
      module: AppModule,
      imports: [
        CoreModule.forRoot({ workerMode: false, databaseUrl: opts.databaseUrl }),
        ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: opts.throttle === false ? 100_000 : 300 }]),
        ...DOMAIN_MODULES,
      ],
      providers: [
        { provide: APP_GUARD, useClass: ThrottlerGuard },
        { provide: APP_GUARD, useClass: AuthGuard },
        { provide: APP_GUARD, useClass: CsrfGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
        { provide: APP_FILTER, useClass: AllExceptionsFilter },
      ],
    };
  }
}

/** Background worker: integration delivery only (no HTTP). */
@Module({})
export class WorkerModule {
  static forRoot(): DynamicModule {
    return { module: WorkerModule, imports: [CoreModule.forRoot({ workerMode: true })] };
  }
}
