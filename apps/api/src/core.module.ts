import { DynamicModule, Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { TypeOrmModule } from '@nestjs/typeorm';
import { appConfig, CONFIG } from './config';
import { SecretBox } from './common/crypto';
import { dataSourceOptions } from './database/data-source';
import { ActivitiesTimelineProviders } from './modules/activities/providers';
import { AuditService } from './modules/audit/audit.service';
import { AuthService } from './modules/identity/auth.service';
import { DeliveryQueue } from './modules/integrations/delivery.queue';
import { DeliveryService } from './modules/integrations/delivery.service';
import { DeliveryWorker, WORKER_MODE } from './modules/integrations/delivery.worker';
import { DomainEventsService } from './modules/integrations/domain-events.service';
import { IntegrationAlertsService } from './modules/integrations/integration-alerts.service';
import { PROVIDER_ADAPTERS } from './modules/integrations/provider-adapter';
import { SolcertainAdapter } from './modules/integrations/providers/solcertain/solcertain.adapter';
import { NotificationsService } from './modules/notifications/notifications.service';
import { RealtimeService } from './modules/notifications/realtime.service';

/**
 * Cross-cutting infrastructure shared by every bounded context: configuration, persistence,
 * crypto, audit, notifications, timeline, the domain-event outbox and the integration engine.
 */
@Global()
@Module({})
export class CoreModule {
  static forRoot(opts: { workerMode: boolean; databaseUrl?: string }): DynamicModule {
    const cfg = appConfig();
    const shared = [
      { provide: CONFIG, useValue: cfg },
      { provide: SecretBox, useFactory: () => SecretBox.fromEnv() },
      { provide: WORKER_MODE, useValue: opts.workerMode },
      AuditService,
      RealtimeService,
      NotificationsService,
      ...ActivitiesTimelineProviders,
      IntegrationAlertsService,
      DeliveryQueue,
      SolcertainAdapter,
      { provide: PROVIDER_ADAPTERS, useFactory: (s: SolcertainAdapter) => [s], inject: [SolcertainAdapter] },
      DomainEventsService,
      DeliveryService,
      DeliveryWorker,
      AuthService,
    ];
    return {
      module: CoreModule,
      imports: [
        TypeOrmModule.forRoot({ ...dataSourceOptions(opts.databaseUrl ?? cfg.databaseUrl) }),
        JwtModule.register({ secret: cfg.jwtSecret, signOptions: { algorithm: 'HS256', issuer: 'solaros' }, verifyOptions: { algorithms: ['HS256'], issuer: 'solaros' } }),
      ],
      providers: shared,
      exports: [...shared.map((p: any) => p.provide ?? p), JwtModule, TypeOrmModule],
    };
  }
}
