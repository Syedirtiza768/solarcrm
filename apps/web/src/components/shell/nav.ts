import {
  BarChart3, Building2, CalendarDays, ClipboardCheck, FileSignature, FolderKanban, Gauge, Home, KanbanSquare, Layers, ListChecks, Plug, Receipt,
  ScrollText, Settings, Shapes, UserRound, Users, Zap, type LucideIcon,
} from 'lucide-react';

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  permission?: string;
  shortcut?: string;
}

/** Only modules that are functional in this release are listed. */
export const NAV: Array<{ section: string; items: NavItem[] }> = [
  {
    section: 'Workspace',
    items: [
      { href: '/', label: 'Overview', icon: Gauge, permission: 'reports.read', shortcut: 'g h' },
      { href: '/contacts', label: 'Contacts', icon: UserRound, permission: 'contacts.read', shortcut: 'g c' },
      { href: '/leads', label: 'Leads', icon: Zap, permission: 'leads.read', shortcut: 'g l' },
      { href: '/opportunities', label: 'Opportunities', icon: KanbanSquare, permission: 'deals.read', shortcut: 'g o' },
      { href: '/properties', label: 'Properties', icon: Home, permission: 'properties.read' },
      { href: '/tasks', label: 'Tasks', icon: ListChecks, permission: 'tasks.read', shortcut: 'g t' },
      { href: '/calendar', label: 'Calendar', icon: CalendarDays, permission: 'appointments.read' },
    ],
  },
  {
    section: 'Solar Operations',
    items: [
      { href: '/projects', label: 'Projects', icon: FolderKanban, permission: 'projects.read', shortcut: 'g p' },
      { href: '/contracts', label: 'Contracts', icon: FileSignature, permission: 'contracts.read' },
    ],
  },
  {
    section: 'Intelligence',
    items: [
      { href: '/analytics', label: 'Analytics', icon: BarChart3, permission: 'reports.read' },
      { href: '/reconciliation', label: 'Reconciliation', icon: Receipt, permission: 'reconciliation.read' },
    ],
  },
  {
    section: 'Administration',
    items: [
      { href: '/settings/users', label: 'Users & Teams', icon: Users, permission: 'users.read' },
      { href: '/settings/pipelines', label: 'Pipelines', icon: Layers, permission: 'pipelines.manage' },
      { href: '/settings/custom-fields', label: 'Custom Fields', icon: Shapes, permission: 'custom_fields.manage' },
      { href: '/settings/integrations', label: 'Integrations', icon: Plug, permission: 'integrations.read' },
      { href: '/settings/organization', label: 'Settings', icon: Settings, permission: 'settings.manage' },
      { href: '/settings/audit', label: 'Audit Logs', icon: ScrollText, permission: 'audit.read' },
    ],
  },
];

export const ICONS = { Building2, ClipboardCheck };
