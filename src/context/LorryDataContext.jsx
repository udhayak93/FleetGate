import React, { createContext, useContext, useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { supabase, getSupabaseConfig } from '../lib/supabase';
import { useAuth } from './AuthContext';
import { isToday } from 'date-fns';
import { formatLorryNumber } from '../utils/vehicleFormatter';
import { apiFetch, apiUrl } from '../utils/api';
import { reconstructArchivedMovements } from '../utils/reportCalculator';

function createClientOpId(prefix = 'op') {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function normalizeCompactPlate(val) {
  return String(val || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function isMovementActiveInside(m) {
  if (!m) return false;
  const exitTime = m.exit_time || m.out_time;
  if (exitTime !== null && exitTime !== undefined && String(exitTime).trim() !== '') {
    return false;
  }
  const status = String(m.status || '').trim().toUpperCase();
  if (status === 'OUT' || status === 'EXITED' || status === 'COMPLETED') {
    return false;
  }
  if (m.is_active_inside === false) {
    return false;
  }
  return status === 'IN' || status === 'INSIDE' || m.is_active_inside === true;
}

const IST_OFFSET_MS = 19800000;
export const SITE_LOCATIONS = ['Site A', 'Site B'];

export function normalizeSiteLocation(val) {
  const raw = String(val || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  return raw === 'SITEB' || raw === 'LOCATIONB' || raw === 'LOCB' || raw === '2' ? 'Site B' : 'Site A';
}

function normalizeMovementRecord(m) {
  if (!m) return null;
  const entryTime = m.entry_time || m.in_time || m.created_at;
  const exitTime = m.exit_time || m.out_time || null;
  const isInside = isMovementActiveInside(m);
  const rawPlate = m.plate_number || m.vehicle_number || '';
  let _istDate = m._istDate || '';
  let _istHour = typeof m._istHour === 'number' ? m._istHour : -1;
  if ((!_istDate || _istHour < 0) && entryTime) {
    const ms = typeof entryTime === 'number' ? entryTime : Date.parse(entryTime);
    if (!isNaN(ms)) {
      const ist = new Date(ms + IST_OFFSET_MS);
      _istDate = `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, '0')}-${String(ist.getUTCDate()).padStart(2, '0')}`;
      _istHour = ist.getUTCHours();
    }
  }
  return {
    ...m,
    entry_time: entryTime,
    in_time: entryTime,
    exit_time: exitTime,
    out_time: exitTime,
    remarks: m.remarks || m.entry_notes || '',
    entry_notes: m.remarks || m.entry_notes || '',
    exit_notes: m.exit_remarks || m.exit_notes || '',
    team: m.team || (m.team_name ? m.team_name.split(':')[0].trim() : 'Team 1'),
    team_name: m.team_name || m.team || 'Team 1',
    team_id: m.team_id || '',
    plate_number: rawPlate,
    vehicle_number: rawPlate,
    compact_plate: normalizeCompactPlate(rawPlate || m.compact_plate),
    location: normalizeSiteLocation(m.location),
    _istDate,
    _istHour,
    is_active_inside: Boolean(isInside),
    status: isInside ? 'IN' : 'OUT'
  };
}

const LorryDataContext = createContext(undefined);

const LOCAL_ACTIVE_LOCATION_KEY = 'fleetgate_active_location';

const LOCAL_CACHE_KEY = 'fleetgate_cached_movements';
const LOCAL_CACHE_META_KEY = 'fleetgate_cache_meta';
const LOCAL_TEAMS_KEY = 'fleetgate_cached_teams';
const LOCAL_STATES_KEY = 'fleetgate_cached_states';
const LOCAL_TRIP_TIERS_KEY = 'fleetgate_cached_trip_tiers';
const LOCAL_WEEKLY_SUMMARIES_KEY = 'fleetgate_cached_weekly_summaries';
const LOCAL_UNDO_SNAPSHOT_KEY = 'fleetgate_undo_snapshot';
const LOCAL_OFFLINE_QUEUE_KEY = 'fleetgate_offline_queue';
const CACHE_SCHEMA_VERSION = 2;
const MAX_PERSISTED_CACHE_RECORDS = 1500;

function readValidatedMovementCache() {
  try {
    const activeUserRaw = localStorage.getItem('fleetgate_active_user');
    const activeUser = activeUserRaw ? JSON.parse(activeUserRaw) : null;
    if (!activeUser?.id) {
      return [];
    }
    const metaRaw = localStorage.getItem(LOCAL_CACHE_META_KEY);
    if (metaRaw) {
      const meta = JSON.parse(metaRaw);
      if (meta?.schemaVersion !== CACHE_SCHEMA_VERSION || (meta?.userId && meta.userId !== activeUser.id)) {
        localStorage.removeItem(LOCAL_CACHE_KEY);
        localStorage.removeItem(LOCAL_CACHE_META_KEY);
        return [];
      }
    }
    const cached = localStorage.getItem(LOCAL_CACHE_KEY);
    if (!cached) return [];
    const parsed = JSON.parse(cached);
    if (!Array.isArray(parsed)) {
      localStorage.removeItem(LOCAL_CACHE_KEY);
      localStorage.removeItem(LOCAL_CACHE_META_KEY);
      return [];
    }
    return parsed.map(normalizeMovementRecord).filter(Boolean);
  } catch {
    try {
      localStorage.removeItem(LOCAL_CACHE_KEY);
      localStorage.removeItem(LOCAL_CACHE_META_KEY);
    } catch (_) {}
    return [];
  }
}

function computeMovementsDigest(list) {
  if (!Array.isArray(list) || list.length === 0) return '0';
  let latestUpdate = '';
  let insideCount = 0;
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    if (m.is_active_inside) insideCount++;
    const ts = String(m.updated_at || m.exit_time || m.entry_time || '');
    if (ts > latestUpdate) latestUpdate = ts;
  }
  const first = list[0]?.id || '';
  const last = list[list.length - 1]?.id || '';
  return `${list.length}:${insideCount}:${first}:${last}:${latestUpdate}`;
}

export const INITIAL_TRIP_TIERS = [
  { tier: 1, label: '1st Trip', is_system: true, is_active: true },
  { tier: 2, label: '2nd Trip', is_system: true, is_active: true },
  { tier: 3, label: '3rd Trip', is_system: true, is_active: true },
  { tier: 4, label: '4th Trip', is_system: true, is_active: true },
  { tier: 5, label: '5th Trip', is_system: true, is_active: true }
];

export const INITIAL_STATES = [
  { code: 'TN', name: 'Tamil Nadu', is_default: true, is_active: true, description: 'Default Operating State' },
  { code: 'AP', name: 'Andhra Pradesh', is_default: false, is_active: true, description: 'Neighboring Transit State' },
];

function getMovementISTDate(m) {
  if (!m) return null;
  const dInput = m.entry_time || m.in_time || m.created_at;
  if (!dInput) return null;
  const d = new Date(dInput);
  if (isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(d);
}

function getTodayISTStr() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
}

const INITIAL_TEAMS = [
  { id: 'team-1', name: 'Team 1', members: 'Saravanan & Muthuraj', is_active: true },
  { id: 'team-2', name: 'Team 2', members: 'Murugan & Tamil', is_active: true },
  { id: 'team-3', name: 'Team 3', members: 'Unassigned', is_active: false },
  { id: 'team-4', name: 'Team 4', members: 'Unassigned', is_active: false },
];

export const LorryDataProvider = ({ children }) => {
  const { profile, isAdmin, authToken, isAuthenticated } = useAuth();
  const { isConfigured } = getSupabaseConfig();

  // Primary shared movements state (selectively hydrated by schemaVersion & active userId)
  const [movements, setMovements] = useState(readValidatedMovementCache);

  // Primary shared teams state (configured with Team 1 & 2 enabled, Team 3 & 4 disabled)
  const [teams, setTeams] = useState(() => {
    try {
      const cached = localStorage.getItem(LOCAL_TEAMS_KEY);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch (_) {}
    return INITIAL_TEAMS;
  });

  // Primary shared vehicle states (TN default, AP, and customizable KA, KL, etc.)
  const [states, setStates] = useState(() => {
    try {
      const cached = localStorage.getItem(LOCAL_STATES_KEY);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch (_) {}
    return INITIAL_STATES;
  });

  // Configured Trip Tiers (1st through 5th default, customizable in Admin Panel)
  const [tripTiers, setTripTiers] = useState(() => {
    try {
      const cached = localStorage.getItem(LOCAL_TRIP_TIERS_KEY);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) {
          // One-time migration from legacy default 7-tier seed to new 5-tier default
          const migratedFlag = localStorage.getItem('fleetgate_trip_tiers_default5_v1');
          const isLegacyDefault7 =
            parsed.length === 7 &&
            parsed.every((t, idx) => t.tier === idx + 1 && t.is_system === true);
          if (!migratedFlag) {
            localStorage.setItem('fleetgate_trip_tiers_default5_v1', '1');
            if (isLegacyDefault7) {
              return INITIAL_TRIP_TIERS;
            }
          }
          return parsed;
        }
      }
      localStorage.setItem('fleetgate_trip_tiers_default5_v1', '1');
    } catch (_) {}
    return INITIAL_TRIP_TIERS;
  });

  // Active Gate Site Location ('Site A' | 'Site B'), persisted per device without triggering API refetches
  const [activeLocation, setActiveLocationState] = useState(() => {
    try {
      const saved = localStorage.getItem(LOCAL_ACTIVE_LOCATION_KEY);
      return saved ? normalizeSiteLocation(saved) : 'Site A';
    } catch {
      return 'Site A';
    }
  });

  const setActiveLocation = useCallback((nextLoc) => {
    const normalized = normalizeSiteLocation(nextLoc);
    setActiveLocationState(normalized);
    try {
      localStorage.setItem(LOCAL_ACTIVE_LOCATION_KEY, normalized);
    } catch (_) {}
  }, []);

  // Archived Weekly Summaries (persisted cleanly so 7-Day Trend & Daily Reports never drop archived dates)
  const [weeklySummaries, setWeeklySummaries] = useState(() => {
    try {
      const activeUserRaw = localStorage.getItem('fleetgate_active_user');
      if (!activeUserRaw) return [];
      const cached = localStorage.getItem(LOCAL_WEEKLY_SUMMARIES_KEY);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch (_) {}
    return [];
  });

  const [isLoading, setIsLoading] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncStatus, setSyncStatus] = useState(() =>
    typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'live'
  ); // 'live' | 'syncing' | 'offline' | 'error'
  const [lastSyncTime, setLastSyncTime] = useState(new Date());
  const [offlineSyncNotice, setOfflineSyncNotice] = useState(null);
  const [offlineQueue, setOfflineQueue] = useState(() => {
    try {
      const saved = localStorage.getItem(LOCAL_OFFLINE_QUEUE_KEY);
      const parsed = saved ? JSON.parse(saved) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });

  const inFlightOpsRef = useRef(new Set());
  const refreshInFlightRef = useRef(false);
  const activeAbortRef = useRef(null);
  const syncRequestSeqRef = useRef(0);
  const consecutiveErrorsRef = useRef(0);
  const lastConfigSyncRef = useRef(0);
  const movementsDigestRef = useRef('');
  const movementsCountRef = useRef(movements.length);
  movementsCountRef.current = movements.length;
  const movementsEtagRef = useRef(null);
  const offlineQueueRef = useRef(offlineQueue);
  offlineQueueRef.current = offlineQueue;

  useEffect(() => {
    try {
      if (offlineQueue.length > 0) {
        localStorage.setItem(LOCAL_OFFLINE_QUEUE_KEY, JSON.stringify(offlineQueue));
      } else {
        localStorage.removeItem(LOCAL_OFFLINE_QUEUE_KEY);
      }
    } catch (_) {}
  }, [offlineQueue]);

  const enqueueOfflineOp = useCallback((op) => {
    setOfflineQueue(prev => {
      if (prev.some(item => item.client_op_id === op.client_op_id)) return prev;
      return [...prev, op];
    });
  }, []);

  const upsertMovementInState = useCallback((rawMov) => {
    const normalized = normalizeMovementRecord(rawMov);
    if (!normalized) return null;
    movementsEtagRef.current = null;
    setMovements(prev => {
      const idx = prev.findIndex(m => m.id === normalized.id || (m._id && normalized._id && m._id === normalized._id));
      let next;
      if (idx >= 0) {
        next = prev.map((m, i) => (i === idx ? normalized : m));
      } else {
        next = [normalized, ...prev];
      }
      movementsDigestRef.current = computeMovementsDigest(next);
      return next;
    });
    setSyncStatus('live');
    setLastSyncTime(new Date());
    return normalized;
  }, []);

  // Undo Snapshot for recovery when Clear Today's Data or Reset All is triggered
  const [undoSnapshot, setUndoSnapshot] = useState(() => {
    try {
      const cached = localStorage.getItem(LOCAL_UNDO_SNAPSHOT_KEY);
      return cached ? JSON.parse(cached) : null;
    } catch {
      return null;
    }
  });

  const saveUndoSnapshot = (snapshot) => {
    setUndoSnapshot(snapshot);
    try {
      if (snapshot) {
        localStorage.setItem(LOCAL_UNDO_SNAPSHOT_KEY, JSON.stringify(snapshot));
      } else {
        localStorage.removeItem(LOCAL_UNDO_SNAPSHOT_KEY);
      }
    } catch (_) {}
  };

  const dismissUndoSnapshot = () => {
    saveUndoSnapshot(null);
  };

  // Cache locally as a bounded offline fallback (debounced; capped at 1,500 recent rows to avoid 5MB quota stalls under 10k+ records)
  useEffect(() => {
    if (!isAuthenticated || !profile?.id) return;
    const timer = setTimeout(() => {
      try {
        const snapshot = movements.length > MAX_PERSISTED_CACHE_RECORDS
          ? movements.slice(0, MAX_PERSISTED_CACHE_RECORDS)
          : movements;
        localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify(snapshot));
        localStorage.setItem(LOCAL_CACHE_META_KEY, JSON.stringify({
          schemaVersion: CACHE_SCHEMA_VERSION,
          userId: profile.id,
          totalCount: movements.length,
          lastSyncAt: Date.now()
        }));
      } catch (_) {}
    }, 200);
    return () => clearTimeout(timer);
  }, [movements, isAuthenticated, profile?.id]);

  useEffect(() => {
    try {
      localStorage.setItem(LOCAL_TEAMS_KEY, JSON.stringify(teams));
    } catch (_) {}
  }, [teams]);

  useEffect(() => {
    try {
      localStorage.setItem(LOCAL_STATES_KEY, JSON.stringify(states));
    } catch (_) {}
  }, [states]);

  useEffect(() => {
    try {
      localStorage.setItem(LOCAL_TRIP_TIERS_KEY, JSON.stringify(tripTiers));
    } catch (_) {}
  }, [tripTiers]);

  useEffect(() => {
    if (!isAuthenticated) return;
    try {
      localStorage.setItem(LOCAL_WEEKLY_SUMMARIES_KEY, JSON.stringify(weeklySummaries));
    } catch (_) {}
  }, [weeklySummaries, isAuthenticated]);

  // ============================================================================
  // SHARED CLOUD FETCH & SYNC (Auth-gated, race-safe, visibility-aware)
  // ============================================================================
  const flushOfflineQueue = useCallback(async () => {
    const queue = offlineQueueRef.current;
    if (!isAuthenticated || !authToken || !Array.isArray(queue) || queue.length === 0) {
      return { flushed: 0, conflicts: [] };
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { flushed: 0, conflicts: [] };
    }

    let flushed = 0;
    const conflicts = [];
    const remaining = [...queue];

    for (const op of queue) {
      try {
        const endpoint = op.type === 'OUT' ? '/api/movements/out' : '/api/movements/in';
        const res = await apiFetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${authToken}`
          },
          body: JSON.stringify({ ...op.payload, client_op_id: op.client_op_id })
        });
        const data = await res.json().catch(() => ({}));

        if (res.ok && data.success) {
          flushed++;
          const idx = remaining.findIndex(item => item.client_op_id === op.client_op_id);
          if (idx >= 0) remaining.splice(idx, 1);
          if (data.movement) {
            upsertMovementInState(data.movement);
          }
        } else if (res.status === 400 || res.status === 404 || res.status === 409) {
          // Permanent business conflict (e.g. already exited or duplicate active IN); do not loop forever
          const idx = remaining.findIndex(item => item.client_op_id === op.client_op_id);
          if (idx >= 0) remaining.splice(idx, 1);
          conflicts.push(data.error || `Offline ${op.type} conflict`);
        } else {
          // Transient 5xx: stop flushing and retry on next sync
          break;
        }
      } catch (_) {
        // Network still unreachable: stop flushing and retain remaining FIFO order
        break;
      }
    }

    if (remaining.length !== queue.length) {
      setOfflineQueue(remaining);
    }
    if (conflicts.length > 0) {
      setOfflineSyncNotice(conflicts[0]);
    }
    return { flushed, conflicts };
  }, [isAuthenticated, authToken, upsertMovementInState]);

  const refreshData = useCallback(async ({ force = false, includeConfig = false } = {}) => {
    // Do not query private endpoints or flip offline while unauthenticated
    if (!isAuthenticated || !authToken) {
      return;
    }

    // Never allow overlapping background polls to stack or race
    if (refreshInFlightRef.current) {
      if (!force) return;
      if (activeAbortRef.current) {
        try { activeAbortRef.current.abort(); } catch (_) {}
      }
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setSyncStatus('offline');
      return;
    }

    const seq = ++syncRequestSeqRef.current;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    activeAbortRef.current = controller;
    refreshInFlightRef.current = true;
    if (force) setIsSyncing(true);

    try {
      // Flush any offline-queued IN/OUT operations before reading authoritative server state
      if (offlineQueueRef.current.length > 0) {
        await flushOfflineQueue();
      }

      const nowMs = Date.now();
      const shouldFetchConfig = includeConfig || force || nowMs - lastConfigSyncRef.current >= 60000;
      const movementsHeaders = {
        Authorization: `Bearer ${authToken}`,
        ...(!force && movementsEtagRef.current ? { 'If-None-Match': movementsEtagRef.current } : {})
      };
      const fetchOpts = {
        headers: { Authorization: `Bearer ${authToken}` },
        ...(controller ? { signal: controller.signal } : {})
      };
      const movFetchOpts = {
        headers: movementsHeaders,
        ...(controller ? { signal: controller.signal } : {})
      };

      const isColdLoad = movementsDigestRef.current === '';
      const initialLimit = isColdLoad ? 1500 : 2000;

      const [resMovements, resTeams, resTiers, resWeekly] = await Promise.all([
        apiFetch(`/api/movements?limit=${initialLimit}&skip=0`, movFetchOpts).catch(err => ({ ok: false, err })),
        shouldFetchConfig
          ? apiFetch('/api/teams', fetchOpts).catch(err => ({ ok: false, err }))
          : Promise.resolve(null),
        shouldFetchConfig
          ? apiFetch('/api/trip-tiers', fetchOpts).catch(err => ({ ok: false, err }))
          : Promise.resolve(null),
        shouldFetchConfig
          ? apiFetch('/api/reports/weekly', fetchOpts).catch(err => ({ ok: false, err }))
          : Promise.resolve(null)
      ]);

      if (seq !== syncRequestSeqRef.current || controller?.signal?.aborted) {
        return;
      }

      if (resMovements && resMovements.status === 401) {
        try {
          localStorage.removeItem('fleetgate_active_user');
          localStorage.removeItem('fleetgate_auth_token');
          localStorage.removeItem(LOCAL_CACHE_KEY);
          localStorage.removeItem(LOCAL_CACHE_META_KEY);
        } catch (_) {}
        return;
      }

      if (resMovements && resMovements.status === 304) {
        consecutiveErrorsRef.current = 0;
        setSyncStatus('live');
        setLastSyncTime(new Date());
        if (shouldFetchConfig) {
          lastConfigSyncRef.current = nowMs;
        }
        return;
      }

      if (resMovements && resMovements.ok) {
        const nextEtag = resMovements.headers?.get?.('etag') || null;
        const data = await resMovements.json();
        if (seq !== syncRequestSeqRef.current) return;

        if (data.success && Array.isArray(data.movements)) {
          movementsEtagRef.current = nextEtag;
          const pageOneNormalized = data.movements.map(normalizeMovementRecord).filter(Boolean);
          const nextDigest = computeMovementsDigest(pageOneNormalized);

          // Avoid cloning/re-rendering entire app or overwriting localStorage when nothing changed.
          // When full history is already loaded in memory (>= total), merge page 1 updates cleanly instead of dropping older pages.
          const alreadyLoadedAll =
            offlineQueueRef.current.length === 0 &&
            data.hasMore &&
            movementsCountRef.current >= data.total - 2 &&
            movementsCountRef.current > pageOneNormalized.length;

          if (offlineQueueRef.current.length === 0) {
            setMovements(prev => {
              if (data.hasMore && prev.length >= data.total - 2 && prev.length > pageOneNormalized.length) {
                const pageMap = new Map(pageOneNormalized.map(m => [m.id, m]));
                const merged = [
                  ...pageOneNormalized,
                  ...prev.filter(m => !pageMap.has(m.id))
                ];
                const mergedDigest = computeMovementsDigest(merged);
                if (mergedDigest === movementsDigestRef.current) return prev;
                movementsDigestRef.current = mergedDigest;
                return merged;
              }
              if (nextDigest === movementsDigestRef.current) return prev;
              movementsDigestRef.current = nextDigest;
              return pageOneNormalized;
            });
          } else if (offlineQueueRef.current.length > 0) {
            // Merge server records while preserving still-pending local offline queue entries
            const queuedIds = new Set(
              offlineQueueRef.current
                .map(q => q.optimisticMovement?.id)
                .filter(Boolean)
            );
            setMovements(prev => {
              const pendingLocal = prev.filter(m => queuedIds.has(m.id));
              const merged = [...pendingLocal, ...pageOneNormalized];
              movementsDigestRef.current = computeMovementsDigest(merged);
              return merged;
            });
          }

          // Background-fetch remaining historical pages only when not already held in memory
          if (data.hasMore && !alreadyLoadedAll && data.total > pageOneNormalized.length && !controller?.signal?.aborted) {
            const totalExpected = data.total;
            const loadRemainingPages = async () => {
              try {
                const seenIds = new Set(pageOneNormalized.map(m => m.id));
                const accumulated = [...pageOneNormalized];
                let skipOffset = pageOneNormalized.length;
                while (skipOffset < totalExpected && seq === syncRequestSeqRef.current && !controller?.signal?.aborted) {
                  const pageRes = await apiFetch(`/api/movements?limit=5000&skip=${skipOffset}`, fetchOpts).catch(() => null);
                  if (!pageRes || !pageRes.ok || seq !== syncRequestSeqRef.current || controller?.signal?.aborted) break;
                  const pageJson = await pageRes.json().catch(() => null);
                  if (!pageJson?.success || !Array.isArray(pageJson.movements) || pageJson.movements.length === 0) break;
                  for (let i = 0; i < pageJson.movements.length; i++) {
                    const norm = normalizeMovementRecord(pageJson.movements[i]);
                    if (norm && !seenIds.has(norm.id)) {
                      seenIds.add(norm.id);
                      accumulated.push(norm);
                    }
                  }
                  skipOffset += pageJson.movements.length;
                  if (!pageJson.hasMore) break;
                }
                if (seq !== syncRequestSeqRef.current || controller?.signal?.aborted) return;
                if (accumulated.length > pageOneNormalized.length) {
                  setMovements(prev => {
                    const extraFresh = prev.filter(m => !seenIds.has(m.id));
                    const full = [...extraFresh, ...accumulated];
                    movementsDigestRef.current = computeMovementsDigest(full);
                    return full;
                  });
                }
              } catch (_) {}
            };
            setTimeout(loadRemainingPages, 40);
          }

          consecutiveErrorsRef.current = 0;
          setSyncStatus('live');
          setLastSyncTime(new Date());

          if (shouldFetchConfig) {
            lastConfigSyncRef.current = nowMs;
          }

          if (resTeams && resTeams.ok) {
            try {
              const dTeams = await resTeams.json();
              if (dTeams.success && Array.isArray(dTeams.teams) && dTeams.teams.length > 0) {
                setTeams(prev =>
                  JSON.stringify(prev) === JSON.stringify(dTeams.teams) ? prev : dTeams.teams
                );
              }
            } catch (_) {}
          }

          if (resTiers && resTiers.ok) {
            try {
              const dTiers = await resTiers.json();
              if (dTiers.success && Array.isArray(dTiers.tripTiers) && dTiers.tripTiers.length > 0) {
                setTripTiers(prev =>
                  JSON.stringify(prev) === JSON.stringify(dTiers.tripTiers) ? prev : dTiers.tripTiers
                );
              }
            } catch (_) {}
          }

          if (resWeekly && resWeekly.ok) {
            try {
              const dWeekly = await resWeekly.json();
              if (dWeekly.success && Array.isArray(dWeekly.summaries)) {
                setWeeklySummaries(prev =>
                  JSON.stringify(prev) === JSON.stringify(dWeekly.summaries) ? prev : dWeekly.summaries
                );
              }
            } catch (_) {}
          }

          return;
        }
      }
    } catch (apiErr) {
      if (apiErr?.name === 'AbortError') return;
      console.warn('[Sync] API fetch warning, trying fallback:', apiErr?.message);
    } finally {
      if (seq === syncRequestSeqRef.current) {
        refreshInFlightRef.current = false;
        if (activeAbortRef.current === controller) {
          activeAbortRef.current = null;
        }
        setIsSyncing(false);
      }
    }

    if (seq !== syncRequestSeqRef.current) return;

    // Fallback to Supabase only if configured
    if (isConfigured) {
      try {
        const { data: supaData, error: supaError } = await supabase
          .from('lorry_movements')
          .select('id, lorry_id, plate_number, vehicle_number, location, driver_name, driver_phone, entry_time, in_time, exit_time, out_time, entry_gate, exit_gate, remarks, entry_notes, exit_notes, status, is_active_inside, visit_number, trip_number, created_at, updated_at')
          .order('entry_time', { ascending: false })
          .limit(500);

        if (!supaError && supaData) {
          const normalizedSupa = supaData.map(normalizeMovementRecord).filter(Boolean);
          const nextDigest = computeMovementsDigest(normalizedSupa);
          if (nextDigest !== movementsDigestRef.current) {
            movementsDigestRef.current = nextDigest;
            setMovements(normalizedSupa);
          }
          consecutiveErrorsRef.current = 0;
          setSyncStatus('live');
          setLastSyncTime(new Date());
          return;
        }
      } catch (err) {
        console.error('[Sync] Supabase fetch error:', err);
      }
    }

    consecutiveErrorsRef.current += 1;
    if ((typeof navigator !== 'undefined' && navigator.onLine === false) || consecutiveErrorsRef.current >= 2) {
      setSyncStatus('offline');
    }
  }, [isAuthenticated, authToken, isConfigured, flushOfflineQueue]);

  // Initial authenticated load (reset cleanly on logout)
  useEffect(() => {
    if (!isAuthenticated || !authToken) {
      if (activeAbortRef.current) {
        try { activeAbortRef.current.abort(); } catch (_) {}
      }
      refreshInFlightRef.current = false;
      consecutiveErrorsRef.current = 0;
      movementsEtagRef.current = null;
      movementsDigestRef.current = '';
      setMovements([]);
      setWeeklySummaries([]);
      setIsSyncing(false);
      return;
    }
    refreshData({ force: true, includeConfig: true });
  }, [isAuthenticated, authToken, refreshData]);

  // ============================================================================
  // VISIBILITY-AWARE POLLING, ONLINE/OFFLINE LISTENERS & LOCAL SSE
  // ============================================================================
  useEffect(() => {
    if (!isAuthenticated || !authToken) return;

    let eventSource = null;
    let pollInterval = null;
    const isLocalHost =
      typeof window !== 'undefined' &&
      (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');

    if (isLocalHost) {
      try {
        eventSource = new EventSource(apiUrl(`/api/events?token=${encodeURIComponent(authToken)}`));
        eventSource.onmessage = (event) => {
          try {
            const payload = JSON.parse(event.data);
            if (payload.type === 'SYNC') {
              refreshData();
            }
          } catch (_) {}
        };
        eventSource.onerror = () => {
          if (eventSource) {
            eventSource.close();
            eventSource = null;
          }
        };
      } catch (_) {}
    }

    // Visibility-aware background sync every 12 seconds when tab is active
    pollInterval = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      refreshData();
    }, 12000);

    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        refreshData();
      }
    };
    const handleOnline = () => {
      consecutiveErrorsRef.current = 0;
      refreshData({ force: true, includeConfig: true });
    };
    const handleOffline = () => {
      setSyncStatus('offline');
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('online', handleOnline);
      window.addEventListener('offline', handleOffline);
    }

    return () => {
      if (eventSource) eventSource.close();
      if (pollInterval) clearInterval(pollInterval);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', handleOnline);
        window.removeEventListener('offline', handleOffline);
      }
    };
  }, [isAuthenticated, authToken, refreshData]);

  // ============================================================================
  // DERIVED STATE & METRICS
  // ============================================================================
  const activeLorries = useMemo(() => {
    return movements.filter(m => isMovementActiveInside(m));
  }, [movements]);

  // Check if a lorry is currently inside at the given location (independent per Site A / Site B)
  const checkLorryInsideStatus = useCallback((plateNumber, location = activeLocation) => {
    const compact = normalizeCompactPlate(plateNumber);
    if (!compact || compact.length <= 2) {
      return { isInside: false, activeMovement: null, movement: null };
    }
    const targetLoc = normalizeSiteLocation(location);

    const active = movements.find(m => {
      if (!isMovementActiveInside(m)) return false;
      if ((m.location || 'Site A') !== targetLoc) return false;
      return (
        normalizeCompactPlate(m.plate_number) === compact ||
        normalizeCompactPlate(m.vehicle_number) === compact ||
        normalizeCompactPlate(m.compact_plate) === compact
      );
    });

    return {
      isInside: Boolean(active),
      activeMovement: active || null,
      movement: active || null
    };
  }, [movements, activeLocation]);

  // Authoritative live DB check (MongoDB API -> Supabase fallback -> local normalized fallback), scoped per location
  const verifyLorryInsideStatusInDB = useCallback(async (plateNumber, location = activeLocation) => {
    const compact = normalizeCompactPlate(plateNumber);
    if (!compact || compact.length <= 2) {
      return { isInside: false, activeMovement: null, movement: null, verifiedFromDB: true };
    }
    const targetLoc = normalizeSiteLocation(location);

    try {
      const res = await apiFetch(`/api/movements/check-inside?plate=${encodeURIComponent(plateNumber)}&location=${encodeURIComponent(targetLoc)}`);
      if (res.ok) {
        const data = await res.json();
        if (data.success) {
          const active = data.activeMovement ? normalizeMovementRecord(data.activeMovement) : null;
          const isInside = Boolean(data.isInside && active && isMovementActiveInside(active));
          if (!isInside) {
            // Reconcile stale local cache if local state still marked this lorry inside at this location
            const hadStaleLocal = movements.some(
              m =>
                isMovementActiveInside(m) &&
                (m.location || 'Site A') === targetLoc &&
                (normalizeCompactPlate(m.plate_number) === compact ||
                  normalizeCompactPlate(m.vehicle_number) === compact)
            );
            if (hadStaleLocal) {
              refreshData();
            }
          }
          return {
            isInside,
            activeMovement: active,
            movement: active,
            verifiedFromDB: true
          };
        }
      }
    } catch (_) {
      // Fall through to Supabase or local check
    }

    if (isConfigured) {
      try {
        const { data: openRows, error } = await supabase
          .from('lorry_movements')
          .select('id, lorry_id, plate_number, vehicle_number, location, entry_time, in_time, exit_time, out_time, status, is_active_inside, remarks')
          .eq('is_active_inside', true)
          .is('exit_time', null);

        if (!error && Array.isArray(openRows)) {
          const matchedRow = openRows.find(row => {
            if (!isMovementActiveInside(row)) return false;
            if (normalizeSiteLocation(row.location) !== targetLoc) return false;
            return (
              normalizeCompactPlate(row.plate_number) === compact ||
              normalizeCompactPlate(row.vehicle_number) === compact
            );
          });
          const active = matchedRow ? normalizeMovementRecord(matchedRow) : null;
          return {
            isInside: Boolean(active),
            activeMovement: active,
            movement: active,
            verifiedFromDB: true
          };
        }
      } catch (_) {}
    }

    const fallback = checkLorryInsideStatus(plateNumber, targetLoc);
    return { ...fallback, verifiedFromDB: false };
  }, [movements, activeLocation, isConfigured, refreshData, checkLorryInsideStatus]);

  // Calculate trip count today at target location for intimating 2nd trip, 3rd trip
  const getLorryTripInfo = useCallback((plateNumber, location = activeLocation) => {
    const raw = (plateNumber || '').trim().toUpperCase();
    const compact = raw.replace(/\s+/g, '');
    if (!compact || compact === 'TN') {
      return { totalTrips: 0, nextTripNumber: 1, isReturning: false, previousMovements: [] };
    }
    const targetLoc = normalizeSiteLocation(location);

    const matched = movements.filter(m => {
      if ((m.location || 'Site A') !== targetLoc) return false;
      const p = (m.plate_number || '').toUpperCase().replace(/\s+/g, '');
      return p === compact && (isToday(new Date(m.in_time || m.entry_time)));
    });

    const totalTrips = matched.length;
    const nextTripNumber = totalTrips + 1;
    const isReturning = totalTrips > 0;

    return {
      totalTrips,
      nextTripNumber,
      isReturning,
      previousMovements: matched
    };
  }, [movements, activeLocation]);

  // Stats
  const stats = useMemo(() => {
    const inside_now = activeLorries.length;
    let today_in = 0;
    let today_out = 0;

    const counts = {};
    movements.forEach(m => {
      const entryDate = new Date(m.in_time || m.entry_time);
      if (isToday(entryDate)) {
        today_in++;
        const c = (m.plate_number || '').toUpperCase().replace(/\s+/g, '');
        if (c) counts[c] = (counts[c] || 0) + 1;
      }
      if (m.out_time || m.exit_time) {
        const exitDate = new Date(m.out_time || m.exit_time);
        if (isToday(exitDate)) {
          today_out++;
        }
      }
    });

    const total_vehicles_today = Object.keys(counts).length;
    const multi_trip_vehicles_today = Object.values(counts).filter(c => c >= 2).length;

    return {
      inside_now,
      today_in,
      today_out,
      total_vehicles_today,
      multi_trip_vehicles_today,
      total_lorries_registered: total_vehicles_today
    };
  }, [activeLorries, movements]);

  // ============================================================================
  // RECORD ARRIVAL (IN)
  // Authoritative server-side duplicate check + immediate state update (no blocking full refresh)
  // ============================================================================
  const recordEntry = async (data) => {
    const rawPlate = data.plateNumber || data.vehicle_number || '';
    const normPlate = formatLorryNumber(rawPlate) || rawPlate.trim().toUpperCase();
    const compactPlate = normalizeCompactPlate(normPlate);
    const targetLoc = normalizeSiteLocation(data.location || activeLocation);

    if (!normPlate || compactPlate.length <= 2) {
      return { success: false, error: 'Vehicle number is required.' };
    }

    const opKey = `in:${compactPlate}:${targetLoc}`;
    if (inFlightOpsRef.current.has(opKey)) {
      return { success: false, error: `Entry submission already in progress for this vehicle at ${targetLoc}.` };
    }
    inFlightOpsRef.current.add(opKey);

    const clientOpId = data.clientOperationId || data.client_op_id || createClientOpId('in');
    setIsSyncing(true);

    try {
      // Send directly to authoritative cloud API (executes location-scoped active-IN + concurrency guard)
      const res = await apiFetch('/api/movements/in', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { 'Authorization': `Bearer ${authToken}` } : {})
        },
        body: JSON.stringify({
          client_op_id: clientOpId,
          plate_number: normPlate,
          plateNumber: normPlate,
          vehicle_number: normPlate,
          vehicleNumber: normPlate,
          location: targetLoc,
          entryGate: data.entryGate || targetLoc,
          wheel_type: data.wheelType || data.wheel_type || '12 Wheel',
          vehicle_type: data.vehicleType || data.vehicle_type || '12 Wheel',
          driver_name: (data.driverName || data.driver_name || '').trim(),
          driver_phone: (data.driverPhone || data.driver_phone || '').trim(),
          staff_name: profile?.full_name || profile?.name || 'Gate Security Staff',
          created_by: profile?.full_name || profile?.name || 'Gate Security Staff',
          remarks: (data.remarks || data.entryNotes || '').trim(),
          team: (data.team || data.team_name || '').trim(),
          team_name: (data.team_name || data.team || '').trim(),
          team_id: data.team_id || '',
          entryTime: data.entryTime,
        })
      });

      const result = await res.json().catch(() => ({}));

      if (!res.ok || !result.success) {
        if (res.status === 409) {
          // Reconcile client state cleanly in background if server detected active visit
          refreshData();
        }
        setIsSyncing(false);
        return { success: false, error: result.error || 'Failed to record entry.' };
      }

      const applied = result.movement ? upsertMovementInState(result.movement) : null;
      if (!applied) {
        await refreshData();
      }
      setIsSyncing(false);
      return { success: true, movement: applied || result.movement };
    } catch (err) {
      console.error('[Record IN] Error:', err);
      // Never silently drop a failed network IN operation: queue idempotently for replay
      const localCheck = checkLorryInsideStatus(normPlate, targetLoc);
      if (localCheck.isInside) {
        setIsSyncing(false);
        return {
          success: false,
          error: `Duplicate active IN: Vehicle ${normPlate} is already marked inside ${targetLoc} locally.`
        };
      }
      const pendingMov = normalizeMovementRecord({
        id: `offline_${clientOpId}`,
        client_op_id: clientOpId,
        plate_number: normPlate,
        vehicle_number: compactPlate,
        compact_plate: compactPlate,
        location: targetLoc,
        entry_gate: targetLoc,
        entry_time: data.entryTime || new Date().toISOString(),
        exit_time: null,
        out_time: null,
        remarks: (data.remarks || data.entryNotes || '').trim(),
        team: (data.team || data.team_name || 'Team 1').trim(),
        team_name: (data.team_name || data.team || 'Team 1').trim(),
        team_id: data.team_id || '',
        status: 'inside',
        is_active_inside: true,
        is_pending_sync: true
      });
      enqueueOfflineOp({
        type: 'IN',
        client_op_id: clientOpId,
        createdAt: Date.now(),
        optimisticMovement: pendingMov,
        payload: {
          plate_number: normPlate,
          plateNumber: normPlate,
          vehicle_number: normPlate,
          vehicleNumber: normPlate,
          location: targetLoc,
          entryGate: targetLoc,
          wheel_type: data.wheelType || data.wheel_type || '12 Wheel',
          vehicle_type: data.vehicleType || data.vehicle_type || '12 Wheel',
          driver_name: (data.driverName || data.driver_name || '').trim(),
          driver_phone: (data.driverPhone || data.driver_phone || '').trim(),
          staff_name: profile?.full_name || profile?.name || 'Gate Security Staff',
          created_by: profile?.full_name || profile?.name || 'Gate Security Staff',
          remarks: (data.remarks || data.entryNotes || '').trim(),
          team: (data.team || data.team_name || '').trim(),
          team_name: (data.team_name || data.team || '').trim(),
          team_id: data.team_id || '',
          entryTime: data.entryTime || new Date().toISOString(),
        }
      });
      upsertMovementInState(pendingMov);
      setSyncStatus('offline');
      setIsSyncing(false);
      return { success: true, movement: pendingMov, queuedOffline: true };
    } finally {
      inFlightOpsRef.current.delete(opKey);
    }
  };

  // ============================================================================
  // RECORD DEPARTURE (OUT)
  // Atomic server update + immediate authoritative state splice
  // ============================================================================
  const recordExit = async (data) => {
    const movementId = data.movementId || data.movement_id || data.id;
    const rawPlate = data.plateNumber || data.plate_number;

    if (!movementId) {
      return { success: false, error: 'Movement ID is required to record exit.' };
    }

    const opKey = `out:${movementId}`;
    if (inFlightOpsRef.current.has(opKey)) {
      return { success: false, error: 'Exit submission already in progress for this vehicle.' };
    }
    inFlightOpsRef.current.add(opKey);

    const clientOpId = data.clientOperationId || data.client_op_id || createClientOpId('out');
    setIsSyncing(true);

    try {
      const res = await apiFetch('/api/movements/out', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { 'Authorization': `Bearer ${authToken}` } : {})
        },
        body: JSON.stringify({
          client_op_id: clientOpId,
          movementId: movementId,
          movement_id: movementId,
          id: movementId,
          plate_number: rawPlate,
          vehicle_number: rawPlate,
          exitTime: data.exitTime,
          exitGate: data.exitGate || data.location || activeLocation,
          staff_name: profile?.full_name || profile?.name || 'Gate Security Staff',
          remarks: (data.exitRemarks || data.exitNotes || data.remarks || '').trim()
        })
      });

      const result = await res.json().catch(() => ({}));

      if (!res.ok || !result.success) {
        if (res.status === 409) {
          refreshData();
        }
        setIsSyncing(false);
        return { success: false, error: result.error || 'Failed to record departure.' };
      }

      const applied = result.movement ? upsertMovementInState(result.movement) : null;
      if (!applied) {
        await refreshData();
      }
      setIsSyncing(false);
      return { success: true, movement: applied || result.movement };
    } catch (err) {
      console.error('[Record OUT] Error:', err);
      // Queue offline OUT safely using unique client_op_id for idempotent replay on reconnect
      const exitIso = data.exitTime || new Date().toISOString();
      enqueueOfflineOp({
        type: 'OUT',
        client_op_id: clientOpId,
        createdAt: Date.now(),
        payload: {
          movementId,
          movement_id: movementId,
          id: movementId,
          plate_number: rawPlate,
          vehicle_number: rawPlate,
          exitTime: exitIso,
          staff_name: profile?.full_name || profile?.name || 'Gate Security Staff',
          remarks: (data.exitRemarks || data.exitNotes || data.remarks || '').trim()
        }
      });
      setMovements(prev =>
        prev.map(m =>
          m.id === movementId || m._id === movementId
            ? normalizeMovementRecord({ ...m, exit_time: exitIso, out_time: exitIso, status: 'OUT', is_active_inside: false, is_pending_sync: true })
            : m
        )
      );
      setSyncStatus('offline');
      setIsSyncing(false);
      return { success: true, queuedOffline: true };
    } finally {
      inFlightOpsRef.current.delete(opKey);
    }
  };

  // ============================================================================
  // ADMIN OPERATIONS: UPDATE / DELETE / CLEAR / RESET
  // ============================================================================
  const updateMovement = async (movementId, updatedFields) => {
    if (!profile || profile.role !== 'admin') {
      return { success: false, error: 'Access Denied: Only Admin can edit records.' };
    }

    try {
      const res = await apiFetch(`/api/movements/${movementId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          plate_number: updatedFields.plate_number,
          remarks: updatedFields.remarks || updatedFields.entry_notes,
          in_time: updatedFields.entry_time || updatedFields.in_time,
          out_time: updatedFields.exit_time || updatedFields.out_time,
          team_name: updatedFields.team_name,
          team_id: updatedFields.team_id,
          ...(updatedFields.location ? { location: normalizeSiteLocation(updatedFields.location) } : {})
        })
      });

      const result = await res.json();
      if (res.ok && result.success) {
        if (result.movement) {
          upsertMovementInState(result.movement);
        } else {
          await refreshData();
        }
        return { success: true };
      }
      return { success: false, error: result.error || 'Failed to update record.' };
    } catch (err) {
      return { success: false, error: err.message };
    }
  };

  const deleteMovement = async (movementId) => {
    if (!profile || profile.role !== 'admin') {
      return { success: false, error: 'Access Denied: Only Admin can delete records.' };
    }
    if (!movementId) {
      return { success: false, error: 'Movement ID is required.' };
    }

    const opKey = `del_${movementId}`;
    if (inFlightOpsRef.current.has(opKey)) {
      return { success: false, error: 'Deletion already in progress.' };
    }
    inFlightOpsRef.current.add(opKey);

    try {
      const res = await apiFetch(`/api/movements/${encodeURIComponent(movementId)}`, {
        method: 'DELETE'
      });
      const result = await res.json().catch(() => ({}));
      if (res.ok && result.success) {
        movementsEtagRef.current = null;
        setMovements(prev => {
          const next = prev.filter(m => m.id !== movementId && m._id !== movementId);
          movementsDigestRef.current = computeMovementsDigest(next);
          return next;
        });
        return { success: true };
      }
      if (res.status === 404) {
        setMovements(prev => {
          const next = prev.filter(m => m.id !== movementId && m._id !== movementId);
          movementsDigestRef.current = computeMovementsDigest(next);
          return next;
        });
        return { success: true };
      }
      return { success: false, error: result.error || 'Failed to delete record.' };
    } catch (err) {
      return { success: false, error: err.message || 'Network error while deleting record.' };
    } finally {
      inFlightOpsRef.current.delete(opKey);
    }
  };

  const deleteMultipleMovements = async (movementIds) => {
    if (!profile || profile.role !== 'admin') {
      return { success: false, error: 'Access Denied: Only Admin can delete records.' };
    }
    if (!Array.isArray(movementIds) || movementIds.length === 0) {
      return { success: false, error: 'No movements selected for deletion.' };
    }
    if (inFlightOpsRef.current.has('batch_del')) {
      return { success: false, error: 'Batch deletion already in progress.' };
    }
    inFlightOpsRef.current.add('batch_del');
    const idSet = new Set(movementIds);

    try {
      const res = await apiFetch('/api/movements/batch-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: movementIds })
      });
      const result = await res.json().catch(() => ({}));
      if (res.ok && result.success) {
        movementsEtagRef.current = null;
        setMovements(prev => {
          const next = prev.filter(m => !idSet.has(m.id));
          movementsDigestRef.current = computeMovementsDigest(next);
          return next;
        });
        return { success: true, count: result.deletedCount ?? movementIds.length };
      }

      if (res.status !== 404 && res.status !== 405) {
        return { success: false, error: result.error || 'Failed to delete selected movements.' };
      }

      // Parallel fallback if batch endpoint is unavailable
      const fallbackResults = await Promise.all(
        movementIds.map(id =>
          apiFetch(`/api/movements/${encodeURIComponent(id)}`, { method: 'DELETE' })
            .then(r => (r.ok ? id : null))
            .catch(() => null)
        )
      );
      const deletedSet = new Set(fallbackResults.filter(Boolean));
      setMovements(prev => {
        const next = prev.filter(m => !deletedSet.has(m.id));
        movementsDigestRef.current = computeMovementsDigest(next);
        return next;
      });
      return {
        success: deletedSet.size > 0,
        count: deletedSet.size,
        error: deletedSet.size === 0 ? 'Failed to delete selected movements.' : undefined
      };
    } catch (err) {
      return { success: false, error: err.message || 'Network error during batch delete.' };
    } finally {
      inFlightOpsRef.current.delete('batch_del');
    }
  };

  // Assign or update Duty Team on any movement (await DB result; rollback on failure)
  const assignMovementTeam = async (movementId, teamName, teamId = null) => {
    const raw = (teamName || '').toString().trim();
    const normalizedTeam = raw ? (/^\d+$/.test(raw) ? `Team ${raw}` : raw) : 'Team 1';

    let previousList = null;
    setMovements(prev => {
      previousList = prev;
      return prev.map(m => {
        if (m.id === movementId || m._id === movementId) {
          return {
            ...m,
            team_name: normalizedTeam,
            team: normalizedTeam,
            team_id: teamId !== null ? teamId : (m.team_id || '')
          };
        }
        return m;
      });
    });

    try {
      const res = await apiFetch(`/api/movements/${movementId}/team`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          team_name: normalizedTeam,
          team: normalizedTeam,
          team_id: teamId || ''
        })
      });

      const result = await res.json().catch(() => ({}));
      if (res.ok && result.success !== false) {
        movementsEtagRef.current = null;
        if (result.movement) {
          upsertMovementInState(result.movement);
        }
        return { success: true, team: normalizedTeam };
      }

      if (previousList) {
        setMovements(previousList);
      }
      return { success: false, error: result.error || 'Failed to update Duty Team.' };
    } catch (err) {
      if (previousList) {
        setMovements(previousList);
      }
      return { success: false, error: err.message || 'Network error while updating Duty Team.' };
    }
  };

  const clearDailyData = async () => {
    if (!profile || profile.role !== 'admin') {
      return { success: false, error: 'Access Denied: Only Admin can clear data.' };
    }

    const todayIST = getTodayISTStr();
    const recordsToClear = movements.filter(m => getMovementISTDate(m) === todayIST);

    try {
      const res = await apiFetch('/api/clear-today', { method: 'POST' });
      const result = await res.json().catch(() => ({}));
      if (!res.ok || !result.success) {
        return { success: false, error: result.error || 'Failed to clear daily data.' };
      }

      if (recordsToClear.length > 0) {
        saveUndoSnapshot({
          action: 'CLEAR_TODAY',
          label: "Today's Data",
          timestamp: Date.now(),
          records: recordsToClear,
          count: recordsToClear.length
        });
      }

      movementsEtagRef.current = null;
      setMovements(prev => {
        const remaining = prev.filter(m => getMovementISTDate(m) !== todayIST);
        movementsDigestRef.current = computeMovementsDigest(remaining);
        return remaining;
      });
      return { success: true, count: result.cleared ?? recordsToClear.length };
    } catch (err) {
      return { success: false, error: err.message || 'Network error while clearing daily data.' };
    }
  };

  const resetAllRecords = async () => {
    if (!profile || profile.role !== 'admin') {
      return { success: false, error: 'Access Denied: Only Admin can reset records.' };
    }

    const recordsToClear = [...movements];
    try {
      const res = await apiFetch('/api/reset-all', { method: 'POST' });
      const result = await res.json().catch(() => ({}));
      if (!res.ok || !result.success) {
        return { success: false, error: result.error || 'Failed to reset records.' };
      }

      if (recordsToClear.length > 0) {
        saveUndoSnapshot({
          action: 'RESET_ALL',
          label: 'All Movements Database',
          timestamp: Date.now(),
          records: recordsToClear,
          count: recordsToClear.length
        });
      }

      movementsEtagRef.current = null;
      movementsDigestRef.current = computeMovementsDigest([]);
      setMovements([]);
      return { success: true, count: recordsToClear.length };
    } catch (err) {
      return { success: false, error: err.message || 'Network error while resetting records.' };
    }
  };

  // Restore movements from an Undo snapshot or custom records list
  const restoreMovements = async (customRecords) => {
    if (!profile || profile.role !== 'admin') {
      return { success: false, error: 'Access Denied: Only Admin can restore records.' };
    }

    const recordsToRestore = customRecords || undoSnapshot?.records;
    if (!recordsToRestore || recordsToRestore.length === 0) {
      return { success: false, error: 'No backup records found to restore.' };
    }

    try {
      const res = await apiFetch('/api/movements/bulk-restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ movements: recordsToRestore })
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok || !result.success) {
        return { success: false, error: result.error || 'Failed to restore movements.' };
      }

      movementsEtagRef.current = null;
      setMovements(prev => {
        const map = new Map(prev.map(m => [m.id, m]));
        recordsToRestore.forEach(m => map.set(m.id, normalizeMovementRecord(m)));
        const merged = Array.from(map.values()).sort(
          (a, b) => new Date(b.entry_time || 0) - new Date(a.entry_time || 0)
        );
        movementsDigestRef.current = computeMovementsDigest(merged);
        return merged;
      });
      saveUndoSnapshot(null);
      return { success: true, count: result.restoredCount ?? recordsToRestore.length };
    } catch (err) {
      return { success: false, error: err.message || 'Network error while restoring movements.' };
    }
  };

  // ============================================================================
  // TEAM MANAGEMENT (Add, Edit, Delete, Toggle Enable/Disable)
  // Authoritative DB confirmation before reporting success
  // ============================================================================
  const addTeam = async (teamData) => {
    const name = (teamData.name || '').trim();
    if (!name) return { success: false, error: 'Team name is required.' };
    const members = (teamData.members || '').trim() || 'Unassigned';
    const isActive = teamData.is_active !== undefined ? Boolean(teamData.is_active) : (teamData.isActive !== undefined ? Boolean(teamData.isActive) : true);

    try {
      const res = await apiFetch('/api/teams', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, members, is_active: isActive })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success && data.team) {
        setTeams(prev => [...prev, data.team]);
        return { success: true, team: data.team };
      }
      return { success: false, error: data.error || 'Failed to create team.' };
    } catch (err) {
      return { success: false, error: err.message || 'Network error while creating team.' };
    }
  };

  const updateTeam = async (id, updateData) => {
    try {
      const res = await apiFetch(`/api/teams/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updateData)
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success && data.team) {
        setTeams(prev => prev.map(t => (t.id === id ? data.team : t)));
        return { success: true, team: data.team };
      }
      return { success: false, error: data.error || 'Failed to update team.' };
    } catch (err) {
      return { success: false, error: err.message || 'Network error while updating team.' };
    }
  };

  const deleteTeam = async (id) => {
    try {
      const res = await apiFetch(`/api/teams/${id}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setTeams(prev => prev.filter(t => t.id !== id));
        return { success: true };
      }
      return { success: false, error: data.error || 'Failed to delete team.' };
    } catch (err) {
      return { success: false, error: err.message || 'Network error while deleting team.' };
    }
  };

  const toggleTeamStatus = async (id) => {
    const existing = teams.find(t => t.id === id);
    if (!existing) return { success: false, error: 'Team not found' };
    const nextStatus = !existing.is_active;
    return await updateTeam(id, { is_active: nextStatus });
  };

  // ============================================================================
  // VEHICLE STATES MANAGEMENT (TN DEFAULT, AP, AND CUSTOM KA, KL, ETC.)
  // ============================================================================
  const addState = (newState) => {
    const code = (newState.code || '').trim().toUpperCase();
    if (!code || code.length !== 2 || !/^[A-Z]{2}$/.test(code)) {
      throw new Error('State code must be strictly 2 letters (e.g. KA, KL)');
    }
    if (states.some(s => s.code === code)) {
      throw new Error(`State ${code} already exists in registry.`);
    }

    const created = {
      code,
      name: (newState.name || code).trim(),
      is_default: !!newState.is_default,
      is_active: newState.is_active ?? true,
      description: (newState.description || '').trim()
    };

    setStates(prev => {
      let list = [...prev];
      if (created.is_default) {
        list = list.map(s => ({ ...s, is_default: false }));
      }
      return [...list, created];
    });
    return created;
  };

  const updateState = (code, updatedFields) => {
    setStates(prev => prev.map(s => {
      if (s.code === code) {
        return { ...s, ...updatedFields };
      }
      if (updatedFields.is_default && s.code !== code) {
        return { ...s, is_default: false };
      }
      return s;
    }));
  };

  const deleteState = (code) => {
    if (code === 'TN') {
      throw new Error('Default state TN cannot be deleted.');
    }
    setStates(prev => {
      const remaining = prev.filter(s => s.code !== code);
      // Ensure at least one default state remains
      if (!remaining.some(s => s.is_default) && remaining.length > 0) {
        remaining[0].is_default = true;
      }
      return remaining;
    });
  };

  const setDefaultState = (code) => {
    setStates(prev => prev.map(s => ({
      ...s,
      is_default: s.code === code,
      is_active: s.code === code ? true : s.is_active
    })));
  };

  const toggleStateStatus = (code) => {
    setStates(prev => prev.map(s => {
      if (s.code === code) {
        if (s.is_default && s.is_active) {
          throw new Error('Default operating state cannot be deactivated.');
        }
        return { ...s, is_active: !s.is_active };
      }
      return s;
    }));
  };

  const syncTripTiersToBackend = (nextTiers) => {
    apiFetch('/api/trip-tiers', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tripTiers: nextTiers })
    }).catch(() => {});
  };

  // Trip Tiers Management (Default 1–5, add or remove any trip category in Admin Panel)
  const addTripTier = (customTier = null, customLabel = '') => {
    const currentMax = tripTiers.length > 0 ? Math.max(...tripTiers.map(t => t.tier)) : 0;
    const nextTierNum = customTier ? parseInt(customTier, 10) : currentMax + 1;
    if (isNaN(nextTierNum) || nextTierNum < 1) {
      throw new Error('Trip number must be 1 or greater.');
    }
    if (tripTiers.some(t => t.tier === nextTierNum)) {
      throw new Error(`Trip Tier ${nextTierNum} already exists.`);
    }
    const ord = nextTierNum % 10 === 1 && nextTierNum % 100 !== 11 ? 'st'
      : nextTierNum % 10 === 2 && nextTierNum % 100 !== 12 ? 'nd'
      : nextTierNum % 10 === 3 && nextTierNum % 100 !== 13 ? 'rd' : 'th';
    const label = customLabel || `${nextTierNum}${ord} Trip`;
    const newTiers = [
      ...tripTiers,
      { tier: nextTierNum, label, is_system: nextTierNum <= 5, is_active: true }
    ].sort((a, b) => a.tier - b.tier);

    setTripTiers(newTiers);
    syncTripTiersToBackend(newTiers);
  };

  const deleteTripTier = (tierNumber) => {
    const num = parseInt(tierNumber, 10);
    if (tripTiers.length <= 1) {
      throw new Error('At least one trip category must remain.');
    }
    const nextTiers = tripTiers.filter(t => t.tier !== num);
    setTripTiers(nextTiers);
    syncTripTiersToBackend(nextTiers);
  };

  const resetTripTiers = () => {
    setTripTiers(INITIAL_TRIP_TIERS);
    syncTripTiersToBackend(INITIAL_TRIP_TIERS);
  };

  // Deduplicated live + archived movements for historical reports, 7-day trend, and audit PDFs
  const historicalMovements = useMemo(
    () => reconstructArchivedMovements(weeklySummaries, movements),
    [weeklySummaries, movements]
  );

  // Lorries mock list for directory fallback
  const lorries = useMemo(() => {
    const map = new Map();
    movements.forEach(m => {
      const p = m.plate_number;
      if (p && !map.has(p)) {
        map.set(p, {
          id: `lry_${p}`,
          plate_number: p,
          is_currently_inside: m.is_active_inside,
          total_completed_visits: m.trip_number || 1
        });
      }
    });
    return Array.from(map.values());
  }, [movements]);

  return (
    <LorryDataContext.Provider
      value={{
        movements,
        weeklySummaries,
        historicalMovements,
        activeLorries,
        activeLocation,
        setActiveLocation,
        siteLocations: SITE_LOCATIONS,
        lorries,
        teams,
        states,
        stats,
        isLoading,
        isSyncing,
        syncStatus,
        lastSyncTime,
        pendingSyncCount: offlineQueue.length,
        offlineSyncNotice,
        dismissOfflineSyncNotice: () => setOfflineSyncNotice(null),
        refreshData,
        recordEntry,
        recordExit,
        checkLorryInsideStatus,
        verifyLorryInsideStatusInDB,
        getLorryTripInfo,
        updateMovement,
        deleteMovement,
        deleteMultipleMovements,
        clearDailyData,
        resetAllRecords,
        undoSnapshot,
        restoreMovements,
        dismissUndoSnapshot,
        addTeam,
        updateTeam,
        deleteTeam,
        toggleTeamStatus,
        assignMovementTeam,
        addState,
        updateState,
        deleteState,
        setDefaultState,
        toggleStateStatus,
        tripTiers,
        addTripTier,
        deleteTripTier,
        resetTripTiers
      }}
    >
      {children}
    </LorryDataContext.Provider>
  );
};

export const useLorryData = () => {
  const context = useContext(LorryDataContext);
  if (!context) {
    throw new Error('useLorryData must be used within a LorryDataProvider');
  }
  return context;
};
