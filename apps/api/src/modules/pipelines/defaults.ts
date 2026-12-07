import type { StageRequirements, StageSemantic } from './pipeline.entities';
import type { ProjectSemantic } from '@/modules/projects/project.entities';

export interface StageDef {
  key: string;
  name: string;
  probability: number;
  semantic: StageSemantic;
  color: string;
  isOutcome?: boolean;
  requirements?: StageRequirements;
}

/** Default residential solar sales pipeline (stable keys; names/colors/probabilities are editable). */
export const DEFAULT_SALES_STAGES: StageDef[] = [
  { key: 'new_lead', name: 'New Lead', probability: 5, semantic: 'open', color: '#94a3b8' },
  { key: 'assigned', name: 'Assigned', probability: 5, semantic: 'open', color: '#94a3b8' },
  { key: 'contact_attempted', name: 'Contact Attempted', probability: 5, semantic: 'open', color: '#a1a1aa' },
  { key: 'contacted', name: 'Contacted', probability: 10, semantic: 'open', color: '#60a5fa' },
  { key: 'qualified', name: 'Qualified', probability: 20, semantic: 'open', color: '#3b82f6' },
  { key: 'appointment_scheduled', name: 'Appointment Scheduled', probability: 30, semantic: 'open', color: '#6366f1' },
  { key: 'appointment_confirmed', name: 'Appointment Confirmed', probability: 35, semantic: 'open', color: '#6366f1' },
  { key: 'appointment_completed', name: 'Appointment Completed', probability: 40, semantic: 'open', color: '#8b5cf6' },
  { key: 'solar_assessment', name: 'Solar Assessment', probability: 50, semantic: 'open', color: '#a855f7', requirements: { requiresProperty: true } },
  { key: 'proposal_presented', name: 'Proposal Presented', probability: 60, semantic: 'open', color: '#d946ef', requirements: { requiresProperty: true } },
  { key: 'negotiation', name: 'Negotiation', probability: 70, semantic: 'open', color: '#ec4899' },
  { key: 'financing_pending', name: 'Financing Pending', probability: 80, semantic: 'open', color: '#f59e0b' },
  { key: 'contract_pending', name: 'Contract Pending', probability: 90, semantic: 'open', color: '#f97316' },
  { key: 'closed_won', name: 'Closed Won', probability: 100, semantic: 'closed_won', color: '#16a34a', requirements: { requiresSignedContract: true, requiresProperty: true } },
  { key: 'unresponsive', name: 'Unresponsive', probability: 0, semantic: 'unresponsive', color: '#71717a', isOutcome: true },
  { key: 'not_qualified', name: 'Not Qualified', probability: 0, semantic: 'not_qualified', color: '#71717a', isOutcome: true },
  { key: 'nurture', name: 'Nurture', probability: 5, semantic: 'nurture', color: '#0ea5e9', isOutcome: true },
  { key: 'appointment_no_show', name: 'Appointment No-show', probability: 10, semantic: 'no_show', color: '#eab308', isOutcome: true },
  { key: 'closed_lost', name: 'Closed Lost', probability: 0, semantic: 'closed_lost', color: '#dc2626', isOutcome: true },
  { key: 'cancelled', name: 'Cancelled', probability: 0, semantic: 'cancelled', color: '#991b1b', isOutcome: true },
];

export interface ProjectStageDef {
  key: string;
  name: string;
  semantic: ProjectSemantic;
  color: string;
  isOptional?: boolean;
}

export const DEFAULT_PROJECT_STAGES: ProjectStageDef[] = [
  { key: 'contract_review', name: 'Contract Review', semantic: 'active', color: '#94a3b8' },
  { key: 'site_survey_scheduled', name: 'Site Survey Scheduled', semantic: 'active', color: '#60a5fa' },
  { key: 'site_survey_completed', name: 'Site Survey Completed', semantic: 'active', color: '#3b82f6' },
  { key: 'engineering_design', name: 'Engineering and Design', semantic: 'active', color: '#6366f1' },
  { key: 'design_approved', name: 'Design Approved', semantic: 'active', color: '#8b5cf6' },
  { key: 'permitting', name: 'Permitting', semantic: 'active', color: '#a855f7' },
  { key: 'utility_interconnection', name: 'Utility Interconnection Application', semantic: 'active', color: '#d946ef' },
  { key: 'hoa_approval', name: 'HOA Approval', semantic: 'active', color: '#ec4899', isOptional: true },
  { key: 'ready_for_installation', name: 'Ready for Installation', semantic: 'active', color: '#f59e0b' },
  { key: 'installation_scheduled', name: 'Installation Scheduled', semantic: 'active', color: '#f97316' },
  { key: 'installed', name: 'Installed', semantic: 'installed', color: '#22c55e' },
  { key: 'inspection', name: 'Inspection', semantic: 'installed', color: '#16a34a' },
  { key: 'permission_to_operate', name: 'Permission to Operate', semantic: 'pto', color: '#15803d' },
  { key: 'project_completed', name: 'Project Completed', semantic: 'completed', color: '#166534' },
  { key: 'cancelled', name: 'Cancelled', semantic: 'cancelled', color: '#991b1b' },
];

/** Semantics that a sales user can move a deal into with deals.transition alone. */
export const FREELY_REACHABLE: StageSemantic[] = ['open', 'nurture', 'unresponsive', 'not_qualified', 'no_show', 'closed_lost'];
