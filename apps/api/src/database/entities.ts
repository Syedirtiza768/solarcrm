import { Organization, OrganizationSettings } from '@/modules/organizations/organization.entity';
import { OrgUnit } from '@/modules/organizations/org-unit.entity';
import { ApiKey, Permission, Role, Team, Territory, User, UserSession } from '@/modules/identity/identity.entities';
import { Contact, ContactConsent, ContactMethod, ContactProperty, SavedView } from '@/modules/contacts/contact.entities';
import { Property } from '@/modules/properties/property.entity';
import { AttributionRecord, ExternalLeadReference, Lead, LeadAssignment, LeadProvider, LeadSource } from '@/modules/leads/lead.entities';
import { Pipeline, PipelineStage } from '@/modules/pipelines/pipeline.entities';
import { Contract, ContractDocument, Deal, DealOwner, DealStageHistory } from '@/modules/deals/deal.entities';
import { ProjectMilestone, ProjectStage, ProjectStageHistory, SolarProject } from '@/modules/projects/project.entities';
import { Activity, Appointment, Attachment, CustomFieldDefinition, Note, Tag, Task } from '@/modules/activities/activity.entities';
import {
  DeadLetterEvent, EventOutbox, IdempotencyKey, IntegrationConnection, IntegrationCredential, IntegrationDeliveryAttempt,
  IntegrationEvent, IntegrationFieldMapping, IntegrationInboundLog, IntegrationProvider,
} from '@/modules/integrations/integration.entities';
import { PartnerAgreement, ReconciliationRecord, RevenueShareRecord } from '@/modules/revenue/revenue.entities';
import { AuditLog } from '@/modules/audit/audit-log.entity';
import { Notification } from '@/modules/notifications/notification.entity';

export const ENTITIES = [
  Organization, OrganizationSettings, OrgUnit,
  Permission, Role, Team, Territory, User, UserSession, ApiKey,
  Contact, ContactMethod, ContactConsent, ContactProperty, SavedView, Property,
  LeadProvider, LeadSource, Lead, ExternalLeadReference, LeadAssignment, AttributionRecord,
  Pipeline, PipelineStage, Deal, DealStageHistory, DealOwner, Contract, ContractDocument,
  ProjectStage, SolarProject, ProjectStageHistory, ProjectMilestone,
  Activity, Note, Task, Appointment, Attachment, Tag, CustomFieldDefinition,
  IntegrationProvider, IntegrationConnection, IntegrationCredential, IntegrationEvent, IntegrationDeliveryAttempt,
  IntegrationFieldMapping, IntegrationInboundLog, EventOutbox, DeadLetterEvent, IdempotencyKey,
  PartnerAgreement, RevenueShareRecord, ReconciliationRecord,
  AuditLog, Notification,
];
