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

export const getAuditLogs = () => {
  try {
    const raw = localStorage.getItem(AUDIT_STORAGE_KEY);
    if (!raw) {
      localStorage.setItem(AUDIT_STORAGE_KEY, JSON.stringify(INITIAL_AUDIT_LOGS));
      return INITIAL_AUDIT_LOGS;
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : INITIAL_AUDIT_LOGS;
  } catch (err) {
    console.error('Failed to read audit logs:', err);
    return INITIAL_AUDIT_LOGS;
  }
};

export const logAuditEvent = ({ action, target, actor = 'Admin', details = '', severity = 'info' }) => {
  try {
    const currentLogs = getAuditLogs();
    const newEntry = {
      id: `aud_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      timestamp: new Date().toISOString(),
      actor,
      action,
      target: target || 'N/A',
      details,
      severity // 'info' | 'success' | 'warning' | 'danger'
    };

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
