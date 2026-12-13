// lib/mongoUri.js
// Safe MongoDB URI & environment string sanitizer without logging or altering credentials/hosts.

const MULTI_VALUE_URI_KEYS = new Set(['readpreferencetags']);

export function cleanEnvStr(val) {
  return String(val || '').trim().replace(/^['"]|['"]$/g, '');
}

export function resolveDatabaseName(rawDbName, fallback = 'FleetGate') {
  return cleanEnvStr(rawDbName) || fallback;
}

/**
 * Strips accidental quotes/whitespace and deduplicates repeated single-value
 * MongoDB URI query options (e.g. duplicate `w=majority`) that cause
 * MongoInvalidArgumentError in MongoDB Node Driver v7+.
 */
export function sanitizeMongoUri(raw) {
  const cleaned = cleanEnvStr(raw);
  if (!cleaned) return '';

  const qIdx = cleaned.indexOf('?');
  if (qIdx === -1) return cleaned;

  const base = cleaned.slice(0, qIdx);
  const query = cleaned.slice(qIdx + 1);
  if (!query) return base;

  const parts = query.split('&').filter(Boolean);
  const deduped = [];
  const singleKeyIndex = new Map();

  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    const key = eqIdx === -1 ? part : part.slice(0, eqIdx);
    const normKey = key.trim().toLowerCase();
    if (!normKey) continue;

    if (MULTI_VALUE_URI_KEYS.has(normKey)) {
      deduped.push(part);
      continue;
    }

    if (singleKeyIndex.has(normKey)) {
      deduped[singleKeyIndex.get(normKey)] = part;
    } else {
      singleKeyIndex.set(normKey, deduped.length);
      deduped.push(part);
    }
  }

  return deduped.length > 0 ? `${base}?${deduped.join('&')}` : base;
}
