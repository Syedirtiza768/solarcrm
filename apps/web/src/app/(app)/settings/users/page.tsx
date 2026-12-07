'use client';

import { useQuery } from '@tanstack/react-query';
import { Plus, Shield } from 'lucide-react';
import { Suspense, useState } from 'react';
import { DataTable, type Column } from '@/components/ui/data-table';
import { PageHeader, Tabs, TabPanel } from '@/components/ui/layout';
import { Dialog } from '@/components/ui/overlays';
import { Avatar, Badge, Button, Card, Field, Input, Select } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { relative, titleCase } from '@/lib/format';
import { useAction, useTeams, useTerritories, useUrlState } from '@/lib/hooks';
import { useCan } from '@/lib/session';

function UsersPage() {
  const can = useCan();
  const [f, set] = useUrlState({ tab: 'users' });
  const users = useQuery({ queryKey: ['users'], queryFn: () => api<any[]>('/users') });
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => api<any[]>('/roles') });
  const { data: teams, refetch: refetchTeams } = useTeams();
  const { data: territories, refetch: refetchTerritories } = useTerritories();
  const [editing, setEditing] = useState<any>(null);
  const [teamEdit, setTeamEdit] = useState<any>(null);
  const [terrEdit, setTerrEdit] = useState<any>(null);
  const [roleEdit, setRoleEdit] = useState<any>(null);

  const columns: Column<any>[] = [
    { key: 'name', header: 'Name', cell: (u) => <span className="flex items-center gap-2"><Avatar name={u.fullName} />{u.fullName}</span> },
    { key: 'email', header: 'Email', cell: (u) => <span className="text-ink-2">{u.email}</span> },
    { key: 'roles', header: 'Roles', cell: (u) => <span className="flex flex-wrap gap-1">{u.roles.map((r: any) => <Badge key={r.key} tone="outline">{r.name}</Badge>)}</span> },
    { key: 'team', header: 'Team', cell: (u) => u.team?.name ?? '—' },
    { key: 'territory', header: 'Territory', cell: (u) => u.territory?.name ?? '—' },
    { key: 'leads', header: 'Receives leads', cell: (u) => (u.receivesLeads ? <Badge tone="ok">Yes</Badge> : '—') },
    { key: 'mfa', header: 'MFA', cell: (u) => (u.mfaEnabled ? <Badge tone="ok">On</Badge> : <span className="text-ink-4">Off</span>) },
    { key: 'status', header: 'Status', cell: (u) => <Badge tone={u.status === 'active' ? 'ok' : 'outline'}>{titleCase(u.status)}</Badge> },
    { key: 'login', header: 'Last sign-in', align: 'right', cell: (u) => <span className="text-ink-3">{relative(u.lastLoginAt)}</span> },
  ];
  return (
    <>
      <PageHeader title="Users & teams" actions={can('users.manage') && f.tab === 'users' && <Button variant="primary" icon={<Plus className="size-3.5" />} onClick={() => setEditing({})}>Add user</Button>} />
      <Tabs value={f.tab} onValueChange={(tab) => set({ tab })} tabs={[{ value: 'users', label: 'Users', count: users.data?.length }, { value: 'teams', label: 'Teams & territories' }, { value: 'roles', label: 'Roles & permissions' }]}>
        <TabPanel value="users" className="flex flex-col">
          <DataTable columns={columns} rows={users.data} loading={users.isLoading} onRowClick={can('users.manage') ? (u) => setEditing(u) : undefined} />
        </TabPanel>
        <TabPanel value="teams" className="grid gap-4 p-5 lg:grid-cols-2">
          <Card title="Teams" padded={false} action={can('users.manage') && <Button size="xs" onClick={() => setTeamEdit({})}>Add team</Button>}>
            {teams?.map((t) => (
              <button key={t.id} disabled={!can('users.manage')} onClick={() => setTeamEdit(t)} className="flex w-full items-center justify-between border-b border-line px-3.5 py-2 text-left text-sm last:border-0 hover:bg-subtle">
                <span>{t.name}</span><span className="text-xs text-ink-3">{t.memberCount} members</span>
              </button>
            ))}
          </Card>
          <Card title="Service territories" padded={false} action={can('users.manage') && <Button size="xs" onClick={() => setTerrEdit({ states: [], zipPrefixes: [] })}>Add territory</Button>}>
            {territories?.map((t) => (
              <button key={t.id} disabled={!can('users.manage')} onClick={() => setTerrEdit(t)} className="flex w-full items-center justify-between border-b border-line px-3.5 py-2 text-left text-sm last:border-0 hover:bg-subtle">
                <span>{t.name}</span><span className="text-xs text-ink-3">{t.states.join(', ')}{t.zipPrefixes.length ? ` · ZIP ${t.zipPrefixes.join(', ')}` : ''}{t.teamId ? ` · ${teams?.find((x) => x.id === t.teamId)?.name ?? ''}` : ''}</span>
              </button>
            ))}
          </Card>
        </TabPanel>
        <TabPanel value="roles" className="p-5">
          <Card padded={false}>
            {roles.data?.map((r) => (
              <div key={r.id} className="flex items-center justify-between border-b border-line px-3.5 py-2.5 last:border-0">
                <div>
                  <div className="text-sm font-medium">{r.name}</div>
                  <div className="text-xs text-ink-3">{r.description} · scope: {r.dataScope} · {r.permissions.length} permissions</div>
                </div>
                {can('roles.manage') && r.key !== 'platform_admin' && <Button size="xs" icon={<Shield className="size-3" />} onClick={() => setRoleEdit(r)}>Permissions</Button>}
              </div>
            ))}
          </Card>
        </TabPanel>
      </Tabs>
      {editing && <UserDialog user={editing} roles={roles.data ?? []} teams={teams ?? []} territories={territories ?? []} onClose={() => setEditing(null)} onSaved={() => { void users.refetch(); setEditing(null); }} />}
      {teamEdit && <TeamDialog team={teamEdit} users={users.data ?? []} onClose={() => setTeamEdit(null)} onSaved={() => { void refetchTeams(); setTeamEdit(null); }} />}
      {terrEdit && <TerritoryDialog t={terrEdit} teams={teams ?? []} onClose={() => setTerrEdit(null)} onSaved={() => { void refetchTerritories(); setTerrEdit(null); }} />}
      {roleEdit && <RoleDialog role={roleEdit} onClose={() => setRoleEdit(null)} onSaved={() => { void roles.refetch(); setRoleEdit(null); }} />}
    </>
  );
}

function UserDialog({ user, roles, teams, territories, onClose, onSaved }: any) {
  const can = useCan();
  const isNew = !user.id;
  const [v, setV] = useState<any>({ email: user.email ?? '', firstName: user.firstName ?? '', lastName: user.lastName ?? '', roleKeys: user.roles?.map((r: any) => r.key) ?? ['sales_rep'], teamId: user.team?.id ?? '', territoryId: user.territory?.id ?? '', receivesLeads: user.receivesLeads ?? false, status: user.status ?? 'active', password: '' });
  const save = useAction(
    () => isNew
      ? api('/users', { body: { ...v, teamId: v.teamId || undefined, territoryId: v.territoryId || undefined, status: undefined } })
      : api(`/users/${user.id}`, { method: 'PATCH', body: { firstName: v.firstName, lastName: v.lastName, teamId: v.teamId || null, territoryId: v.territoryId || null, receivesLeads: v.receivesLeads, status: v.status, ...(can('roles.manage') ? { roleKeys: v.roleKeys } : {}), ...(v.password ? { password: v.password } : {}) } }),
    { success: isNew ? 'User created' : 'User updated', onSuccess: onSaved },
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={isNew ? 'Add user' : `Edit ${user.fullName}`} width="max-w-xl" footer={<Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>{isNew ? 'Create user' : 'Save'}</Button>}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="First name"><Input value={v.firstName} onChange={(e) => setV({ ...v, firstName: e.target.value })} /></Field>
        <Field label="Last name"><Input value={v.lastName} onChange={(e) => setV({ ...v, lastName: e.target.value })} /></Field>
        <Field label="Email" className="col-span-2"><Input type="email" disabled={!isNew} value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} /></Field>
        <Field label="Team"><Select value={v.teamId} onChange={(e) => setV({ ...v, teamId: e.target.value })}><option value="">—</option>{teams.map((t: any) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select></Field>
        <Field label="Territory"><Select value={v.territoryId} onChange={(e) => setV({ ...v, territoryId: e.target.value })}><option value="">—</option>{territories.map((t: any) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select></Field>
        <Field label="Roles" className="col-span-2" hint={!can('roles.manage') && !isNew ? 'roles.manage permission required to change roles' : 'Effective permissions are the union of roles; the widest data scope applies.'}>
          <div className="grid grid-cols-2 gap-1 rounded-md border border-line p-2">
            {roles.filter((r: any) => r.key !== 'platform_admin').map((r: any) => (
              <label key={r.key} className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="accent-ink" disabled={!isNew && !can('roles.manage')} checked={v.roleKeys.includes(r.key)} onChange={(e) => setV({ ...v, roleKeys: e.target.checked ? [...v.roleKeys, r.key] : v.roleKeys.filter((k: string) => k !== r.key) })} />
                {r.name}
              </label>
            ))}
          </div>
        </Field>
        <label className="col-span-2 flex items-center gap-2 text-sm"><input type="checkbox" className="accent-ink" checked={v.receivesLeads} onChange={(e) => setV({ ...v, receivesLeads: e.target.checked })} /> Include in automatic lead distribution</label>
        {!isNew && <Field label="Status"><Select value={v.status} onChange={(e) => setV({ ...v, status: e.target.value })}><option value="active">Active</option><option value="disabled">Disabled (revokes sessions)</option></Select></Field>}
        <Field label={isNew ? 'Temporary password' : 'Reset password'} hint="Minimum 12 characters" className={isNew ? 'col-span-2' : ''}><Input type="password" autoComplete="new-password" value={v.password} onChange={(e) => setV({ ...v, password: e.target.value })} /></Field>
      </div>
    </Dialog>
  );
}

function TeamDialog({ team, users, onClose, onSaved }: any) {
  const [name, setName] = useState(team.name ?? '');
  const [managerId, setManager] = useState(team.managerId ?? '');
  const save = useAction(() => api(team.id ? `/teams/${team.id}` : '/teams', { method: team.id ? 'PATCH' : 'POST', body: { name, managerId: managerId || null } }), { success: 'Team saved', onSuccess: onSaved });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={team.id ? 'Edit team' : 'Add team'} footer={<Button variant="primary" disabled={!name} loading={save.isPending} onClick={() => save.mutate()}>Save</Button>}>
      <div className="flex flex-col gap-3">
        <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Manager"><Select value={managerId} onChange={(e) => setManager(e.target.value)}><option value="">—</option>{users.map((u: any) => <option key={u.id} value={u.id}>{u.fullName}</option>)}</Select></Field>
      </div>
    </Dialog>
  );
}

function TerritoryDialog({ t, teams, onClose, onSaved }: any) {
  const [v, setV] = useState({ name: t.name ?? '', states: (t.states ?? []).join(', '), zipPrefixes: (t.zipPrefixes ?? []).join(', '), teamId: t.teamId ?? '' });
  const split = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);
  const save = useAction(() => api(t.id ? `/territories/${t.id}` : '/territories', { method: t.id ? 'PATCH' : 'POST', body: { name: v.name, states: split(v.states), zipPrefixes: split(v.zipPrefixes), teamId: v.teamId || null } }), { success: 'Territory saved', onSuccess: onSaved });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t.id ? 'Edit territory' : 'Add territory'} description="New properties are matched by longest ZIP prefix, then by state." footer={<Button variant="primary" disabled={!v.name} loading={save.isPending} onClick={() => save.mutate()}>Save</Button>}>
      <div className="flex flex-col gap-3">
        <Field label="Name"><Input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></Field>
        <Field label="States" hint="Comma-separated, e.g. FL, GA"><Input value={v.states} onChange={(e) => setV({ ...v, states: e.target.value })} /></Field>
        <Field label="ZIP prefixes" hint="Comma-separated, e.g. 326, 32607"><Input value={v.zipPrefixes} onChange={(e) => setV({ ...v, zipPrefixes: e.target.value })} /></Field>
        <Field label="Team (for team-based distribution)"><Select value={v.teamId} onChange={(e) => setV({ ...v, teamId: e.target.value })}><option value="">—</option>{teams.map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select></Field>
      </div>
    </Dialog>
  );
}

function RoleDialog({ role, onClose, onSaved }: any) {
  const { data: catalog } = useQuery({ queryKey: ['permissions'], queryFn: () => api<any[]>('/permissions') });
  const [perms, setPerms] = useState<Set<string>>(new Set(role.permissions));
  const save = useAction(() => api(`/roles/${role.id}/permissions`, { method: 'PUT', body: { permissions: [...perms] } }), { success: 'Permissions updated (applies within 30 seconds)', onSuccess: onSaved });
  const modules = [...new Set(catalog?.map((p) => p.module))];
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`${role.name} permissions`} width="max-w-3xl" footer={<Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>Save permissions</Button>}>
      <div className="grid grid-cols-2 gap-x-6 gap-y-3">
        {modules.filter((m) => m !== 'platform').map((m) => (
          <div key={m}>
            <div className="mb-1 text-2xs font-semibold uppercase tracking-wider text-ink-4">{titleCase(m)}</div>
            {catalog?.filter((p) => p.module === m).map((p) => (
              <label key={p.key} className="flex items-start gap-2 py-0.5 text-sm">
                <input type="checkbox" className="mt-0.5 accent-ink" checked={perms.has(p.key)} onChange={(e) => { const n = new Set(perms); e.target.checked ? n.add(p.key) : n.delete(p.key); setPerms(n); }} />
                <span>{p.description} <span className="font-mono text-2xs text-ink-4">{p.key}</span></span>
              </label>
            ))}
          </div>
        ))}
      </div>
    </Dialog>
  );
}

export default function Page() {
  return <Suspense><UsersPage /></Suspense>;
}
