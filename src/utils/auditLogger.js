// src/utils/auditLogger.js
// Persistent audit logging system for FLEETGATE Admin Panel

const AUDIT_STORAGE_KEY = 'fleetgate_audit_logs_v1';

const INITIAL_AUDIT_LOGS = [
  {
    id: 'aud_seed_1',
    timestamp: new Date(Date.now() - 1000 * 60 * 45).toISOString(),
    actor: 'Admin (System)',
    action: 'SYSTEM_SYNC',
    target: 'Gate Database',
    details: 'System initialised and synchronized with gate movements.',
    severity: 'info'
  },
  {
    id: 'aud_seed_2',
    timestamp: new Date(Date.now() - 1000 * 60 * 30).toISOString(),
    actor: 'Admin Console',
    action: 'DUTY_TEAM_VERIFIED',
    target: 'Team 1 & Team 2',
    details: 'Verified active shift duty rosters (Team 1: Saravanan & Muthuraj, Team 2: Murugan & Tamil).',
    severity: 'info'
  },
  {
    id: 'aud_seed_3',
    timestamp: new Date(Date.now() - 1000 * 60 * 15).toISOString(),
    actor: 'Gate Security',
    action: 'GATE_ENTRY_RECORDED',
    target: 'TN 20 BV 4231',
    details: 'Lorry IN recorded under Team 1 with standard 12-Wheel verification.',
    severity: 'success'
  }
];

function stringifyAuditField(value, fallback = '') {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (typeof value === 'object') {
    try {
      return Object.entries(value)
        .filter(([, v]) => v !== undefined && v !== null && v !== '')
        .map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
        .join(', ') || fallback;
    } catch {
      return fallback;
    }
  }
  return String(value);
}

function normalizeAuditEntry(entry) {
  if (!entry || typeof entry !== 'object') return entry;
  const fallbackTarget = entry.target || (entry.entity && entry.entityId ? `${entry.entity} (${entry.entityId})` : entry.entity || entry.entityId || 'N/A');
  return {
    ...entry,
    actor: stringifyAuditField(entry.actor, 'Admin'),
    action: stringifyAuditField(entry.action, 'SYSTEM_EVENT'),
    target: stringifyAuditField(fallbackTarget, 'N/A'),
    details: stringifyAuditField(entry.details, ''),
    severity: stringifyAuditField(entry.severity, 'info')
  };
}

export const getAuditLogs = () => {
  try {
    const raw = localStorage.getItem(AUDIT_STORAGE_KEY);
    if (!raw) {
      localStorage.setItem(AUDIT_STORAGE_KEY, JSON.stringify(INITIAL_AUDIT_LOGS));
      return INITIAL_AUDIT_LOGS;
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(normalizeAuditEntry) : INITIAL_AUDIT_LOGS;
  } catch (err) {
    console.error('Failed to read audit logs:', err);
    return INITIAL_AUDIT_LOGS;
  }
};

export const logAuditEvent = ({ action, target, entity, entityId, actor = 'Admin', details = '', severity = 'info' }) => {
  try {
    const currentLogs = getAuditLogs();
    const newEntry = normalizeAuditEntry({
      id: `aud_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      timestamp: new Date().toISOString(),
      actor,
      action,
      target,
      entity,
      entityId,
      details,
      severity // 'info' | 'success' | 'warning' | 'danger'
    });

    const updated = [newEntry, ...currentLogs].slice(0, 200); // keep up to 200 logs for instant serialization
    localStorage.setItem(AUDIT_STORAGE_KEY, JSON.stringify(updated));

    // Dispatch custom event for real-time listener in admin UI
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('fleetgate_audit_logged', { detail: newEntry }));
    }

    return newEntry;
  } catch (err) {
    console.error('Failed to write audit log:', err);
    return null;
  }
};

export const clearAuditLogs = () => {
  try {
    localStorage.setItem(AUDIT_STORAGE_KEY, JSON.stringify([]));
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('fleetgate_audit_logged'));
    }
    return true;
  } catch {
    return false;
  }
};
