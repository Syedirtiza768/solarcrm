'use client';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
  /** Field-level messages from BusinessRuleError / validation details */
  get fieldErrors(): Array<{ field: string; message: string }> {
    return Array.isArray(this.details) ? (this.details as any[]).filter((d) => d && typeof d === 'object' && 'field' in d) : [];
  }
}

function csrf() {
  if (typeof document === 'undefined') return '';
  return document.cookie.split('; ').find((c) => c.startsWith('sc_csrf='))?.split('=')[1] ?? '';
}

let refreshing: Promise<boolean> | null = null;
async function refresh() {
  refreshing ??= fetch('/api/v1/auth/refresh', { method: 'POST', credentials: 'same-origin' })
    .then((r) => r.ok)
    .finally(() => setTimeout(() => (refreshing = null), 0));
  return refreshing;
}

type Opts = { method?: string; body?: unknown; query?: Record<string, unknown>; headers?: Record<string, string>; raw?: boolean };

export function qs(query?: Record<string, unknown>) {
  if (!query) return '';
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
}

const NO_REFRESH = ['/auth/login', '/auth/mfa', '/auth/refresh', '/auth/logout'];

export async function api<T = any>(path: string, opts: Opts = {}, retried = false): Promise<T> {
  const method = opts.method ?? (opts.body !== undefined ? 'POST' : 'GET');
  const isForm = typeof FormData !== 'undefined' && opts.body instanceof FormData;
  const res = await fetch(`/api/v1${path}${qs(opts.query)}`, {
    method,
    credentials: 'same-origin',
    headers: {
      ...(opts.body !== undefined && !isForm ? { 'Content-Type': 'application/json' } : {}),
      ...(method !== 'GET' ? { 'x-csrf-token': csrf() } : {}),
      ...opts.headers,
    },
    body: opts.body === undefined ? undefined : isForm ? (opts.body as FormData) : JSON.stringify(opts.body),
  });
  // Expired access token: refresh once and retry. Only the auth calls that *establish* a session are
  // excluded (refreshing on them would loop); /auth/me must refresh, it is the first call on every page.
  if (res.status === 401 && !NO_REFRESH.some((p) => path.startsWith(p))) {
    if (!retried && (await refresh())) return api<T>(path, opts, true);
    if (typeof window !== 'undefined' && !location.pathname.startsWith('/login')) {
      location.href = `/login?next=${encodeURIComponent(location.pathname + location.search)}`;
      return new Promise<T>(() => undefined); // navigation in progress; keep callers from flashing an error
    }
  }
  if (!res.ok) {
    let body: any = null;
    try {
      body = await res.json();
    } catch {
      /* non-json */
    }
    const e = body?.error ?? {};
    throw new ApiError(res.status, e.code ?? 'error', e.message ?? res.statusText, e.details);
  }
  if (opts.raw) return res as unknown as T;
  const ct = res.headers.get('content-type') ?? '';
  return (ct.includes('application/json') ? res.json() : res.text()) as Promise<T>;
}

/** Download a CSV (or other file) endpoint through the authenticated session. */
export async function download(path: string, query?: Record<string, unknown>, fallbackName = 'export.csv') {
  const res = await api<Response>(path, { query, raw: true });
  const blob = await res.blob();
  const name = res.headers.get('content-disposition')?.match(/filename="?([^"]+)"?/)?.[1] ?? fallbackName;
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  URL.revokeObjectURL(url);
}

export function errorMessage(e: unknown) {
  if (e instanceof ApiError) {
    const fields = e.fieldErrors;
    return fields.length ? `${e.message}: ${fields.map((f) => f.message).join('; ')}` : Array.isArray(e.details) && typeof e.details[0] === 'string' ? `${e.message}: ${e.details.join('; ')}` : e.message;
  }
  return (e as Error)?.message ?? 'Something went wrong';
}
