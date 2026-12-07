import { LoggerService } from '@nestjs/common';

const REDACT = /(authorization|cookie|password|secret|api[_-]?key|token|ciphertext|ssn|dob)/i;

export function redact(value: unknown, depth = 0): unknown {
  if (depth > 6 || value == null) return value;
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = REDACT.test(k) ? '[REDACTED]' : redact(v, depth + 1);
    return out;
  }
  if (typeof value === 'string') return value.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/g, 'Bearer [REDACTED]');
  return value;
}

const LEVELS = ['error', 'warn', 'log', 'debug', 'verbose'] as const;

/** Structured JSON logger with secret redaction. */
export class JsonLogger implements LoggerService {
  private readonly max = LEVELS.indexOf((process.env.LOG_LEVEL === 'info' ? 'log' : process.env.LOG_LEVEL ?? 'log') as any);
  private write(level: (typeof LEVELS)[number], message: unknown, context?: string, extra?: unknown) {
    if (LEVELS.indexOf(level) > (this.max < 0 ? 2 : this.max)) return;
    const base = typeof message === 'object' && message ? (redact(message) as object) : { msg: redact(message) };
    const line = JSON.stringify({ t: new Date().toISOString(), level: level === 'log' ? 'info' : level, ctx: context, ...base, ...(extra ? { extra: redact(extra) } : {}) });
    (level === 'error' ? process.stderr : process.stdout).write(line + '\n');
  }
  log(m: unknown, c?: string) { this.write('log', m, c); }
  error(m: unknown, trace?: string, c?: string) { this.write('error', m, c, trace ? { trace } : undefined); }
  warn(m: unknown, c?: string) { this.write('warn', m, c); }
  debug(m: unknown, c?: string) { this.write('debug', m, c); }
  verbose(m: unknown, c?: string) { this.write('verbose', m, c); }
}
