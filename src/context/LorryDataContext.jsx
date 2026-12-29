import React, { createContext, useContext, useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { getSupabaseClient, getSupabaseConfig } from '../lib/supabase';
import { useAuth } from './AuthContext';
import { formatLorryNumber } from '../utils/vehicleFormatter';
import { apiFetch, apiUrl } from '../utils/api';
import { reconstructArchivedMovements } from '../utils/reportCalculator';
import { sortTeamsInOrder } from '../utils/teamOrder';
import {
  normalizeSiteScopeValue,
  readPersistedSiteScope,
  persistSiteScope
} from '../utils/siteTheme';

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
export const SITE_LOCATIONS = ['Site A', 'Site B', 'Site C', 'Site D', 'Site E', 'UNIQUE'];

export function normalizeSiteLocation(val) {
  const trimmed = String(val || '').trim();
  if (!trimmed) return 'Site A';
  const raw = trimmed.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!raw || raw === 'SITEA' || raw === 'LOCATIONA' || raw === 'LOCA' || raw === '1') return 'Site A';
  if (raw === 'SITEB' || raw === 'LOCATIONB' || raw === 'LOCB' || raw === '2') return 'Site B';
  if (raw === 'SITEC' || raw === 'LOCATIONC' || raw === 'LOCC' || raw === '3') return 'Site C';
  if (raw === 'SITED' || raw === 'LOCATIOND' || raw === 'LOCD' || raw === '4') return 'Site D';
  if (raw === 'SITEE' || raw === 'LOCATIONE' || raw === 'LOCE' || raw === '5') return 'Site E';
  if (raw === 'SITEUNIQUE' || raw === 'UNIQUE' || raw === 'LOCATIONUNIQUE' || raw === 'LOCUNIQUE') return 'UNIQUE';
  return trimmed;
}

function toISTDateStrFast(dateInput) {
  if (!dateInput) return '';
  const ms = typeof dateInput === 'number'
    ? dateInput
    : (dateInput instanceof Date ? dateInput.getTime() : Date.parse(dateInput));
  if (isNaN(ms)) return '';
  const ist = new Date(ms + IST_OFFSET_MS);
  return `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, '0')}-${String(ist.getUTCDate()).padStart(2, '0')}`;
}

function normalizeMovementRecord(m) {
  if (!m) return null;
  if (
    m._normVer === 3 &&
    m._istDate !== undefined &&
    m._exitIstDate !== undefined &&
    m._entryMs !== undefined &&
    m._exitMs !== undefined &&
    m.compact_plate !== undefined
  ) {
    return m;
  }
  const entryTime = m.entry_time || m.in_time || m.created_at;
  const exitTime = m.exit_time || m.out_time || null;
  const isInside = isMovementActiveInside(m);
  const rawPlate = m.plate_number || m.vehicle_number || '';
  let _istDate = m._istDate || '';
  let _istHour = typeof m._istHour === 'number' ? m._istHour : -1;
  let _entryMs = typeof m._entryMs === 'number' ? m._entryMs : 0;
  if (entryTime && (!_istDate || _istHour < 0 || !_entryMs)) {
    const ms = typeof entryTime === 'number' ? entryTime : Date.parse(entryTime);
    if (!isNaN(ms)) {
      _entryMs = ms;
      if (!_istDate || _istHour < 0) {
        const ist = new Date(ms + IST_OFFSET_MS);
        _istDate = `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, '0')}-${String(ist.getUTCDate()).padStart(2, '0')}`;
        _istHour = ist.getUTCHours();
      }
    }
  }
  let _exitMs = typeof m._exitMs === 'number' ? m._exitMs : 0;
  if (exitTime && !_exitMs) {
    const ems = typeof exitTime === 'number' ? exitTime : Date.parse(exitTime);
    if (!isNaN(ems)) _exitMs = ems;
  }
  const _exitIstDate = exitTime ? (m._exitIstDate || toISTDateStrFast(exitTime)) : '';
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
    _exitIstDate,
    _entryMs,
    _exitMs,
    _normVer: 3,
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
const CACHE_SCHEMA_VERSION = 3;
const MAX_PERSISTED_CACHE_RECORDS = 500;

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

function computeWeeklyDigest(summaries) {
  if (!Array.isArray(summaries) || summaries.length === 0) return '0';
  let sig = `${summaries.length}`;
  for (let i = 0; i < summaries.length; i++) {
    const s = summaries[i];
    sig += `|${s?.week_id || ''}:${s?.total_trips || 0}:${s?.archived_at || ''}`;
  }
  return sig;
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
  return toISTDateStrFast(Date.now());
}

function getYesterdayISTStr() {
  return toISTDateStrFast(Date.now() - 86400000);
}

function getMsUntilNextISTMidnight() {
  const istNowMs = Date.now() + IST_OFFSET_MS;
  const msIntoDay = istNowMs % 86400000;
  return Math.max(1000, 86400000 - msIntoDay + 150);
}

function resolveUserAllowedSites(profile, isAdmin, availableSites = SITE_LOCATIONS) {
  if (isAdmin) return availableSites;
  const rawList = profile?.allowed_sites || profile?.sites;
  if (Array.isArray(rawList) && rawList.length > 0) {
    const normalized = Array.from(new Set(rawList.map(normalizeSiteLocation).filter(Boolean)));
    if (normalized.length > 0) return normalized;
  }
  const single = profile?.assigned_site || profile?.site || profile?.location;
  if (single && String(single).trim().toUpperCase() !== 'ALL') {
    return [normalizeSiteLocation(single)];
  }
  return availableSites;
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

  const staffAllowedSites = useMemo(
    () => resolveUserAllowedSites(profile, isAdmin, SITE_LOCATIONS),
    [profile, isAdmin]
  );

  // Reactive IST date state so Inside Now, Today, and Recent OUT roll over cleanly at midnight
  const [todayIST, setTodayIST] = useState(getTodayISTStr);
  const [yesterdayIST, setYesterdayIST] = useState(getYesterdayISTStr);

  const syncISTCalendarDate = useCallback(() => {
    const nextToday = getTodayISTStr();
    const nextYesterday = getYesterdayISTStr();
    setTodayIST(prev => (prev === nextToday ? prev : nextToday));
    setYesterdayIST(prev => (prev === nextYesterday ? prev : nextYesterday));
    return nextToday;
  }, []);

  // Primary shared movements state (selectively hydrated by schemaVersion & active userId)
  const [movements, setMovements] = useState(readValidatedMovementCache);
  const [deletedMovements, setDeletedMovements] = useState([]);
  const [isLoadingDeleted, setIsLoadingDeleted] = useState(false);

  // Primary shared teams state (configured with Team 1 & 2 enabled, Team 3 & 4 disabled; strictly ordered)
  const [teams, setTeams] = useState(() => {
    try {
      const cached = localStorage.getItem(LOCAL_TEAMS_KEY);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) return sortTeamsInOrder(parsed);
      }
    } catch (_) {}
    return sortTeamsInOrder(INITIAL_TEAMS);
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

  // Dynamically discover all configured/observed sites (Site A, Site B, Site C, etc.)
  const siteLocations = useMemo(() => {
    const discovered = new Set(SITE_LOCATIONS);
    for (let i = 0; i < staffAllowedSites.length; i++) {
      if (staffAllowedSites[i]) discovered.add(staffAllowedSites[i]);
    }
    for (let i = 0; i < movements.length; i++) {
      const loc = movements[i]?.location;
      if (loc) discovered.add(normalizeSiteLocation(loc));
    }
    for (let w = 0; w < weeklySummaries.length; w++) {
      const sum = weeklySummaries[w];
      if (sum?.site_counts && typeof sum.site_counts === 'object') {
        Object.keys(sum.site_counts).forEach(k => {
          if (k) discovered.add(normalizeSiteLocation(k));
        });
      }
    }
    return Array.from(discovered);
  }, [staffAllowedSites, movements, weeklySummaries]);

  const allowedSites = useMemo(
    () => (isAdmin ? siteLocations : staffAllowedSites),
    [isAdmin, siteLocations, staffAllowedSites]
  );
  const canAccessAllSites = useMemo(() => isAdmin || allowedSites.length > 1, [isAdmin, allowedSites]);

  // Active Gate Site Location ('Site A' | 'Site B' | configured sites), persisted per device without triggering API refetches
  const [activeLocation, setActiveLocationState] = useState(() => {
    try {
      const saved = localStorage.getItem(LOCAL_ACTIVE_LOCATION_KEY);
      return saved ? normalizeSiteLocation(saved) : 'Site A';
    } catch {
      return 'Site A';
    }
  });

  // Selected Site Filter / View Scope ('ALL' | 'Site A' | ... | 'Site UNIQUE'), persisted across refreshes & page navigation
  const [rawSelectedSiteScope, setRawSelectedSiteScope] = useState(() =>
    readPersistedSiteScope(typeof localStorage !== 'undefined' ? localStorage : null, 'ALL', normalizeSiteLocation)
  );

  const selectedSiteScope = useMemo(() => {
    if (rawSelectedSiteScope === 'ALL') {
      return canAccessAllSites ? 'ALL' : (allowedSites[0] || 'Site A');
    }
    if (allowedSites.includes(rawSelectedSiteScope)) {
      return rawSelectedSiteScope;
    }
    return canAccessAllSites ? 'ALL' : (allowedSites[0] || 'Site A');
  }, [rawSelectedSiteScope, canAccessAllSites, allowedSites]);

  useEffect(() => {
    if (allowedSites.length === 1 && activeLocation !== allowedSites[0]) {
      setActiveLocationState(allowedSites[0]);
    }
  }, [allowedSites, activeLocation]);

  const setActiveLocation = useCallback((nextLoc) => {
    const normalized = normalizeSiteLocation(nextLoc);
    const permitted = allowedSites.includes(normalized) ? normalized : allowedSites[0];
    setActiveLocationState(permitted);
    try {
      localStorage.setItem(LOCAL_ACTIVE_LOCATION_KEY, permitted);
    } catch (_) {}
  }, [allowedSites]);

  const setSelectedSiteScope = useCallback((nextScope) => {
    const norm = normalizeSiteScopeValue(nextScope, normalizeSiteLocation);
    if (!norm) return;
    let resolved = norm;
    if (resolved === 'ALL') {
      if (!canAccessAllSites) {
        resolved = allowedSites[0] || 'Site A';
      }
    } else if (!allowedSites.includes(resolved)) {
      resolved = canAccessAllSites ? 'ALL' : (allowedSites[0] || 'Site A');
    }
    setRawSelectedSiteScope(resolved);
    persistSiteScope(typeof localStorage !== 'undefined' ? localStorage : null, resolved, normalizeSiteLocation);
    if (resolved !== 'ALL') {
      setActiveLocationState(resolved);
      try {
        localStorage.setItem(LOCAL_ACTIVE_LOCATION_KEY, resolved);
      } catch (_) {}
    }
  }, [allowedSites, canAccessAllSites]);

  const [isLoading, setIsLoading] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isInitialSyncPending, setIsInitialSyncPending] = useState(() => {
    try {
      return Boolean(localStorage.getItem('fleetgate_auth_token'));
    } catch {
      return false;
    }
  });
  const [isHistoryLoading, setIsHistoryLoading] = useState(false);
  const [historyProgress, setHistoryProgress] = useState({ loaded: 0, total: 0 });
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
  const bgAbortRef = useRef(null);
  const bgTimerRef = useRef(null);
  const syncRequestSeqRef = useRef(0);
  const consecutiveErrorsRef = useRef(0);
  const lastConfigSyncRef = useRef(0);
  const fullHistoryLoadedRef = useRef(false);
  const movementsDigestRef = useRef('');
  const lastPersistedCacheDigestRef = useRef('');
  const lastPersistedWeeklyDigestRef = useRef('');
  const movementsRef = useRef(movements);
  movementsRef.current = movements;
  const movementsCountRef = useRef(movements.length);
  movementsCountRef.current = movements.length;
  const movementsEtagRef = useRef({ url: null, etag: null });
  const lastDeltaCursorRef = useRef(null);
  const lastUserActivityRef = useRef(Date.now());
  const offlineQueueRef = useRef(offlineQueue);
  offlineQueueRef.current = offlineQueue;

  const advanceDeltaCursor = useCallback((records, serverTimeIso = null) => {
    let maxMs = serverTimeIso ? Date.parse(serverTimeIso) : 0;
    if (isNaN(maxMs)) maxMs = 0;
    if (Array.isArray(records)) {
      for (let i = 0; i < records.length; i++) {
        const r = records[i];
        const ts = Math.max(
          Date.parse(r?.updated_at || '') || 0,
          Date.parse(r?.entry_time || '') || 0
        );
        if (ts > maxMs) maxMs = ts;
      }
    }
    if (maxMs > 0) {
      // 5s overlap protects against sub-second write ordering across serverless instances
      lastDeltaCursorRef.current = new Date(Math.max(0, maxMs - 5000)).toISOString();
    }
  }, []);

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
    movementsEtagRef.current = { url: null, etag: null };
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

  // Global Permit Team verification access control (Admin-managed toggle synced via /api/settings/permit-access)
  const [permitAccessEnabled, setPermitAccessEnabled] = useState(true);
  const [permitAccessMeta, setPermitAccessMeta] = useState({ updated_at: null, updated_by: null });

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

  // Cache locally as a bounded offline fallback only when movements actually change
  useEffect(() => {
    if (!isAuthenticated || !profile?.id) return;
    const digest = movementsDigestRef.current || String(movements.length);
    if (digest === lastPersistedCacheDigestRef.current) return;
    const timer = setTimeout(() => {
      try {
        let snapshot;
        if (movements.length <= MAX_PERSISTED_CACHE_RECORDS) {
          snapshot = movements;
        } else {
          const recent = movements.slice(0, MAX_PERSISTED_CACHE_RECORDS);
          const seen = new Set(recent.map(m => m.id));
          const activeOutsideWindow = movements.filter(m => m.is_active_inside && !seen.has(m.id));
          snapshot = activeOutsideWindow.length > 0 ? [...activeOutsideWindow, ...recent] : recent;
        }
        localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify(snapshot));
        localStorage.setItem(LOCAL_CACHE_META_KEY, JSON.stringify({
          schemaVersion: CACHE_SCHEMA_VERSION,
          userId: profile.id,
          totalCount: movements.length,
          lastSyncAt: Date.now()
        }));
        lastPersistedCacheDigestRef.current = digest;
      } catch (_) {}
    }, 1000);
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
    if (!isAuthenticated || !Array.isArray(weeklySummaries)) return;
    const wSig = `${weeklySummaries.length}:${weeklySummaries[0]?.week_id || ''}:${weeklySummaries[0]?.archived_at || ''}`;
    if (wSig === lastPersistedWeeklyDigestRef.current) return;
    const timer = setTimeout(() => {
      try {
        localStorage.setItem(LOCAL_WEEKLY_SUMMARIES_KEY, JSON.stringify(weeklySummaries));
        lastPersistedWeeklyDigestRef.current = wSig;
      } catch (_) {}
    }, 250);
    return () => clearTimeout(timer);
  }, [weeklySummaries, isAuthenticated]);

  // ============================================================================
  // SHARED CLOUD FETCH & SYNC (Auth-gated, race-safe, visibility-aware)
  // ============================================================================
  const flushOfflineQueue = useCallback(async () => {
    if (profile?.role === 'user') {
      return { flushed: 0, conflicts: [] };
    }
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
        } else if (res.status === 400 || res.status === 403 || res.status === 404 || res.status === 409) {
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

    // Do not abort an ongoing Stage-2 background history load on routine 12s polls
    if (!force && bgAbortRef.current && !fullHistoryLoadedRef.current && movementsDigestRef.current !== '') {
      return;
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setSyncStatus('offline');
      setIsInitialSyncPending(false);
      return;
    }

    const seq = ++syncRequestSeqRef.current;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    activeAbortRef.current = controller;
    refreshInFlightRef.current = true;
    if (force) setIsSyncing(true);

    const isColdLoad = movementsDigestRef.current === '' || !fullHistoryLoadedRef.current;
    const authHeader = { Authorization: `Bearer ${authToken}` };
    const fetchOpts = {
      headers: authHeader,
      ...(controller ? { signal: controller.signal } : {})
    };

    const scheduleBackgroundHistoryAndWeekly = ({
      recentCount,
      totalExpected,
      hasMore,
      seedSeenIds,
      seedAccumulated,
      fetchWeeklyNow
    }) => {
      if (bgTimerRef.current) {
        clearTimeout(bgTimerRef.current);
        bgTimerRef.current = null;
      }
      if (bgAbortRef.current) {
        try { bgAbortRef.current.abort(); } catch (_) {}
      }

      const bgController = typeof AbortController !== 'undefined' ? new AbortController() : null;
      bgAbortRef.current = bgController;
      const bgOpts = {
        headers: authHeader,
        ...(bgController ? { signal: bgController.signal } : {})
      };

      const needsMorePages = Boolean(hasMore && totalExpected > recentCount);
      if (needsMorePages) {
        setIsHistoryLoading(true);
        setHistoryProgress({ loaded: recentCount, total: totalExpected });
      } else {
        fullHistoryLoadedRef.current = true;
        setIsHistoryLoading(false);
        setHistoryProgress({ loaded: totalExpected, total: totalExpected });
      }

      bgTimerRef.current = setTimeout(async () => {
        bgTimerRef.current = null;
        if (seq !== syncRequestSeqRef.current || bgController?.signal?.aborted) return;

        // 1. Fetch archived weekly summaries in background (never blocks initial dashboard)
        if (fetchWeeklyNow && profile?.role !== 'permit') {
          apiFetch('/api/reports/weekly', bgOpts)
            .then(async (resWeekly) => {
              if (!resWeekly || !resWeekly.ok || seq !== syncRequestSeqRef.current || bgController?.signal?.aborted) return;
              const dWeekly = await resWeekly.json().catch(() => null);
              if (dWeekly?.success && Array.isArray(dWeekly.summaries)) {
                setWeeklySummaries(prev =>
                  JSON.stringify(prev) === JSON.stringify(dWeekly.summaries) ? prev : dWeekly.summaries
                );
              }
            })
            .catch(() => {});
        }

        if (!needsMorePages) {
          if (bgAbortRef.current === bgController) bgAbortRef.current = null;
          return;
        }

        // 2. Stream remaining historical movement pages progressively without blocking UI
        try {
          const seenIds = seedSeenIds;
          const accumulated = seedAccumulated;
          let skipOffset = recentCount;
          while (skipOffset < totalExpected && seq === syncRequestSeqRef.current && !bgController?.signal?.aborted) {
            const pageRes = await apiFetch(`/api/movements?limit=2500&skip=${skipOffset}`, bgOpts).catch(() => null);
            if (!pageRes || !pageRes.ok || seq !== syncRequestSeqRef.current || bgController?.signal?.aborted) break;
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
            setHistoryProgress({ loaded: Math.min(accumulated.length, totalExpected), total: totalExpected });

            if (!pageJson.hasMore) break;
            // Yield to browser main thread between pages so IN/OUT, typing, and scrolling stay responsive
            await new Promise(resolve => setTimeout(resolve, 25));
          }

          if (seq !== syncRequestSeqRef.current || bgController?.signal?.aborted) return;

          fullHistoryLoadedRef.current = true;
          advanceDeltaCursor(accumulated);
          setMovements(prev => {
            const extraFresh = prev.filter(m => !seenIds.has(m.id));
            const full = extraFresh.length > 0 ? [...extraFresh, ...accumulated] : [...accumulated];
            const fullDigest = computeMovementsDigest(full);
            if (fullDigest === movementsDigestRef.current && full.length === prev.length) return prev;
            movementsDigestRef.current = fullDigest;
            return full;
          });
        } catch (_) {
        } finally {
          if (seq === syncRequestSeqRef.current) {
            setIsHistoryLoading(false);
            if (bgAbortRef.current === bgController) bgAbortRef.current = null;
          }
        }
      }, 40);
    };

    try {
      // Flush any offline-queued IN/OUT operations before reading authoritative server state
      if (offlineQueueRef.current.length > 0) {
        await flushOfflineQueue();
      }

      const nowMs = Date.now();
      const shouldFetchConfig = includeConfig || force || nowMs - lastConfigSyncRef.current >= 600000;

      if (shouldFetchConfig) {
        lastConfigSyncRef.current = nowMs;
        // Fire lightweight config calls independently so they never delay movement rendering
        apiFetch('/api/teams', fetchOpts)
          .then(async (resTeams) => {
            if (!resTeams || !resTeams.ok || seq !== syncRequestSeqRef.current) return;
            const dTeams = await resTeams.json().catch(() => null);
            if (dTeams?.success && Array.isArray(dTeams.teams) && dTeams.teams.length > 0) {
              const orderedTeams = sortTeamsInOrder(dTeams.teams);
              setTeams(prev => (JSON.stringify(prev) === JSON.stringify(orderedTeams) ? prev : orderedTeams));
            }
          })
          .catch(() => {});

        if (profile?.role !== 'permit') {
          apiFetch('/api/trip-tiers', fetchOpts)
            .then(async (resTiers) => {
              if (!resTiers || !resTiers.ok || seq !== syncRequestSeqRef.current) return;
              const dTiers = await resTiers.json().catch(() => null);
              if (dTiers?.success && Array.isArray(dTiers.tripTiers) && dTiers.tripTiers.length > 0) {
                setTripTiers(prev => (JSON.stringify(prev) === JSON.stringify(dTiers.tripTiers) ? prev : dTiers.tripTiers));
              }
            })
            .catch(() => {});
        }

        apiFetch('/api/settings/permit-access', fetchOpts)
          .then(async (resPermitCfg) => {
            if (!resPermitCfg || !resPermitCfg.ok || seq !== syncRequestSeqRef.current) return;
            const dCfg = await resPermitCfg.json().catch(() => null);
            if (dCfg?.success && typeof dCfg.enabled === 'boolean') {
              setPermitAccessEnabled(dCfg.enabled);
              setPermitAccessMeta({
                updated_at: dCfg.updated_at || null,
                updated_by: dCfg.updated_by || null
              });
            }
          })
          .catch(() => {});
      }

      // ── STAGE 1 COLD LOAD: Fetch active inside + single generous initial slice (covers busy 500-trip days without waterfall) ──
      const liveTodayIST = syncISTCalendarDate();
      if (isColdLoad) {
        const STAGE1_INITIAL_LIMIT = 550;

        if (shouldFetchConfig && profile?.role !== 'permit') {
          apiFetch('/api/reports/weekly', fetchOpts)
            .then(async (resWeekly) => {
              if (!resWeekly || !resWeekly.ok || seq !== syncRequestSeqRef.current) return;
              const dWeekly = await resWeekly.json().catch(() => null);
              if (dWeekly?.success && Array.isArray(dWeekly.summaries)) {
                setWeeklySummaries(prev =>
                  computeWeeklyDigest(prev) === computeWeeklyDigest(dWeekly.summaries) ? prev : dWeekly.summaries
                );
              }
            })
            .catch(() => {});
        }

        const [resRecent, resActiveInside] = await Promise.all([
          apiFetch(`/api/movements?limit=${STAGE1_INITIAL_LIMIT}&skip=0`, fetchOpts).catch(err => ({ ok: false, err })),
          apiFetch('/api/movements?status=active_inside&limit=500', fetchOpts).catch(() => null)
        ]);

        if (seq !== syncRequestSeqRef.current || controller?.signal?.aborted) return;

        if (resRecent && resRecent.status === 401) {
          const errJson = await resRecent.json().catch(() => null);
          try {
            localStorage.removeItem('fleetgate_active_user');
            localStorage.removeItem('fleetgate_auth_token');
            localStorage.removeItem(LOCAL_CACHE_KEY);
            localStorage.removeItem(LOCAL_CACHE_META_KEY);
          } catch (_) {}
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('fleetgate_auth_expired', { detail: { message: errJson?.error } }));
          }
          return;
        }

        if (resRecent && resRecent.ok) {
          const dataRecent = await resRecent.json();
          if (seq !== syncRequestSeqRef.current) return;

          if (dataRecent?.success && Array.isArray(dataRecent.movements)) {
            const recentNormalized = dataRecent.movements.map(normalizeMovementRecord).filter(Boolean);
            let fetchedSkip = recentNormalized.length;
            let hasMore = Boolean(dataRecent.hasMore);
            const totalExpected = typeof dataRecent.total === 'number' ? dataRecent.total : recentNormalized.length;

            // If today has >150 movements, ensure 100% of today's records arrive in Stage 1
            while (
              hasMore &&
              recentNormalized.length > 0 &&
              recentNormalized[recentNormalized.length - 1]._istDate >= liveTodayIST &&
              fetchedSkip < totalExpected &&
              seq === syncRequestSeqRef.current &&
              !controller?.signal?.aborted
            ) {
              const extraRes = await apiFetch(`/api/movements?limit=350&skip=${fetchedSkip}`, fetchOpts).catch(() => null);
              if (!extraRes || !extraRes.ok) break;
              const extraJson = await extraRes.json().catch(() => null);
              if (!extraJson?.success || !Array.isArray(extraJson.movements) || extraJson.movements.length === 0) break;
              for (let i = 0; i < extraJson.movements.length; i++) {
                const norm = normalizeMovementRecord(extraJson.movements[i]);
                if (norm) recentNormalized.push(norm);
              }
              fetchedSkip += extraJson.movements.length;
              hasMore = Boolean(extraJson.hasMore);
            }

            if (seq !== syncRequestSeqRef.current || controller?.signal?.aborted) return;

            const seenIds = new Set();
            const stage1Merged = [];
            for (let i = 0; i < recentNormalized.length; i++) {
              const m = recentNormalized[i];
              if (m && !seenIds.has(m.id)) {
                seenIds.add(m.id);
                stage1Merged.push(m);
              }
            }

            if (resActiveInside && resActiveInside.ok) {
              const dataActive = await resActiveInside.json().catch(() => null);
              if (dataActive?.success && Array.isArray(dataActive.movements)) {
                for (let i = 0; i < dataActive.movements.length; i++) {
                  const m = normalizeMovementRecord(dataActive.movements[i]);
                  if (m && !seenIds.has(m.id)) {
                    seenIds.add(m.id);
                    stage1Merged.push(m);
                  }
                }
              }
            }

            if (offlineQueueRef.current.length === 0) {
              const stage1Digest = computeMovementsDigest(stage1Merged);
              advanceDeltaCursor(stage1Merged, dataRecent.serverTime);
              setMovements(prev => {
                if (stage1Digest === movementsDigestRef.current && prev.length === stage1Merged.length) return prev;
                movementsDigestRef.current = stage1Digest;
                return stage1Merged;
              });
            } else {
              const queuedIds = new Set(
                offlineQueueRef.current.map(q => q.optimisticMovement?.id).filter(Boolean)
              );
              setMovements(prev => {
                const pendingLocal = prev.filter(m => queuedIds.has(m.id));
                const merged = [...pendingLocal, ...stage1Merged];
                movementsDigestRef.current = computeMovementsDigest(merged);
                return merged;
              });
              advanceDeltaCursor(stage1Merged, dataRecent.serverTime);
            }

            consecutiveErrorsRef.current = 0;
            setSyncStatus('live');
            setIsInitialSyncPending(false);
            setLastSyncTime(new Date());
            setIsSyncing(false);

            // Stage 2: Load remaining historical pages in background (weekly already launched in parallel)
            scheduleBackgroundHistoryAndWeekly({
              recentCount: fetchedSkip,
              totalExpected,
              hasMore,
              seedSeenIds: seenIds,
              seedAccumulated: stage1Merged,
              fetchWeeklyNow: false
            });
            return;
          }
        }
      } else {
        // ── STEADY-STATE POLL: Incremental ?since= delta sync (falls back to 250-row slice on force/missing cursor) ──
        const pollLimit = 250;
        const canDeltaSync = Boolean(!force && fullHistoryLoadedRef.current && lastDeltaCursorRef.current && movementsRef.current.length > 0);
        const pollUrl = canDeltaSync
          ? `/api/movements?since=${encodeURIComponent(lastDeltaCursorRef.current)}&limit=${pollLimit}`
          : `/api/movements?limit=${pollLimit}&skip=0`;
        const cachedEtag = movementsEtagRef.current?.url === pollUrl ? movementsEtagRef.current.etag : null;
        const movementsHeaders = {
          ...authHeader,
          ...(!force && cachedEtag ? { 'If-None-Match': cachedEtag } : {})
        };
        const movFetchOpts = {
          headers: movementsHeaders,
          ...(controller ? { signal: controller.signal } : {})
        };

        const resMovements = await apiFetch(pollUrl, movFetchOpts).catch(err => ({ ok: false, err }));

        if (seq !== syncRequestSeqRef.current || controller?.signal?.aborted) return;

        if (resMovements && resMovements.status === 401) {
          const errJson = await resMovements.json().catch(() => null);
          try {
            localStorage.removeItem('fleetgate_active_user');
            localStorage.removeItem('fleetgate_auth_token');
            localStorage.removeItem(LOCAL_CACHE_KEY);
            localStorage.removeItem(LOCAL_CACHE_META_KEY);
          } catch (_) {}
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('fleetgate_auth_expired', { detail: { message: errJson?.error } }));
          }
          return;
        }

        if (resMovements && resMovements.status === 304) {
          consecutiveErrorsRef.current = 0;
          setSyncStatus(prev => (prev === 'live' ? prev : 'live'));
          setIsInitialSyncPending(prev => (prev ? false : prev));
          return;
        }

        if (resMovements && resMovements.ok) {
          const nextEtag = resMovements.headers?.get?.('etag') || null;
          const data = await resMovements.json();
          if (seq !== syncRequestSeqRef.current) return;

          if (data.success && Array.isArray(data.movements)) {
            movementsEtagRef.current = nextEtag ? { url: pollUrl, etag: nextEtag } : { url: null, etag: null };
            const pageOneNormalized = data.movements.map(normalizeMovementRecord).filter(Boolean);
            const remoteDeletedDetected =
              offlineQueueRef.current.length === 0 &&
              typeof data.total === 'number' &&
              data.total < movementsCountRef.current;

            // Delta responses already include every record updated/exited since the cursor (no extra active_inside query needed)
            const hasOlderActive = !data.delta && movementsRef.current.slice(pollLimit).some(m => m.is_active_inside && m._istDate === liveTodayIST);
            let activeIdSet = null;
            if (hasOlderActive) {
              const resActInside = await apiFetch('/api/movements?status=active_inside&limit=500', fetchOpts).catch(() => null);
              if (resActInside && resActInside.ok) {
                const actJson = await resActInside.json().catch(() => null);
                if (actJson?.success && Array.isArray(actJson.movements)) {
                  const combinedActiveIds = new Set();
                  for (let i = 0; i < actJson.movements.length; i++) {
                    combinedActiveIds.add(actJson.movements[i].id);
                  }
                  activeIdSet = combinedActiveIds;
                }
              }
            }

            const olderActiveExited = Boolean(
              activeIdSet &&
              movementsRef.current.slice(pollLimit).some(m => m.is_active_inside && m._istDate === liveTodayIST && !activeIdSet.has(m.id))
            );

            if (remoteDeletedDetected || olderActiveExited) {
              if (!data.delta && !data.hasMore) {
                const nextDigest = computeMovementsDigest(pageOneNormalized);
                movementsDigestRef.current = nextDigest;
                advanceDeltaCursor(pageOneNormalized, data.serverTime);
                setMovements(pageOneNormalized);
                if (force) {
                  apiFetch('/api/reports/weekly', fetchOpts)
                    .then(async (resWeekly) => {
                      if (!resWeekly || !resWeekly.ok || seq !== syncRequestSeqRef.current) return;
                      const dWeekly = await resWeekly.json().catch(() => null);
                      if (dWeekly?.success && Array.isArray(dWeekly.summaries)) {
                        setWeeklySummaries(prev =>
                          computeWeeklyDigest(prev) === computeWeeklyDigest(dWeekly.summaries) ? prev : dWeekly.summaries
                        );
                      }
                    })
                    .catch(() => {});
                }
              } else {
                // Full reconcile when another device deleted records or closed an older active visit
                fullHistoryLoadedRef.current = false;
                lastDeltaCursorRef.current = null;
                refreshData({ force: true, includeConfig: force });
                return;
              }
            } else if (data.delta) {
              advanceDeltaCursor(pageOneNormalized, data.serverTime);
              if (pageOneNormalized.length > 0) {
                const queuedIds = new Set(
                  offlineQueueRef.current.map(q => q.optimisticMovement?.id).filter(Boolean)
                );
                setMovements(prev => {
                  const deltaMap = new Map(pageOneNormalized.map(m => [m.id, m]));
                  const updatedExisting = prev.map(m => (deltaMap.has(m.id) ? deltaMap.get(m.id) : m));
                  const existingIds = new Set(prev.map(m => m.id));
                  const brandNew = pageOneNormalized.filter(m => !existingIds.has(m.id) && !queuedIds.has(m.id));
                  const merged = brandNew.length > 0
                    ? [...brandNew, ...updatedExisting].sort((a, b) => (b._entryMs || 0) - (a._entryMs || 0))
                    : updatedExisting;
                  const mergedDigest = computeMovementsDigest(merged);
                  if (mergedDigest === movementsDigestRef.current && merged.length === prev.length) return prev;
                  movementsDigestRef.current = mergedDigest;
                  return merged;
                });
              }
            } else {
              advanceDeltaCursor(pageOneNormalized, data.serverTime);
              if (offlineQueueRef.current.length === 0) {
                setMovements(prev => {
                  const pageMap = new Map(pageOneNormalized.map(m => [m.id, m]));
                  const tail = prev.filter(m => !pageMap.has(m.id));
                  const merged = data.hasMore ? [...pageOneNormalized, ...tail] : pageOneNormalized;
                  const mergedDigest = computeMovementsDigest(merged);
                  if (mergedDigest === movementsDigestRef.current && merged.length === prev.length) return prev;
                  movementsDigestRef.current = mergedDigest;
                  return merged;
                });
              } else {
                const queuedIds = new Set(
                  offlineQueueRef.current.map(q => q.optimisticMovement?.id).filter(Boolean)
                );
                setMovements(prev => {
                  const pendingLocal = prev.filter(m => queuedIds.has(m.id));
                  const merged = [...pendingLocal, ...pageOneNormalized];
                  movementsDigestRef.current = computeMovementsDigest(merged);
                  return merged;
                });
              }

              if (force && profile?.role !== 'permit') {
                apiFetch('/api/reports/weekly', fetchOpts)
                  .then(async (resWeekly) => {
                    if (!resWeekly || !resWeekly.ok || seq !== syncRequestSeqRef.current) return;
                    const dWeekly = await resWeekly.json().catch(() => null);
                    if (dWeekly?.success && Array.isArray(dWeekly.summaries)) {
                      setWeeklySummaries(prev =>
                        computeWeeklyDigest(prev) === computeWeeklyDigest(dWeekly.summaries) ? prev : dWeekly.summaries
                      );
                    }
                  })
                  .catch(() => {});
              }
            }

            consecutiveErrorsRef.current = 0;
            setSyncStatus('live');
            setIsInitialSyncPending(false);
            setLastSyncTime(new Date());
            return;
          }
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
        const supabase = await getSupabaseClient();
        if (supabase) {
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
            setIsInitialSyncPending(false);
            setLastSyncTime(new Date());
            return;
          }
        }
      } catch (err) {
        console.error('[Sync] Supabase fetch error:', err);
      }
    }

    setIsInitialSyncPending(false);
    consecutiveErrorsRef.current += 1;
    if ((typeof navigator !== 'undefined' && navigator.onLine === false) || consecutiveErrorsRef.current >= 2) {
      setSyncStatus('offline');
    }
  }, [isAuthenticated, authToken, isConfigured, flushOfflineQueue, syncISTCalendarDate]);

  // Initial authenticated load (reset cleanly on logout)
  useEffect(() => {
    if (!isAuthenticated || !authToken) {
      if (activeAbortRef.current) {
        try { activeAbortRef.current.abort(); } catch (_) {}
      }
      if (bgAbortRef.current) {
        try { bgAbortRef.current.abort(); } catch (_) {}
      }
      if (bgTimerRef.current) {
        clearTimeout(bgTimerRef.current);
        bgTimerRef.current = null;
      }
      refreshInFlightRef.current = false;
      fullHistoryLoadedRef.current = false;
      consecutiveErrorsRef.current = 0;
      movementsEtagRef.current = { url: null, etag: null };
      lastDeltaCursorRef.current = null;
      movementsDigestRef.current = '';
      setMovements([]);
      setWeeklySummaries([]);
      setIsHistoryLoading(false);
      setHistoryProgress({ loaded: 0, total: 0 });
      setIsSyncing(false);
      setIsInitialSyncPending(false);
      return;
    }
    setIsInitialSyncPending(true);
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
        const handleSseSync = (event) => {
          try {
            const payload = event?.data ? JSON.parse(event.data) : null;
            if (event?.type === 'staff_update' && typeof window !== 'undefined') {
              window.dispatchEvent(new CustomEvent('fleetgate_staff_sync', { detail: payload }));
            }
            if (
              !payload ||
              payload.type === 'SYNC' ||
              event?.type === 'SYNC' ||
              event?.type === 'movement_update' ||
              event?.type === 'team_update' ||
              event?.type === 'trip_tier_update'
            ) {
              refreshData({
                force: true,
                includeConfig: event?.type === 'team_update' || event?.type === 'trip_tier_update'
              });
            }
          } catch (_) {}
        };
        eventSource.onmessage = handleSseSync;
        eventSource.addEventListener('SYNC', handleSseSync);
        eventSource.addEventListener('movement_update', handleSseSync);
        eventSource.addEventListener('team_update', handleSseSync);
        eventSource.addEventListener('trip_tier_update', handleSseSync);
        eventSource.addEventListener('staff_update', handleSseSync);
        eventSource.onerror = () => {
          if (eventSource) {
            eventSource.close();
            eventSource = null;
          }
        };
      } catch (_) {}
    }

    // Activity-aware adaptive background sync: 30s while active, 60s when idle (>3m), 0 when hidden
    let lastPollAt = Date.now();
    const markUserActive = () => {
      lastUserActivityRef.current = Date.now();
    };
    pollInterval = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      const now = Date.now();
      const isIdle = now - lastUserActivityRef.current >= 180000;
      const targetGap = isLocalHost ? 12000 : (isIdle ? 60000 : 30000);
      if (now - lastPollAt < targetGap - 500) return;
      lastPollAt = now;
      refreshData();
    }, 15000);

    // Exact IST midnight rollover timer so overnight open dashboards update automatically
    let midnightTimer = null;
    const scheduleMidnightCheck = () => {
      midnightTimer = setTimeout(() => {
        syncISTCalendarDate();
        refreshData();
        scheduleMidnightCheck();
      }, getMsUntilNextISTMidnight());
    };
    scheduleMidnightCheck();

    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        lastUserActivityRef.current = Date.now();
        syncISTCalendarDate();
        refreshData();
      }
    };
    const handleFocus = () => {
      lastUserActivityRef.current = Date.now();
      syncISTCalendarDate();
    };
    const handleOnline = () => {
      lastUserActivityRef.current = Date.now();
      consecutiveErrorsRef.current = 0;
      syncISTCalendarDate();
      refreshData({ force: true, includeConfig: true });
    };
    const handleOffline = () => {
      setSyncStatus('offline');
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', handleFocus);
      window.addEventListener('online', handleOnline);
      window.addEventListener('offline', handleOffline);
      window.addEventListener('pointerdown', markUserActive, { passive: true });
      window.addEventListener('keydown', markUserActive, { passive: true });
      window.addEventListener('touchstart', markUserActive, { passive: true });
    }

    return () => {
      if (eventSource) eventSource.close();
      if (pollInterval) clearInterval(pollInterval);
      if (midnightTimer) clearTimeout(midnightTimer);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', handleFocus);
        window.removeEventListener('online', handleOnline);
        window.removeEventListener('offline', handleOffline);
        window.removeEventListener('pointerdown', markUserActive);
        window.removeEventListener('keydown', markUserActive);
        window.removeEventListener('touchstart', markUserActive);
      }
    };
  }, [isAuthenticated, authToken, refreshData, syncISTCalendarDate]);

  // ============================================================================
  // DERIVED STATE & METRICS (Single-pass O(N) index + O(1) lookups)
  // ============================================================================
  const { activeLorries, activeByLocPlate, activeByGlobalPlate, todayTripsByLocPlate, todayTripsByGlobalPlate, globalTripNumberById, stats } = useMemo(() => {
    const active = [];
    const activeMap = new Map();
    const activeGlobalMap = new Map();
    const todayMap = new Map();
    const todayGlobalMap = new Map();
    const globalByPlateDay = new Map();
    const seenIds = new Set();
    let today_in = 0;
    let today_out = 0;
    const todayPlates = new Map();

    for (let i = 0; i < movements.length; i++) {
      const m = movements[i];
      if (!m || m.is_deleted) continue;
      if (m.id) {
        if (seenIds.has(m.id)) continue;
        seenIds.add(m.id);
      }
      const loc = normalizeSiteLocation(m.location);
      const compact = m.compact_plate || normalizeCompactPlate(m.plate_number || m.vehicle_number);

      const entryDate = m._istDate || toISTDateStrFast(m.in_time || m.entry_time || m.created_at);

      if (compact && entryDate) {
        const plateDayKey = `${compact}:${entryDate}`;
        let dayArr = globalByPlateDay.get(plateDayKey);
        if (!dayArr) {
          dayArr = [];
          globalByPlateDay.set(plateDayKey, dayArr);
        }
        dayArr.push(m);
      }

      if (isMovementActiveInside(m) && entryDate === todayIST) {
        active.push(m);
        if (compact) {
          const key = `${loc}:${compact}`;
          if (!activeMap.has(key)) activeMap.set(key, m);
          if (!activeGlobalMap.has(compact)) activeGlobalMap.set(compact, m);
        }
      }

      if (entryDate === todayIST) {
        today_in++;
        if (compact) {
          todayPlates.set(compact, (todayPlates.get(compact) || 0) + 1);
          const key = `${loc}:${compact}`;
          let arr = todayMap.get(key);
          if (!arr) {
            arr = [];
            todayMap.set(key, arr);
          }
          arr.push(m);

          let gArr = todayGlobalMap.get(compact);
          if (!gArr) {
            gArr = [];
            todayGlobalMap.set(compact, gArr);
          }
          gArr.push(m);
        }
      }

      if (m.out_time || m.exit_time) {
        const exitDate = m._exitIstDate || toISTDateStrFast(m.out_time || m.exit_time);
        if (exitDate === todayIST) {
          today_out++;
        }
      }
    }

    const tripNumById = new Map();
    globalByPlateDay.forEach((arr) => {
      if (arr.length <= 1) {
        if (arr[0]?.id) tripNumById.set(arr[0].id, 1);
        return;
      }
      arr.sort((a, b) => {
        const tA = a._entryMs || new Date(a.entry_time || a.in_time || a.created_at || 0).getTime();
        const tB = b._entryMs || new Date(b.entry_time || b.in_time || b.created_at || 0).getTime();
        return tA - tB;
      });
      for (let i = 0; i < arr.length; i++) {
        if (arr[i]?.id) tripNumById.set(arr[i].id, i + 1);
      }
    });

    let multi_trip_vehicles_today = 0;
    todayPlates.forEach((cnt) => {
      if (cnt >= 2) multi_trip_vehicles_today++;
    });

    const total_vehicles_today = todayPlates.size;

    return {
      activeLorries: active,
      activeByLocPlate: activeMap,
      activeByGlobalPlate: activeGlobalMap,
      todayTripsByLocPlate: todayMap,
      todayTripsByGlobalPlate: todayGlobalMap,
      globalTripNumberById: tripNumById,
      stats: {
        inside_now: active.length,
        today_in,
        today_out,
        total_vehicles_today,
        multi_trip_vehicles_today,
        total_lorries_registered: total_vehicles_today
      }
    };
  }, [movements, todayIST]);

  const activeByLocPlateRef = useRef(activeByLocPlate);
  activeByLocPlateRef.current = activeByLocPlate;
  const activeByGlobalPlateRef = useRef(activeByGlobalPlate);
  activeByGlobalPlateRef.current = activeByGlobalPlate;

  // Check if a lorry is currently inside (globally across all sites for target IST day) in O(1) for todayIST
  const checkLorryInsideStatus = useCallback((plateNumber, location = activeLocation, options = {}) => {
    const compact = normalizeCompactPlate(plateNumber);
    if (!compact || compact.length <= 2) {
      return { isInside: false, activeMovement: null, movement: null, existingSite: null };
    }
    const checkGlobal = options?.global !== false;
    const targetLoc = normalizeSiteLocation(location);
    const targetDateIST = options?.targetDateIST || todayIST;

    let active = null;
    if (!targetDateIST || targetDateIST === todayIST) {
      active = checkGlobal
        ? (activeByGlobalPlateRef.current.get(compact) || activeByLocPlateRef.current.get(`${targetLoc}:${compact}`) || null)
        : (activeByLocPlateRef.current.get(`${targetLoc}:${compact}`) || null);
    } else {
      const list = movementsRef.current || [];
      active = list.find(m => {
        if (!m || !isMovementActiveInside(m)) return false;
        const mDate = m._istDate || toISTDateStrFast(m.in_time || m.entry_time || m.created_at);
        if (mDate !== targetDateIST) return false;
        const mCompact = m.compact_plate || normalizeCompactPlate(m.plate_number || m.vehicle_number);
        if (mCompact !== compact) return false;
        if (!checkGlobal && normalizeSiteLocation(m.location) !== targetLoc) return false;
        return true;
      }) || null;
    }

    if (active) {
      return {
        isInside: true,
        activeMovement: active,
        movement: active,
        existingSite: normalizeSiteLocation(active.location)
      };
    }

    return {
      isInside: false,
      activeMovement: null,
      movement: null,
      existingSite: null
    };
  }, [activeLocation, todayIST]);

  // Lightweight backend aggregation for date- & site-scoped Inside Now count (avoids fetching full history)
  const fetchDateInsideStats = useCallback(async (dateStr, location = 'ALL') => {
    if (!isAuthenticated || !authToken || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr || '')) {
      return null;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return null;
    }
    try {
      const locParam = location && String(location).toUpperCase() !== 'ALL'
        ? normalizeSiteLocation(location)
        : 'ALL';
      const res = await apiFetch(
        `/api/stats?date=${encodeURIComponent(dateStr)}&location=${encodeURIComponent(locParam)}`,
        { headers: { Authorization: `Bearer ${authToken}` } }
      );
      if (!res || !res.ok) return null;
      const data = await res.json().catch(() => null);
      if (!data?.success || !data?.stats) return null;
      return data.stats;
    } catch (_) {
      return null;
    }
  }, [isAuthenticated, authToken]);

  // Targeted fetch for unexited movements of a specific IST date (e.g. yesterday) without pulling full history
  const fetchActiveInsideByDate = useCallback(async (dateStr, location = 'ALL') => {
    if (!isAuthenticated || !authToken || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr || '')) {
      return [];
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return [];
    }
    try {
      const locParam = location && String(location).toUpperCase() !== 'ALL'
        ? normalizeSiteLocation(location)
        : 'ALL';
      const res = await apiFetch(
        `/api/movements?status=active_inside&date=${encodeURIComponent(dateStr)}&location=${encodeURIComponent(locParam)}&limit=500`,
        { headers: { Authorization: `Bearer ${authToken}` } }
      );
      if (!res || !res.ok) return [];
      const data = await res.json().catch(() => null);
      if (!data?.success || !Array.isArray(data.movements)) return [];

      const normalized = data.movements.map(normalizeMovementRecord).filter(Boolean);
      if (normalized.length > 0) {
        const queuedIds = new Set(
          offlineQueueRef.current.map(q => q.payload?.movementId || q.optimisticMovement?.id).filter(Boolean)
        );
        setMovements(prev => {
          const map = new Map(prev.map(m => [m.id, m]));
          let changed = false;
          for (let i = 0; i < normalized.length; i++) {
            const m = normalized[i];
            if (!m?.id || queuedIds.has(m.id)) continue;
            if (!map.has(m.id)) {
              map.set(m.id, m);
              changed = true;
            }
          }
          if (!changed) return prev;
          const merged = Array.from(map.values());
          movementsDigestRef.current = computeMovementsDigest(merged);
          return merged;
        });
      }
      return normalized;
    } catch (_) {
      return [];
    }
  }, [isAuthenticated, authToken]);

  // Authoritative live DB check (MongoDB API -> Supabase fallback -> local normalized fallback), global across sites
  const verifyLorryInsideStatusInDB = useCallback(async (plateNumber, location = activeLocation) => {
    const compact = normalizeCompactPlate(plateNumber);
    if (!compact || compact.length <= 2) {
      return { isInside: false, activeMovement: null, movement: null, existingSite: null, verifiedFromDB: true };
    }
    const targetLoc = normalizeSiteLocation(location);

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      const offlineFallback = checkLorryInsideStatus(plateNumber, targetLoc, { global: true, targetDateIST: todayIST });
      return { ...offlineFallback, verifiedFromDB: false };
    }

    try {
      const res = await apiFetch(`/api/movements/check-inside?plate=${encodeURIComponent(plateNumber)}&location=${encodeURIComponent(targetLoc)}&date=${encodeURIComponent(todayIST)}&scope=global`);
      if (res.ok) {
        const data = await res.json();
        if (data.success) {
          const active = data.activeMovement ? normalizeMovementRecord(data.activeMovement) : null;
          const activeEntryDate = active ? (active._istDate || toISTDateStrFast(active.in_time || active.entry_time || active.created_at)) : '';
          const isInside = Boolean(data.isInside && active && isMovementActiveInside(active) && activeEntryDate === todayIST);
          const existingSite = isInside
            ? normalizeSiteLocation(active.location || data.existingSite)
            : null;
          if (!isInside && (activeByGlobalPlateRef.current.has(compact) || activeByLocPlateRef.current.has(`${targetLoc}:${compact}`))) {
            // Reconcile stale local cache if local state still marked this lorry inside
            refreshData();
          }
          return {
            isInside,
            existingSite,
            entryDate: isInside ? (activeEntryDate || data.entryDate || null) : null,
            entryDateDisplay: isInside ? (data.entryDateDisplay || null) : null,
            entryTime: isInside ? (data.entryTime || null) : null,
            activeMovement: isInside ? active : null,
            movement: isInside ? active : null,
            verifiedFromDB: true
          };
        }
      }
    } catch (_) {
      // Fall through to Supabase or local check
    }

    if (isConfigured) {
      try {
        const supabase = await getSupabaseClient();
        if (supabase) {
          const { data: openRows, error } = await supabase
            .from('lorry_movements')
            .select('id, lorry_id, plate_number, vehicle_number, location, entry_time, in_time, exit_time, out_time, status, is_active_inside, remarks')
            .eq('is_active_inside', true)
            .is('exit_time', null);

          if (!error && Array.isArray(openRows)) {
            const matchedRow = openRows.find(row => {
              if (!isMovementActiveInside(row)) return false;
              const rowDate = toISTDateStrFast(row.entry_time || row.in_time || row.created_at);
              if (rowDate !== todayIST) return false;
              return (
                normalizeCompactPlate(row.plate_number) === compact ||
                normalizeCompactPlate(row.vehicle_number) === compact
              );
            });
            const active = matchedRow ? normalizeMovementRecord(matchedRow) : null;
            return {
              isInside: Boolean(active),
              existingSite: active ? normalizeSiteLocation(active.location) : null,
              activeMovement: active,
              movement: active,
              verifiedFromDB: true
            };
          }
        }
      } catch (_) {}
    }

    const fallback = checkLorryInsideStatus(plateNumber, targetLoc, { global: true, targetDateIST: todayIST });
    return { ...fallback, verifiedFromDB: false };
  }, [activeLocation, isConfigured, refreshData, checkLorryInsideStatus, todayIST]);

  // Calculate cross-site trip count today in O(1) for intimating 2nd trip, 3rd trip
  const getLorryTripInfo = useCallback((plateNumber, location = activeLocation) => {
    const compact = normalizeCompactPlate(plateNumber);
    if (!compact || compact === 'TN') {
      return { totalTrips: 0, siteTrips: 0, nextTripNumber: 1, isReturning: false, previousMovements: [] };
    }
    const targetLoc = normalizeSiteLocation(location);
    const matchedGlobal = todayTripsByGlobalPlate.get(compact) || [];
    const matchedSite = todayTripsByLocPlate.get(`${targetLoc}:${compact}`) || [];
    const totalTrips = matchedGlobal.length;

    return {
      totalTrips,
      siteTrips: matchedSite.length,
      nextTripNumber: totalTrips + 1,
      isReturning: totalTrips > 0,
      previousMovements: matchedGlobal
    };
  }, [todayTripsByGlobalPlate, todayTripsByLocPlate, activeLocation]);

  // Preserve stored trip_number / visit_number across edits; fall back to chronological map only if absent
  const getMovementTripNumber = useCallback((mov) => {
    if (!mov) return 1;
    const storedTrip = Number(mov.trip_number || mov.visit_number || 0);
    if (Number.isFinite(storedTrip) && storedTrip >= 1) {
      return storedTrip;
    }
    if (mov.id && globalTripNumberById.has(mov.id)) {
      return globalTripNumberById.get(mov.id);
    }
    return 1;
  }, [globalTripNumberById]);

  // ============================================================================
  // RECORD ARRIVAL (IN)
  // Authoritative server-side duplicate check + immediate state update (no blocking full refresh)
  // ============================================================================
  const recordEntry = async (data) => {
    if (profile?.role === 'user') {
      return { success: false, error: 'Read-only User account cannot record vehicle entries.' };
    }
    if (profile?.role === 'permit') {
      return { success: false, error: 'Permit Team account cannot record vehicle entries.' };
    }
    const rawPlate = data.plateNumber || data.vehicle_number || '';
    const normPlate = formatLorryNumber(rawPlate) || rawPlate.trim().toUpperCase();
    const compactPlate = normalizeCompactPlate(normPlate);
    const targetLoc = normalizeSiteLocation(data.location || activeLocation);

    if (!normPlate || compactPlate.length <= 2) {
      return { success: false, error: 'Vehicle number is required.' };
    }

    const opKey = `in:${compactPlate}`;
    if (inFlightOpsRef.current.has(opKey)) {
      return { success: false, error: `Entry submission already in progress for ${normPlate}.` };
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
      const offlineEntryIso = data.entryTime || new Date().toISOString();
      const offlineEntryIstDate = toISTDateStrFast(offlineEntryIso) || todayIST;
      const localCheck = checkLorryInsideStatus(normPlate, targetLoc, {
        global: true,
        targetDateIST: offlineEntryIstDate,
        referenceTime: offlineEntryIso
      });
      if (localCheck.isInside) {
        setIsSyncing(false);
        const existingSite = localCheck.existingSite || localCheck.activeMovement?.location || targetLoc;
        return {
          success: false,
          error: `Vehicle ${normPlate} is already INSIDE ${existingSite} today. Please record OUT at ${existingSite} before entering another site.`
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
        entry_time: offlineEntryIso,
        entry_ist_date: toISTDateStrFast(offlineEntryIso),
        exit_time: null,
        out_time: null,
        remarks: (data.remarks || data.entryNotes || '').trim(),
        team: (data.team || data.team_name || (targetLoc === 'Site B' ? 'Team 2' : (targetLoc === 'Site C' ? 'Team 3' : (targetLoc === 'Site D' ? 'Team 4' : 'Team 1')))).trim(),
        team_name: (data.team_name || data.team || (targetLoc === 'Site B' ? 'Team 2' : (targetLoc === 'Site C' ? 'Team 3' : (targetLoc === 'Site D' ? 'Team 4' : 'Team 1')))).trim(),
        team_id: data.team_id || '',
        requires_permit_verification: true,
        permit_status: 'PENDING',
        permit_verified: false,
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
          entryTime: offlineEntryIso,
          entry_ist_date: toISTDateStrFast(offlineEntryIso),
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
    if (profile?.role === 'user') {
      return { success: false, error: 'Read-only User account cannot record vehicle exits.' };
    }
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
    const rawOutSite = data.location ?? data.site;
    const outSite = rawOutSite && String(rawOutSite).trim() && String(rawOutSite).trim().toUpperCase() !== 'ALL'
      ? normalizeSiteLocation(rawOutSite)
      : activeLocation;
    const outGate = data.exitGate || outSite;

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
          location: outSite,
          exitGate: outGate,
          staff_name: profile?.full_name || profile?.name || 'Gate Security Staff',
          remarks: (data.exitRemarks || data.exitNotes || data.remarks || '').trim()
        })
      });

      const result = await res.json().catch(() => ({}));

      if (!res.ok || !result.success) {
        if (res.status === 409) {
          refreshData();
        }
        return { success: false, error: result.error || 'Failed to record departure.' };
      }

      const applied = result.movement ? upsertMovementInState(result.movement) : null;
      if (!applied) {
        await refreshData();
      }
      return { success: true, movement: applied || result.movement };
    } catch (err) {
      console.error('[Record OUT] Error:', err);
      // Queue offline OUT safely preserving location, exitGate, and client_op_id for idempotent same-site replay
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
          location: outSite,
          exitGate: outGate,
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

    if (
      updatedFields?.revert_out === true ||
      (updatedFields?.exit_time === null &&
        (updatedFields?.status === 'IN' || updatedFields?.status === 'inside') &&
        updatedFields?.is_active_inside === true)
    ) {
      return revertMovementOut(movementId, updatedFields.reason || '');
    }

    try {
      const payload = {};
      if (updatedFields.plate_number !== undefined) payload.plate_number = updatedFields.plate_number;
      if (updatedFields.remarks !== undefined || updatedFields.entry_notes !== undefined) {
        payload.remarks = updatedFields.remarks !== undefined ? updatedFields.remarks : updatedFields.entry_notes;
      }
      if (updatedFields.entry_time !== undefined || updatedFields.in_time !== undefined) {
        payload.in_time = updatedFields.entry_time !== undefined ? updatedFields.entry_time : updatedFields.in_time;
      }
      if (updatedFields.exit_time !== undefined || updatedFields.out_time !== undefined) {
        payload.out_time = updatedFields.exit_time !== undefined ? updatedFields.exit_time : updatedFields.out_time;
      }
      if (updatedFields.team_name !== undefined) payload.team_name = updatedFields.team_name;
      if (updatedFields.team_id !== undefined) payload.team_id = updatedFields.team_id;
      if (updatedFields.location !== undefined && updatedFields.location !== '') {
        payload.location = normalizeSiteLocation(updatedFields.location);
      }

      const res = await apiFetch(`/api/movements/${movementId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      const result = await res.json();
      if (res.ok && result.success) {
        if (result.movement) {
          upsertMovementInState(result.movement);
        }
        if (Array.isArray(result.updatedMovements)) {
          result.updatedMovements.forEach(m => {
            if (m) upsertMovementInState(m);
          });
        }
        if (!result.movement) {
          await refreshData();
        }
        return {
          success: true,
          movement: result.movement || null,
          updatedMovements: result.updatedMovements || [],
          conflicts: result.conflicts || [],
          warnings: result.warnings || []
        };
      }
      return { success: false, error: result.error || 'Failed to update record.' };
    } catch (err) {
      return { success: false, error: err.message };
    }
  };

  // Controlled Vehicle Number, Duty Team & Site Edit across all 5 authorized roles
  // (Admin, Temp Admin, IN Staff [own IN], Permit Team, OUT Staff)
  const editMovementVehicleAndTeam = async (movementId, { plate_number, team_name, team_id, location, reason, expected_updated_at } = {}) => {
    if (!isAuthenticated || !authToken) {
      return { success: false, error: 'Authentication required to edit records.' };
    }
    if (profile?.role === 'user') {
      return { success: false, error: 'Read-only User account cannot edit movement records.' };
    }
    if (!movementId || String(movementId).startsWith('offline_')) {
      return { success: false, error: 'Please sync this movement to the cloud before editing.' };
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { success: false, error: 'Internet connection is required to save edits and log audit history.' };
    }

    const opKey = `vehicle_team_edit:${movementId}`;
    if (inFlightOpsRef.current.has(opKey)) {
      return { success: false, error: 'Edit is already being saved for this movement.' };
    }
    inFlightOpsRef.current.add(opKey);

    try {
      const payload = {};
      if (plate_number !== undefined && String(plate_number).trim() !== '') {
        payload.plate_number = String(plate_number).trim();
      }
      if (team_name !== undefined && String(team_name).trim() !== '') {
        payload.team_name = String(team_name).trim();
      }
      if (team_id !== undefined) {
        payload.team_id = team_id;
      }
      if (location !== undefined && String(location).trim() !== '') {
        payload.location = normalizeSiteLocation(location);
      }
      if (reason !== undefined && String(reason).trim() !== '') {
        payload.reason = String(reason).trim();
      }
      if (expected_updated_at) {
        payload.expected_updated_at = expected_updated_at;
      }

      const res = await apiFetch(`/api/movements/${encodeURIComponent(movementId)}/vehicle-team`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {})
        },
        body: JSON.stringify(payload)
      });

      const result = await res.json().catch(() => ({}));
      if (!res.ok || !result.success) {
        if (res.status === 409) {
          refreshData();
        }
        return { success: false, error: result.error || 'Failed to save Vehicle Number / Duty Team changes.' };
      }

      const applied = result.movement ? upsertMovementInState(result.movement) : null;
      if (Array.isArray(result.updatedMovements)) {
        result.updatedMovements.forEach(m => {
          if (m) upsertMovementInState(m);
        });
      }
      if (applied) {
        setWeeklySummaries(prev => {
          if (!Array.isArray(prev) || prev.length === 0) return prev;
          let changed = false;
          const nextWeeks = prev.map(w => {
            if (!Array.isArray(w?.vehicle_summaries)) return w;
            let weekHit = false;
            const nextSummaries = w.vehicle_summaries.map(vs => ({
              ...vs,
              records: (vs.records || []).map(r => {
                if (r && r.id === applied.id) {
                  weekHit = true;
                  return {
                    ...r,
                    plate_number: applied.plate_number,
                    vehicle_number: applied.compact_plate || applied.vehicle_number,
                    compact_plate: applied.compact_plate,
                    location: applied.location || r.location,
                    team: applied.team,
                    team_name: applied.team_name
                  };
                }
                return r;
              })
            }));
            if (!weekHit) return w;
            changed = true;
            return { ...w, vehicle_summaries: nextSummaries };
          });
          return changed ? nextWeeks : prev;
        });
      } else {
        await refreshData();
      }

      return {
        success: true,
        movement: applied || result.movement,
        updatedMovements: result.updatedMovements || [],
        conflicts: result.conflicts || [],
        warnings: result.warnings || [],
        auditLog: result.auditLog || null
      };
    } catch (err) {
      return { success: false, error: err.message || 'Network error while saving changes.' };
    } finally {
      inFlightOpsRef.current.delete(opKey);
    }
  };

  // Staff-limited edit: permits Site, Vehicle Number, and IN/OUT Time on authenticated staff's own records
  const staffEditMovement = async (movementId, { location, plate_number, entry_time, exit_time, expected_updated_at } = {}) => {
    if (!isAuthenticated || !authToken) {
      return { success: false, error: 'Authentication required to edit records.' };
    }
    if (profile?.role === 'user') {
      return { success: false, error: 'Read-only User account cannot edit movement records.' };
    }
    if (profile?.role === 'permit') {
      return { success: false, error: 'Permit Team account must use Permit Verification.' };
    }
    if (!movementId || String(movementId).startsWith('offline_')) {
      return { success: false, error: 'Please sync this movement to the cloud before editing.' };
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { success: false, error: 'Internet connection is required to verify permissions and log audit history.' };
    }

    const opKey = `staff_edit:${movementId}`;
    if (inFlightOpsRef.current.has(opKey)) {
      return { success: false, error: 'Edit is already being saved for this movement.' };
    }
    inFlightOpsRef.current.add(opKey);
    setIsSyncing(true);

    try {
      const payload = {};
      if (location !== undefined && location !== '') {
        payload.location = normalizeSiteLocation(location);
      }
      if (plate_number !== undefined && String(plate_number).trim() !== '') {
        payload.plate_number = String(plate_number).trim();
      }
      if (entry_time !== undefined && String(entry_time).trim() !== '') {
        payload.entry_time = String(entry_time).trim();
      }
      if (exit_time !== undefined && String(exit_time).trim() !== '') {
        payload.exit_time = String(exit_time).trim();
      }
      if (expected_updated_at) {
        payload.expected_updated_at = expected_updated_at;
      }

      const res = await apiFetch(`/api/movements/${encodeURIComponent(movementId)}/staff-edit`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {})
        },
        body: JSON.stringify(payload)
      });

      const result = await res.json().catch(() => ({}));
      if (!res.ok || !result.success) {
        if (res.status === 409) {
          refreshData();
        }
        return { success: false, error: result.error || 'Failed to save changes.' };
      }

      const applied = result.movement ? upsertMovementInState(result.movement) : null;
      if (Array.isArray(result.updatedMovements)) {
        result.updatedMovements.forEach(m => {
          if (m) upsertMovementInState(m);
        });
      }
      if (!applied) {
        await refreshData();
      }
      return {
        success: true,
        movement: applied || result.movement,
        updatedMovements: result.updatedMovements || [],
        conflicts: result.conflicts || [],
        warnings: result.warnings || [],
        auditLog: result.auditLog || null
      };
    } catch (err) {
      return { success: false, error: err.message || 'Network error while saving changes.' };
    } finally {
      inFlightOpsRef.current.delete(opKey);
      setIsSyncing(false);
    }
  };

  // Permit / Team Verification + Atomic Vehicle Number & Destination Site Synchronization
  const verifyMovementPermit = async (movementId, { plate_number, team_name, team_id, location, permit_notes, expected_updated_at } = {}) => {
    if (!isAuthenticated || !authToken) {
      return { success: false, error: 'Authentication required for Permit Verification.' };
    }
    const canVerify =
      profile?.role === 'permit' ||
      profile?.role === 'admin' ||
      (profile?.role === 'staff' && Boolean(profile?.can_verify_permit));
    if (!canVerify) {
      return { success: false, error: 'Separate Permit Team authorization is required to verify permits.' };
    }
    if (!movementId || String(movementId).startsWith('offline_')) {
      return { success: false, error: 'Please sync this movement to the cloud before verifying.' };
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { success: false, error: 'Internet connection is required for Permit Verification.' };
    }

    const opKey = `permit_verify:${movementId}`;
    if (inFlightOpsRef.current.has(opKey)) {
      return { success: false, error: 'Verification is already being saved for this movement.' };
    }
    inFlightOpsRef.current.add(opKey);
    setIsSyncing(true);

    try {
      const payload = {};
      if (plate_number !== undefined && String(plate_number).trim() !== '') {
        payload.plate_number = String(plate_number).trim();
      }
      if (team_name !== undefined && String(team_name).trim() !== '') {
        payload.team_name = String(team_name).trim();
      }
      if (team_id !== undefined) {
        payload.team_id = team_id;
      }
      if (location !== undefined && String(location).trim() !== '') {
        payload.location = normalizeSiteLocation(location);
      }
      if (permit_notes !== undefined) {
        payload.permit_notes = String(permit_notes || '').trim();
      }
      if (expected_updated_at) {
        payload.expected_updated_at = expected_updated_at;
      }

      const res = await apiFetch(`/api/movements/${encodeURIComponent(movementId)}/permit-verify`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {})
        },
        body: JSON.stringify(payload)
      });

      const result = await res.json().catch(() => ({}));
      if (!res.ok || !result.success) {
        if (res.status === 409) {
          refreshData();
        }
        return { success: false, error: result.error || 'Failed to save Permit Verification.' };
      }

      const applied = result.movement ? upsertMovementInState(result.movement) : null;
      if (Array.isArray(result.updatedMovements)) {
        result.updatedMovements.forEach(m => {
          if (m) upsertMovementInState(m);
        });
      }
      if (applied) {
        setWeeklySummaries(prev => {
          if (!Array.isArray(prev) || prev.length === 0) return prev;
          let changed = false;
          const nextWeeks = prev.map(w => {
            if (!Array.isArray(w?.vehicle_summaries)) return w;
            let weekHit = false;
            const nextSummaries = w.vehicle_summaries.map(vs => ({
              ...vs,
              records: (vs.records || []).map(r => {
                if (r && r.id === applied.id) {
                  weekHit = true;
                  return {
                    ...r,
                    plate_number: applied.plate_number,
                    vehicle_number: applied.compact_plate || applied.vehicle_number,
                    compact_plate: applied.compact_plate,
                    location: applied.location || r.location,
                    team: applied.team,
                    team_name: applied.team_name,
                    permit_status: applied.permit_status,
                    permit_verified: applied.permit_verified
                  };
                }
                return r;
              })
            }));
            if (!weekHit) return w;
            changed = true;
            return { ...w, vehicle_summaries: nextSummaries };
          });
          return changed ? nextWeeks : prev;
        });
      } else {
        await refreshData();
      }
      return {
        success: true,
        movement: applied || result.movement,
        updatedMovements: result.updatedMovements || [],
        conflicts: result.conflicts || [],
        warnings: result.warnings || [],
        auditLog: result.auditLog || null
      };
    } catch (err) {
      return { success: false, error: err.message || 'Network error while saving verification.' };
    } finally {
      inFlightOpsRef.current.delete(opKey);
      setIsSyncing(false);
    }
  };

  // Safely revoke/undo an accidental OUT and restore vehicle to Inside Now / Pending OUT (Admin & site-authorized Staff)
  const revertMovementOut = async (movementId, reason = '') => {
    if (!profile || profile.role === 'user' || profile.role === 'permit') {
      return { success: false, error: 'Access Denied: Operations Staff or Administrator privileges required to revoke OUT.' };
    }
    if (!movementId) {
      return { success: false, error: 'Movement ID is required.' };
    }
    const opKey = `revert_${movementId}`;
    if (inFlightOpsRef.current.has(opKey)) {
      return { success: false, error: 'OUT reversal already in progress.' };
    }
    inFlightOpsRef.current.add(opKey);

    try {
      const res = await apiFetch(`/api/movements/${encodeURIComponent(movementId)}/revert-out`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: reason || '' })
      });
      const result = await res.json().catch(() => ({}));
      if (res.ok && result.success && result.movement) {
        const applied = upsertMovementInState(result.movement);
        return { success: true, movement: applied || result.movement, auditEvent: result.audit_event || null };
      }
      return { success: false, error: result.error || 'Failed to revoke completed OUT record.' };
    } catch (err) {
      return { success: false, error: err.message || 'Network error while revoking OUT.' };
    } finally {
      inFlightOpsRef.current.delete(opKey);
    }
  };

  const togglePermitAccess = async (nextEnabled) => {
    if (!profile || profile.role !== 'admin' || profile.is_temporary_admin) {
      return { success: false, error: 'Forbidden: Only a permanent Administrator can modify Permit Access Control.' };
    }
    try {
      const res = await apiFetch('/api/settings/permit-access', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {})
        },
        body: JSON.stringify({ enabled: Boolean(nextEnabled) })
      });
      const result = await res.json().catch(() => ({}));
      if (res.ok && result.success) {
        setPermitAccessEnabled(Boolean(result.enabled));
        setPermitAccessMeta({
          updated_at: result.updated_at || new Date().toISOString(),
          updated_by: result.updated_by || profile.email || profile.name
        });
        return { success: true, enabled: Boolean(result.enabled) };
      }
      return { success: false, error: result.error || 'Failed to update Permit Access setting.' };
    } catch (err) {
      return { success: false, error: err.message || 'Network error updating Permit Access.' };
    }
  };

  const revokePermitVerification = async (movementId, reason = '') => {
    if (!profile || profile.role !== 'admin' || profile.is_temporary_admin) {
      return { success: false, error: 'Forbidden: Only a permanent Administrator can revoke Permit Verification.' };
    }
    if (!movementId) {
      return { success: false, error: 'Movement ID is required.' };
    }
    const cleanReason = String(reason || '').trim();
    if (!cleanReason) {
      return { success: false, error: 'A revocation reason is required.' };
    }
    const opKey = `revoke_permit_${movementId}`;
    if (inFlightOpsRef.current.has(opKey)) {
      return { success: false, error: 'Permit revocation already in progress.' };
    }
    inFlightOpsRef.current.add(opKey);
    try {
      const res = await apiFetch(`/api/movements/${encodeURIComponent(movementId)}/revoke-permit`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {})
        },
        body: JSON.stringify({ reason: cleanReason })
      });
      const result = await res.json().catch(() => ({}));
      if (res.ok && result.success && result.movement) {
        const applied = upsertMovementInState(result.movement);
        return { success: true, movement: applied || result.movement, auditLog: result.auditLog || null };
      }
      return { success: false, error: result.error || 'Failed to revoke Permit Verification.' };
    } catch (err) {
      return { success: false, error: err.message || 'Network error while revoking Permit Verification.' };
    } finally {
      inFlightOpsRef.current.delete(opKey);
    }
  };

  const movePermitPendingToUnique = async (movementId, reason = '') => {
    if (!profile || profile.role !== 'admin') {
      return { success: false, error: 'Forbidden: Only Admin or Temp Admin can move a Permit-Pending vehicle to UNIQUE.' };
    }
    if (!movementId) {
      return { success: false, error: 'Movement ID is required.' };
    }
    const cleanReason = String(reason || '').trim();
    if (!cleanReason) {
      return { success: false, error: 'A mandatory reason is required before moving to UNIQUE.' };
    }
    const opKey = `move_unique_${movementId}`;
    if (inFlightOpsRef.current.has(opKey)) {
      return { success: false, error: 'Move to UNIQUE already in progress.' };
    }
    inFlightOpsRef.current.add(opKey);
    try {
      const res = await apiFetch(`/api/movements/${encodeURIComponent(movementId)}/move-to-unique`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {})
        },
        body: JSON.stringify({ reason: cleanReason })
      });
      const result = await res.json().catch(() => ({}));
      if (res.ok && result.success && result.movement) {
        const applied = upsertMovementInState(result.movement);
        return { success: true, movement: applied || result.movement, auditLog: result.auditLog || null };
      }
      return { success: false, error: result.error || 'Failed to move vehicle to UNIQUE.' };
    } catch (err) {
      return { success: false, error: err.message || 'Network error while moving vehicle to UNIQUE.' };
    } finally {
      inFlightOpsRef.current.delete(opKey);
    }
  };

  // Admin-only: Fetch recently deleted movement records (supports optional date filter & higher limit)
  const fetchDeletedMovements = useCallback(async (locationFilter = 'ALL', options = {}) => {
    if (!profile || profile.role !== 'admin') {
      setDeletedMovements([]);
      return { success: false, error: 'Access Denied: Administrator privileges required.' };
    }
    setIsLoadingDeleted(true);
    try {
      const limitVal = Math.min(Math.max(parseInt(options?.limit, 10) || 50, 1), 200);
      const locQuery = locationFilter && locationFilter !== 'ALL' ? `&location=${encodeURIComponent(locationFilter)}` : '';
      const entryDateQuery = options?.entryDate ? `&entryDate=${encodeURIComponent(options.entryDate)}` : '';
      const deletedDateQuery = options?.deletedDate ? `&deletedDate=${encodeURIComponent(options.deletedDate)}` : '';
      const res = await apiFetch(`/api/movements/deleted?limit=${limitVal}${locQuery}${entryDateQuery}${deletedDateQuery}`);
      const result = await res.json().catch(() => ({}));
      if (res.ok && result.success && Array.isArray(result.deletedMovements)) {
        setDeletedMovements(result.deletedMovements);
        return { success: true, deletedMovements: result.deletedMovements };
      }
      return { success: false, error: result.error || 'Failed to load recently deleted records.' };
    } catch (err) {
      return { success: false, error: err.message || 'Network error loading recently deleted records.' };
    } finally {
      setIsLoadingDeleted(false);
    }
  }, [profile]);

  // Admin-only: Restore one deleted record cleanly back into movements
  const restoreDeletedRecord = async (deletedId) => {
    if (!profile || profile.role !== 'admin') {
      return { success: false, error: 'Access Denied: Only Admin can restore deleted records.' };
    }
    if (!deletedId) {
      return { success: false, error: 'Record ID is required.' };
    }
    const opKey = `restore_del_${deletedId}`;
    if (inFlightOpsRef.current.has(opKey)) {
      return { success: false, error: 'Restore already in progress.' };
    }
    inFlightOpsRef.current.add(opKey);

    try {
      const res = await apiFetch(`/api/movements/deleted/${encodeURIComponent(deletedId)}/restore`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      });
      const result = await res.json().catch(() => ({}));
      if (res.ok && result.success && result.movement) {
        const applied = upsertMovementInState(result.movement);
        setDeletedMovements(prev => prev.filter(d => d.original_id !== deletedId && d.id !== deletedId));
        return { success: true, movement: applied || result.movement };
      }
      return { success: false, error: result.error || 'Failed to restore deleted record.' };
    } catch (err) {
      return { success: false, error: err.message || 'Network error while restoring deleted record.' };
    } finally {
      inFlightOpsRef.current.delete(opKey);
    }
  };

  // Admin-only: Permanently purge a record from Recently Deleted (non-recoverable)
  const permanentlyDeleteArchivedRecord = async (deletedId) => {
    if (!profile || profile.role !== 'admin') {
      return { success: false, error: 'Access Denied: Only Admin can permanently delete archived records.' };
    }
    if (!deletedId) {
      return { success: false, error: 'Record ID is required.' };
    }
    const opKey = `perm_del_${deletedId}`;
    if (inFlightOpsRef.current.has(opKey)) {
      return { success: false, error: 'Permanent deletion already in progress.' };
    }
    inFlightOpsRef.current.add(opKey);

    try {
      const res = await apiFetch(`/api/movements/deleted/${encodeURIComponent(deletedId)}`, {
        method: 'DELETE'
      });
      const result = await res.json().catch(() => ({}));
      if (res.ok && result.success) {
        setDeletedMovements(prev => prev.filter(d => d.original_id !== deletedId && d.id !== deletedId));
        return { success: true };
      }
      return { success: false, error: result.error || 'Failed to permanently delete archived record.' };
    } catch (err) {
      return { success: false, error: err.message || 'Network error while permanently deleting record.' };
    } finally {
      inFlightOpsRef.current.delete(opKey);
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

  // Assign or update Duty Team on any movement (uses /vehicle-team for Temp Admin & IN Staff with audit logging)
  const assignMovementTeam = async (movementId, teamName, teamId = null) => {
    if (profile?.role === 'user') {
      return { success: false, error: 'Read-only User account cannot modify Duty Team.' };
    }
    const raw = (teamName || '').toString().trim();
    const normalizedTeam = raw ? (/^\d+$/.test(raw) ? `Team ${raw}` : raw) : 'Team 1';

    if (profile?.is_temporary_admin || (profile?.role === 'staff' && profile?.staff_mode === 'in') || profile?.role === 'permit') {
      const vtRes = await editMovementVehicleAndTeam(movementId, {
        team_name: normalizedTeam,
        ...(teamId !== null ? { team_id: teamId } : {})
      });
      return vtRes?.success ? { success: true, team: normalizedTeam, movement: vtRes.movement } : vtRes;
    }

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
    if (!profile || profile.role !== 'admin') {
      return { success: false, error: 'Access Denied: Only Admin can manage teams.' };
    }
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
        setTeams(prev => sortTeamsInOrder([...prev, data.team]));
        return { success: true, team: data.team };
      }
      return { success: false, error: data.error || 'Failed to create team.' };
    } catch (err) {
      return { success: false, error: err.message || 'Network error while creating team.' };
    }
  };

  const updateTeam = async (id, updateData) => {
    if (!profile || profile.role !== 'admin') {
      return { success: false, error: 'Access Denied: Only Admin can update teams.' };
    }
    try {
      const res = await apiFetch(`/api/teams/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updateData)
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success && data.team) {
        setTeams(prev => sortTeamsInOrder(prev.map(t => (t.id === id ? data.team : t))));
        return { success: true, team: data.team };
      }
      return { success: false, error: data.error || 'Failed to update team.' };
    } catch (err) {
      return { success: false, error: err.message || 'Network error while updating team.' };
    }
  };

  const deleteTeam = async (id) => {
    if (!profile || profile.role !== 'admin') {
      return { success: false, error: 'Access Denied: Only Admin can delete teams.' };
    }
    try {
      const res = await apiFetch(`/api/teams/${id}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setTeams(prev => sortTeamsInOrder(prev.filter(t => t.id !== id)));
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
    () => reconstructArchivedMovements(weeklySummaries, movements, null, isAdmin ? null : allowedSites),
    [weeklySummaries, movements, isAdmin, allowedSites]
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

  const dismissOfflineSyncNotice = useCallback(() => setOfflineSyncNotice(null), []);

  const contextValue = useMemo(() => ({
    movements,
    weeklySummaries,
    historicalMovements,
    activeLorries,
    activeLocation,
    setActiveLocation,
    selectedSiteScope,
    setSelectedSiteScope,
    siteLocations,
    allowedSites,
    canAccessAllSites,
    todayIST,
    yesterdayIST,
    lorries,
    teams,
    states,
    stats,
    isLoading,
    isSyncing,
    isInitialSyncPending,
    isHistoryLoading,
    historyProgress,
    syncStatus,
    lastSyncTime,
    pendingSyncCount: offlineQueue.length,
    offlineSyncNotice,
    dismissOfflineSyncNotice,
    refreshData,
    fetchDateInsideStats,
    fetchActiveInsideByDate,
    recordEntry,
    recordExit,
    checkLorryInsideStatus,
    verifyLorryInsideStatusInDB,
    getLorryTripInfo,
    getMovementTripNumber,
    updateMovement,
    staffEditMovement,
    editMovementVehicleAndTeam,
    verifyMovementPermit,
    permitAccessEnabled,
    permitAccessMeta,
    togglePermitAccess,
    revokePermitVerification,
    movePermitPendingToUnique,
    revertMovementOut,
    deletedMovements,
    isLoadingDeleted,
    fetchDeletedMovements,
    restoreDeletedRecord,
    permanentlyDeleteArchivedRecord,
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
  }), [
    movements,
    deletedMovements,
    isLoadingDeleted,
    weeklySummaries,
    historicalMovements,
    activeLorries,
    activeLocation,
    setActiveLocation,
    selectedSiteScope,
    setSelectedSiteScope,
    siteLocations,
    allowedSites,
    canAccessAllSites,
    todayIST,
    yesterdayIST,
    lorries,
    teams,
    states,
    stats,
    isLoading,
    isSyncing,
    isInitialSyncPending,
    isHistoryLoading,
    historyProgress,
    syncStatus,
    lastSyncTime,
    offlineQueue.length,
    offlineSyncNotice,
    dismissOfflineSyncNotice,
    refreshData,
    fetchDateInsideStats,
    fetchActiveInsideByDate,
    fetchDeletedMovements,
    checkLorryInsideStatus,
    verifyLorryInsideStatusInDB,
    getLorryTripInfo,
    getMovementTripNumber,
    undoSnapshot,
    tripTiers,
    permitAccessEnabled,
    permitAccessMeta,
    authToken,
    profile
  ]);

  return (
    <LorryDataContext.Provider value={contextValue}>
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
