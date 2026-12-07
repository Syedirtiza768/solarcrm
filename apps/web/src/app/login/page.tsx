'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { Sun } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Button, Field, Input } from '@/components/ui/primitives';
import { api, errorMessage } from '@/lib/api';

const schema = z.object({ email: z.string().email('Enter a valid email'), password: z.string().min(1, 'Password is required') });

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const form = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema) });
  const next = params.get('next') || '/';

  const onSubmit = form.handleSubmit(async (v) => {
    setError(null);
    setBusy(true);
    try {
      const r = await api<{ mfaRequired: boolean; mfaToken?: string }>('/auth/login', { body: v });
      if (r.mfaRequired) setMfaToken(r.mfaToken!);
      else router.replace(next);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  });

  const submitMfa = async () => {
    setBusy(true);
    setError(null);
    try {
      await api('/auth/mfa', { body: { mfaToken, code } });
      router.replace(next);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas px-4">
      <div className="w-full max-w-[360px]">
        <div className="mb-8 flex items-center gap-2">
          <span className="flex size-7 items-center justify-center rounded-md bg-ink text-accent">
            <Sun className="size-4" />
          </span>
          <span className="text-[15px] font-semibold tracking-tight">SolarOS</span>
        </div>
        <h1 className="text-xl font-semibold tracking-tight">{mfaToken ? 'Two-factor verification' : 'Sign in'}</h1>
        <p className="mb-6 mt-1 text-sm text-ink-3">{mfaToken ? 'Enter the 6-digit code from your authenticator app.' : 'Solar revenue & operations platform'}</p>
        {!mfaToken ? (
          <form onSubmit={onSubmit} className="flex flex-col gap-3" noValidate>
            <Field label="Work email" error={form.formState.errors.email?.message}>
              <Input type="email" autoComplete="username" autoFocus {...form.register('email')} aria-invalid={!!form.formState.errors.email} />
            </Field>
            <Field label="Password" error={form.formState.errors.password?.message}>
              <Input type="password" autoComplete="current-password" {...form.register('password')} aria-invalid={!!form.formState.errors.password} />
            </Field>
            {error && <div className="rounded-md border border-bad/20 bg-bad-soft px-3 py-2 text-sm text-bad">{error}</div>}
            <Button type="submit" variant="primary" size="md" loading={busy} className="mt-1">
              Continue
            </Button>
          </form>
        ) : (
          <div className="flex flex-col gap-3">
            <Input inputMode="numeric" autoFocus maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} placeholder="123456" className="text-center font-mono tracking-[0.4em]" />
            {error && <div className="rounded-md border border-bad/20 bg-bad-soft px-3 py-2 text-sm text-bad">{error}</div>}
            <Button variant="primary" size="md" loading={busy} disabled={code.length !== 6} onClick={submitMfa}>
              Verify
            </Button>
          </div>
        )}
        <p className="mt-8 text-xs text-ink-4">Access is restricted to authorized personnel. Activity is audited.</p>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
