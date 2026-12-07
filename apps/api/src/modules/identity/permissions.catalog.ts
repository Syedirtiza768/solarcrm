import type { DataScope } from '@/common/request-context';

export const PERMISSIONS: Record<string, string> = {
  'contacts.read': 'View contacts',
  'contacts.write': 'Create and edit contacts',
  'contacts.delete': 'Delete contacts',
  'contacts.import': 'Import contacts and leads from CSV',
  'contacts.export': 'Export contacts to CSV',
  'contacts.merge': 'Merge duplicate contacts',
  'contacts.assign': 'Bulk-assign contact owners',
  'consents.write': 'Record or revoke communication consent',
  'properties.read': 'View properties',
  'properties.write': 'Create and edit properties',
  'leads.read': 'View leads',
  'leads.write': 'Create and edit leads',
  'leads.assign': 'Assign leads to representatives',
  'leads.convert': 'Convert leads to opportunities',
  'deals.read': 'View opportunities',
  'deals.write': 'Create and edit opportunities',
  'deals.transition': 'Move opportunities between open stages',
  'deals.close_won': 'Mark opportunities Closed Won',
  'deals.reopen': 'Reopen closed or cancelled opportunities',
  'deals.cancel': 'Cancel closed opportunities',
  'deals.delete': 'Delete opportunities',
  'contracts.read': 'View contracts',
  'contracts.write': 'Create, sign and amend contracts',
  'projects.read': 'View solar projects',
  'projects.write': 'Update solar projects',
  'projects.confirm_installation': 'Confirm installation',
  'tasks.read': 'View tasks',
  'tasks.write': 'Create and update tasks',
  'appointments.read': 'View appointments',
  'appointments.write': 'Schedule and update appointments',
  'reports.read': 'View dashboards and reports',
  'reports.financial': 'View financial reports (contract value, cost, ROI)',
  'reconciliation.read': 'View partner reconciliation',
  'reconciliation.write': 'Record invoices, clawbacks and reconciliation status',
  'integrations.read': 'View integrations and delivery history',
  'integrations.manage': 'Configure, enable and disable integrations',
  'integrations.credentials': 'Set and rotate integration credentials',
  'integrations.events.retry': 'Retry, replay, revalidate and void integration events',
  'pipelines.manage': 'Configure pipelines and stages',
  'custom_fields.manage': 'Configure custom fields',
  'users.read': 'View users and teams',
  'users.manage': 'Invite, edit and disable users; manage teams and territories',
  'roles.manage': 'Assign roles and permissions',
  'settings.manage': 'Manage organization settings',
  'audit.read': 'View audit logs',
  'platform.admin': 'Platform administration across organizations',
};

const ALL = Object.keys(PERMISSIONS);
const READS = ALL.filter((p) => p.endsWith('.read') && !['integrations', 'reconciliation', 'audit'].includes(p.split('.')[0]));
const without = (list: string[], ...remove: string[]) => list.filter((p) => !remove.includes(p));

const SALES_CORE = [
  'contacts.read', 'contacts.write', 'consents.write', 'properties.read', 'properties.write',
  'leads.read', 'leads.write', 'leads.convert', 'deals.read', 'deals.write', 'deals.transition',
  'contracts.read', 'contracts.write', 'tasks.read', 'tasks.write', 'appointments.read', 'appointments.write', 'projects.read',
];

export interface RoleDefinition {
  key: string;
  name: string;
  description: string;
  dataScope: DataScope;
  permissions: string[];
}

export const SYSTEM_ROLES: RoleDefinition[] = [
  { key: 'platform_admin', name: 'Platform Administrator', description: 'Platform-level administration', dataScope: 'organization', permissions: ALL },
  { key: 'company_admin', name: 'Company Administrator', description: 'Company configuration', dataScope: 'organization', permissions: without(ALL, 'platform.admin') },
  {
    key: 'sales_manager', name: 'Sales Manager', description: 'Team and pipeline management', dataScope: 'team',
    permissions: [...SALES_CORE, 'contacts.export', 'contacts.merge', 'contacts.assign', 'contacts.import', 'leads.assign', 'deals.close_won',
      'deals.reopen', 'deals.cancel', 'reports.read', 'reports.financial', 'users.read'],
  },
  { key: 'sales_rep', name: 'Sales Representative', description: 'Lead conversion and sales', dataScope: 'own', permissions: [...SALES_CORE, 'deals.close_won'] },
  {
    key: 'appointment_setter', name: 'Appointment Setter', description: 'Lead qualification and scheduling', dataScope: 'own',
    permissions: without(SALES_CORE, 'contracts.write', 'leads.convert'),
  },
  {
    key: 'marketing_manager', name: 'Marketing Manager', description: 'Campaign and lead performance', dataScope: 'organization',
    permissions: ['contacts.read', 'contacts.export', 'contacts.import', 'leads.read', 'leads.write', 'leads.assign', 'properties.read', 'deals.read', 'reports.read', 'reports.financial', 'users.read'],
  },
  {
    key: 'operations_manager', name: 'Operations Manager', description: 'Solar project oversight', dataScope: 'organization',
    permissions: ['contacts.read', 'properties.read', 'properties.write', 'deals.read', 'deals.cancel', 'contracts.read', 'projects.read', 'projects.write',
      'projects.confirm_installation', 'tasks.read', 'tasks.write', 'appointments.read', 'appointments.write', 'reports.read', 'users.read'],
  },
  {
    key: 'project_coordinator', name: 'Project Coordinator', description: 'Post-sale project management', dataScope: 'organization',
    permissions: ['contacts.read', 'properties.read', 'properties.write', 'deals.read', 'contracts.read', 'projects.read', 'projects.write',
      'projects.confirm_installation', 'tasks.read', 'tasks.write', 'appointments.read', 'appointments.write'],
  },
  {
    key: 'finance_manager', name: 'Finance Manager', description: 'Revenue and partner reconciliation', dataScope: 'organization',
    permissions: ['contacts.read', 'deals.read', 'contracts.read', 'projects.read', 'reports.read', 'reports.financial', 'reconciliation.read', 'reconciliation.write', 'integrations.read'],
  },
  {
    key: 'integration_admin', name: 'Integration Administrator', description: 'APIs, webhooks and integrations', dataScope: 'organization',
    permissions: ['integrations.read', 'integrations.manage', 'integrations.credentials', 'integrations.events.retry', 'deals.read', 'contacts.read',
      'leads.read', 'reconciliation.read', 'audit.read', 'tasks.read', 'tasks.write'],
  },
  {
    key: 'support_rep', name: 'Support Representative', description: 'Customer communications', dataScope: 'organization',
    permissions: ['contacts.read', 'contacts.write', 'consents.write', 'properties.read', 'deals.read', 'projects.read', 'tasks.read', 'tasks.write', 'appointments.read', 'appointments.write'],
  },
  { key: 'read_only', name: 'Read-only User', description: 'Restricted reporting access', dataScope: 'organization', permissions: READS.filter((p) => p !== 'users.read') },
];

export const DATA_SCOPE_RANK: Record<DataScope, number> = { own: 0, team: 1, organization: 2 };
