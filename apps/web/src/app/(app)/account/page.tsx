'use client';

import { useState } from 'react';
import { PageHeader } from '@/components/ui/layout';
import { Badge, Banner, Button, Card, DefList, Field, Input } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { useAction } from '@/lib/hooks';
import { useSession } from '@/lib/session';

export default function AccountPage() {
  const { me } = useSession();
  const [pw, setPw] = useState({ currentPassword: '', newPassword: '' });
  const [setup, setSetup] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [code, setCode] = useState('');
  const [disablePw, setDisablePw] = useState('');
  const change = useAction(() => api('/auth/password', { body: pw }), { success: 'Password changed — other sessions were signed out', onSuccess: () => setPw({ currentPassword: '', newPassword: '' }) });
  const begin = useAction(() => api<any>('/auth/mfa/setup', { method: 'POST' }), { onSuccess: setSetup });
  const confirm = useAction(() => api('/auth/mfa/confirm', { body: { code } }), { success: 'Two-factor authentication enabled', invalidate: [['me']], onSuccess: () => setSetup(null) });
  const disable = useAction(() => api('/auth/mfa/disable', { body: { password: disablePw } }), { success: 'Two-factor authentication disabled', invalidate: [['me']] });
  return (
    <>
      <PageHeader title="Account & security" />
      <div className="grid flex-1 content-start gap-4 overflow-y-auto p-5 xl:grid-cols-2">
        <Card title="Profile">
          <DefList items={[['Name', `${me.firstName} ${me.lastName}`], ['Email', me.email], ['Organization', me.organization.name], ['Roles', me.roles.map((r) => r.name).join(', ')], ['Record visibility', me.dataScope === 'organization' ? 'Entire organization' : me.dataScope === 'team' ? 'My team' : 'Records I own'], ['Team', me.team?.name]]} />
        </Card>
        <Card title="Password">
          <div className="flex flex-col gap-3">
            <Field label="Current password"><Input type="password" autoComplete="current-password" value={pw.currentPassword} onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })} /></Field>
            <Field label="New password" hint="At least 12 characters"><Input type="password" autoComplete="new-password" value={pw.newPassword} onChange={(e) => setPw({ ...pw, newPassword: e.target.value })} /></Field>
            <div><Button variant="primary" disabled={pw.newPassword.length < 12 || !pw.currentPassword} loading={change.isPending} onClick={() => change.mutate()}>Change password</Button></div>
          </div>
        </Card>
        <Card title={<span className="flex items-center gap-2">Two-factor authentication {me.mfaEnabled ? <Badge tone="ok">On</Badge> : <Badge tone="outline">Off</Badge>}</span>}>
          {me.mfaEnabled ? (
            <div className="flex items-end gap-2">
              <Field label="Confirm password to disable" className="flex-1"><Input type="password" value={disablePw} onChange={(e) => setDisablePw(e.target.value)} /></Field>
              <Button variant="danger" disabled={!disablePw} loading={disable.isPending} onClick={() => disable.mutate()}>Disable</Button>
            </div>
          ) : !setup ? (
            <div className="flex flex-col gap-2 text-sm text-ink-2">
              <p>Protect your account with a time-based code from an authenticator app.</p>
              <div><Button variant="primary" loading={begin.isPending} onClick={() => begin.mutate()}>Set up authenticator</Button></div>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <Banner tone="info" title="Add this key to your authenticator app">
                <div className="mt-1 break-all font-mono text-xs">{setup.secret}</div>
                <div className="mt-1 text-xs">Or use the setup link: <span className="break-all font-mono">{setup.otpauthUrl}</span></div>
              </Banner>
              <div className="flex items-end gap-2">
                <Field label="6-digit code" className="flex-1"><Input inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} className="font-mono tracking-widest" /></Field>
                <Button variant="primary" disabled={code.length !== 6} loading={confirm.isPending} onClick={() => confirm.mutate()}>Verify & enable</Button>
              </div>
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
