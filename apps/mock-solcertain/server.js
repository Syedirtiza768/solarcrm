/*
 * DEVELOPMENT-ONLY mock of POST /v1/partner/revshare/events (Solcertain RevShare spec).
 * - Validates the exact payload contract (9 fields, types, enums, 5-digit ZIP string).
 * - Requires Authorization: Bearer <MOCK_API_KEY>, or an HMAC-SHA256 signature keyed with MOCK_API_KEY in
 *   X-Signature ("sha256=<hex>"; signed string is "<X-Timestamp>.<body>" when X-Timestamp is sent).
 * - Deduplicates on (deal_id, stage) and returns the original event_id.
 * - Failure modes for testing retries: POST /__control/mode {"mode":"ok"|"fail_500"|"fail_401"|"timeout"|"fail_once"}
 * Every response carries "environment":"mock"; event ids start with "mock_evt_".
 */
const http = require('http');
const crypto = require('crypto');

const PORT = Number(process.env.PORT || 4100);
const API_KEY = process.env.MOCK_API_KEY || 'mock_test_key_0001';
const events = new Map(); // key deal_id|stage -> record
let mode = 'ok';

const FIELDS = ['deal_id', 'lead_id', 'stage', 'system_size_watts', 'contract_value_usd', 'closed_at', 'installed_at', 'customer_name', 'customer_zip'];
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

function validate(b) {
  const errors = [];
  if (!b || typeof b !== 'object' || Array.isArray(b)) return ['body must be a JSON object'];
  for (const f of FIELDS) if (!(f in b)) errors.push(`missing field ${f}`);
  for (const k of Object.keys(b)) if (!FIELDS.includes(k)) errors.push(`unexpected field ${k}`);
  if (typeof b.deal_id !== 'string' || !b.deal_id) errors.push('deal_id must be a non-empty string');
  if (typeof b.lead_id !== 'string' || !b.lead_id) errors.push('lead_id must be a non-empty string');
  if (!['closed_won', 'cancelled', 'installed'].includes(b.stage)) errors.push('stage must be closed_won, cancelled or installed');
  if (!Number.isInteger(b.system_size_watts) || b.system_size_watts <= 0) errors.push('system_size_watts must be a positive integer');
  if (typeof b.contract_value_usd !== 'number' || !(b.contract_value_usd > 0)) errors.push('contract_value_usd must be a positive number');
  if (typeof b.closed_at !== 'string' || !ISO.test(b.closed_at)) errors.push('closed_at must be ISO 8601');
  if (b.installed_at !== null && (typeof b.installed_at !== 'string' || !ISO.test(b.installed_at))) errors.push('installed_at must be ISO 8601 or null');
  if (b.stage === 'installed' && b.installed_at === null) errors.push('installed_at is required for stage installed');
  if (typeof b.customer_name !== 'string' || !b.customer_name.trim()) errors.push('customer_name must be a string');
  if (typeof b.customer_zip !== 'string' || !/^\d{5}$/.test(b.customer_zip)) errors.push('customer_zip must be a 5-digit string');
  return errors;
}

function authMethod(req, raw) {
  if ((req.headers.authorization || '') === `Bearer ${API_KEY}`) return 'bearer';
  const sig = req.headers['x-signature'];
  if (typeof sig !== 'string') return null;
  const ts = req.headers['x-timestamp'];
  const expected = 'sha256=' + crypto.createHmac('sha256', API_KEY).update(typeof ts === 'string' ? `${ts}.${raw}` : raw, 'utf8').digest('hex');
  const a = Buffer.from(sig), b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b) ? 'hmac' : null;
}

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

const server = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const url = new URL(req.url, 'http://x');
    if (req.method === 'GET' && url.pathname === '/health') return send(res, 200, { ok: true, environment: 'mock', mode });
    if (req.method === 'GET' && url.pathname === '/__control/events') return send(res, 200, { environment: 'mock', events: [...events.values()] });
    if (req.method === 'POST' && url.pathname === '/__control/mode') {
      try { mode = JSON.parse(raw || '{}').mode || 'ok'; } catch { /* keep */ }
      return send(res, 200, { mode });
    }
    if (req.method === 'POST' && url.pathname === '/__control/reset') { events.clear(); mode = 'ok'; return send(res, 200, { ok: true }); }
    if (req.method !== 'POST' || url.pathname !== '/v1/partner/revshare/events') return send(res, 404, { error: 'not_found' });

    if (mode === 'timeout') return; // never respond
    if (mode === 'fail_500') return send(res, 503, { error: 'service_unavailable', environment: 'mock' });
    if (mode === 'fail_once') { mode = 'ok'; return send(res, 502, { error: 'bad_gateway', environment: 'mock' }); }
    const auth = authMethod(req, raw);
    if (mode === 'fail_401' || !auth) return send(res, 401, { error: 'unauthorized', environment: 'mock' });
    if ((req.headers['content-type'] || '').split(';')[0] !== 'application/json') return send(res, 415, { error: 'content-type must be application/json' });
    let body;
    try { body = JSON.parse(raw); } catch { return send(res, 400, { error: 'invalid JSON' }); }
    const errors = validate(body);
    if (errors.length) return send(res, 422, { error: 'validation_failed', details: errors, environment: 'mock' });
    const key = `${body.deal_id}|${body.stage}`;
    const existing = events.get(key);
    if (existing) {
      existing.duplicates += 1;
      return send(res, 200, { received: true, event_id: existing.event_id, duplicate: true, environment: 'mock' });
    }
    const rec = { event_id: `mock_evt_${crypto.randomBytes(6).toString('hex')}`, received_at: new Date().toISOString(), payload: body, duplicates: 0, auth };
    events.set(key, rec);
    console.log(JSON.stringify({ msg: 'mock received', deal_id: body.deal_id, stage: body.stage, event_id: rec.event_id }));
    return send(res, 200, { received: true, event_id: rec.event_id, environment: 'mock' });
  });
});

if (require.main === module) server.listen(PORT, () => console.log(`[MOCK] Solcertain RevShare mock listening on :${PORT} — NOT the real partner`));
module.exports = { server, validate, events, setMode: (m) => (mode = m) };
