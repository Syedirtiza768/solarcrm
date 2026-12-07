import { Module } from '@nestjs/common';
import { ActivitiesController } from './activities/activities.controller';
import { ActivitiesService } from './activities/activities.service';
import { ContactsController, SavedViewsController } from './contacts/contacts.controller';
import { ContactsService } from './contacts/contacts.service';
import { SavedViewsService } from './contacts/saved-views.service';
import { DealsController } from './deals/deals.controller';
import { DealsService } from './deals/deals.service';
import { AuthController } from './identity/auth.controller';
import { UsersController } from './identity/users.controller';
import { UsersService } from './identity/users.service';
import { IntegrationsController } from './integrations/integrations.controller';
import { IntegrationsService } from './integrations/integrations.service';
import { SolcertainPullController } from './integrations/providers/solcertain/solcertain-pull.controller';
import { AssignmentService } from './leads/assignment.service';
import { AttributionService } from './leads/attribution.service';
import { InboundLeadsController } from './leads/inbound-leads.controller';
import { LeadIntakeService } from './leads/lead-intake.service';
import { LeadsController } from './leads/leads.controller';
import { LeadsService } from './leads/leads.service';
import { PlatformController } from './organizations/platform.controllers';
import { PipelinesController } from './pipelines/pipelines.controller';
import { PipelinesService } from './pipelines/pipelines.service';
import { ProjectsController } from './projects/projects.controller';
import { ProjectsService } from './projects/projects.service';
import { PropertiesController } from './properties/properties.controller';
import { PropertiesService } from './properties/properties.service';
import { ReportingController } from './reporting/reporting.controller';
import { ReportingService } from './reporting/reporting.service';
import { RevenueController } from './revenue/revenue.controller';
import { RevenueService } from './revenue/revenue.service';

/* Bounded contexts. Each module owns its controllers/services; cross-context calls go through exported services. */

@Module({ controllers: [AuthController, UsersController], providers: [UsersService], exports: [UsersService] })
export class IdentityModule {}

@Module({ controllers: [PlatformController] })
export class PlatformModule {}

@Module({ controllers: [ContactsController, SavedViewsController], providers: [ContactsService, SavedViewsService], exports: [ContactsService] })
export class ContactsModule {}

@Module({ controllers: [PropertiesController], providers: [PropertiesService], exports: [PropertiesService] })
export class PropertiesModule {}

@Module({ controllers: [PipelinesController], providers: [PipelinesService], exports: [PipelinesService] })
export class PipelinesModule {}

@Module({
  imports: [ContactsModule, PropertiesModule],
  controllers: [LeadsController, InboundLeadsController],
  providers: [LeadsService, LeadIntakeService, AssignmentService, AttributionService],
  exports: [LeadsService, LeadIntakeService, AttributionService],
})
export class LeadsModule {}

@Module({ imports: [LeadsModule, PipelinesModule], controllers: [DealsController], providers: [DealsService], exports: [DealsService] })
export class DealsModule {}

@Module({ controllers: [ProjectsController], providers: [ProjectsService], exports: [ProjectsService] })
export class ProjectsModule {}

@Module({ controllers: [ActivitiesController], providers: [ActivitiesService], exports: [ActivitiesService] })
export class ActivitiesModule {}

@Module({ controllers: [IntegrationsController, SolcertainPullController], providers: [IntegrationsService], exports: [IntegrationsService] })
export class IntegrationsModule {}

@Module({ controllers: [RevenueController], providers: [RevenueService], exports: [RevenueService] })
export class RevenueModule {}

@Module({ controllers: [ReportingController], providers: [ReportingService] })
export class ReportingModule {}

export const DOMAIN_MODULES = [
  IdentityModule, PlatformModule, ContactsModule, PropertiesModule, PipelinesModule, LeadsModule, DealsModule,
  ProjectsModule, ActivitiesModule, IntegrationsModule, RevenueModule, ReportingModule,
];
