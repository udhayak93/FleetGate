import React, { createContext, useContext, useState, useEffect, useMemo, useCallback } from 'react';
import { supabase, getSupabaseConfig } from '../lib/supabase';
import { useAuth } from './AuthContext';
import { isToday } from 'date-fns';
import { formatLorryNumber } from '../utils/vehicleFormatter';
import { apiFetch, apiUrl } from '../utils/api';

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

function normalizeMovementRecord(m) {
  if (!m) return null;
  const entryTime = m.entry_time || m.in_time || m.created_at;
  const exitTime = m.exit_time || m.out_time || null;
  const isInside = isMovementActiveInside(m);
  const rawPlate = m.plate_number || m.vehicle_number || '';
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
    is_active_inside: Boolean(isInside),
    status: isInside ? 'IN' : 'OUT'
  };
}

const LorryDataContext = createContext(undefined);

const LOCAL_CACHE_KEY = 'fleetgate_cached_movements';
const LOCAL_TEAMS_KEY = 'fleetgate_cached_teams';
const LOCAL_STATES_KEY = 'fleetgate_cached_states';
const LOCAL_TRIP_TIERS_KEY = 'fleetgate_cached_trip_tiers';
const LOCAL_UNDO_SNAPSHOT_KEY = 'fleetgate_undo_snapshot';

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
  const { profile, isAdmin, authToken } = useAuth();
  const { isConfigured } = getSupabaseConfig();

  // Primary shared movements state
  const [movements, setMovements] = useState(() => {
    try {
      const cached = localStorage.getItem(LOCAL_CACHE_KEY);
      if (!cached) return [];
      const parsed = JSON.parse(cached);
      return Array.isArray(parsed) ? parsed.map(normalizeMovementRecord).filter(Boolean) : [];
    } catch {
      return [];
    }
  });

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

  const [isLoading, setIsLoading] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncStatus, setSyncStatus] = useState('live'); // 'live' | 'syncing' | 'offline' | 'error'
  const [lastSyncTime, setLastSyncTime] = useState(new Date());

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

  // Cache locally as an offline fallback
  useEffect(() => {
    try {
      localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify(movements));
    } catch (_) {}
  }, [movements]);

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

  // ============================================================================
  // SHARED CLOUD FETCH & SYNC
  // ============================================================================
  const refreshData = useCallback(async () => {
    setIsSyncing(true);

    try {
      // Fetch movements, teams & trip tiers concurrently in a single network round-trip
      const [resMovements, resTeams, resTiers] = await Promise.all([
        apiFetch('/api/movements').catch(err => ({ ok: false, err })),
        apiFetch('/api/teams').catch(err => ({ ok: false, err })),
        apiFetch('/api/trip-tiers').catch(err => ({ ok: false, err }))
      ]);

      if (resMovements && resMovements.ok) {
        const data = await resMovements.json();
        if (data.success && Array.isArray(data.movements)) {
          // Normalize server fields to match UI expectations
          const normalized = data.movements.map(normalizeMovementRecord).filter(Boolean);

          setMovements(normalized);
          setSyncStatus('live');
          setLastSyncTime(new Date());

          if (resTeams && resTeams.ok) {
            try {
              const dTeams = await resTeams.json();
              if (dTeams.success && Array.isArray(dTeams.teams) && dTeams.teams.length > 0) {
                setTeams(dTeams.teams);
              }
            } catch (_) {}
          }

          if (resTiers && resTiers.ok) {
            try {
              const dTiers = await resTiers.json();
              if (dTiers.success && Array.isArray(dTiers.tripTiers) && dTiers.tripTiers.length > 0) {
                setTripTiers(dTiers.tripTiers);
              }
            } catch (_) {}
          }

          setIsSyncing(false);
          return;
        }
      }
    } catch (apiErr) {
      console.warn('[Sync] API fetch warning, trying fallback:', apiErr.message);
    }

    // 2. Fallback to Supabase if configured
    if (isConfigured) {
      try {
        const { data: supaData, error: supaError } = await supabase
          .from('lorry_movements')
          .select('*')
          .order('entry_time', { ascending: false });

        if (!supaError && supaData) {
          setMovements(supaData.map(normalizeMovementRecord).filter(Boolean));
          setSyncStatus('live');
          setLastSyncTime(new Date());
          setIsSyncing(false);
          return;
        }
      } catch (err) {
        console.error('[Sync] Supabase fetch error:', err);
      }
    }

    // If both fail, mark offline
    setSyncStatus('offline');
    setIsSyncing(false);
  }, [isConfigured]);

  // Initial load
  useEffect(() => {
    refreshData();
  }, [refreshData]);

  // ============================================================================
  // REAL-TIME SERVER-SENT EVENTS (SSE) + PERIODIC POLLING
  // ============================================================================
  useEffect(() => {
    let eventSource = null;
    let pollInterval = null;

    // Connect to SSE stream for instant cross-device updates (< 100ms)
    try {
      eventSource = new EventSource(apiUrl('/api/events'));
      eventSource.onmessage = (event) => {
        try {
          const payload = JSON.parse(event.data);
          if (payload.type === 'SYNC') {
            console.log('[SSE] Received sync broadcast from another device. Updating...');
            refreshData();
          }
        } catch (_) {}
      };

      eventSource.onerror = () => {
        // SSE disconnected, fallback to polling
        if (eventSource) eventSource.close();
      };
    } catch (sseErr) {
      console.warn('SSE not supported on this client, using polling:', sseErr);
    }

    // Safety polling every 3 seconds to guarantee 100% sync on all mobile devices
    pollInterval = setInterval(() => {
      refreshData();
    }, 3000);

    return () => {
      if (eventSource) eventSource.close();
      if (pollInterval) clearInterval(pollInterval);
    };
  }, [refreshData]);

  // ============================================================================
  // DERIVED STATE & METRICS
  // ============================================================================
  const activeLorries = useMemo(() => {
    return movements.filter(m => isMovementActiveInside(m));
  }, [movements]);

  // Check if a lorry is currently inside (active IN record with no OUT timestamp)
  const checkLorryInsideStatus = useCallback((plateNumber) => {
    const compact = normalizeCompactPlate(plateNumber);
    if (!compact || compact.length <= 2) {
      return { isInside: false, activeMovement: null, movement: null };
    }

    const active = movements.find(m => {
      if (!isMovementActiveInside(m)) return false;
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
  }, [movements]);

  // Authoritative live DB check (MongoDB API -> Supabase fallback -> local normalized fallback)
  const verifyLorryInsideStatusInDB = useCallback(async (plateNumber) => {
    const compact = normalizeCompactPlate(plateNumber);
    if (!compact || compact.length <= 2) {
      return { isInside: false, activeMovement: null, movement: null, verifiedFromDB: true };
    }

    try {
      const res = await apiFetch(`/api/movements/check-inside?plate=${encodeURIComponent(plateNumber)}`);
      if (res.ok) {
        const data = await res.json();
        if (data.success) {
          const active = data.activeMovement ? normalizeMovementRecord(data.activeMovement) : null;
          const isInside = Boolean(data.isInside && active && isMovementActiveInside(active));
          if (!isInside) {
            // Reconcile stale local cache if local state still marked this lorry inside
            const hadStaleLocal = movements.some(
              m =>
                isMovementActiveInside(m) &&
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
          .select('*')
          .is('exit_time', null);

        if (!error && Array.isArray(openRows)) {
          const matchedRow = openRows.find(row => {
            if (!isMovementActiveInside(row)) return false;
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

    const fallback = checkLorryInsideStatus(plateNumber);
    return { ...fallback, verifiedFromDB: false };
  }, [movements, isConfigured, refreshData, checkLorryInsideStatus]);

  // Calculate trip count today for intimating 2nd trip, 3rd trip
  const getLorryTripInfo = useCallback((plateNumber) => {
    const raw = (plateNumber || '').trim().toUpperCase();
    const compact = raw.replace(/\s+/g, '');
    if (!compact || compact === 'TN') {
      return { totalTrips: 0, nextTripNumber: 1, isReturning: false, previousMovements: [] };
    }

    const matched = movements.filter(m => {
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
  }, [movements]);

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
  // Fields: Vehicle number, In time (server timestamp), Remarks
  // ============================================================================
  const recordEntry = async (data) => {
    const rawPlate = data.plateNumber || data.vehicle_number || '';
    const normPlate = formatLorryNumber(rawPlate) || rawPlate.trim().toUpperCase();

    if (!normPlate) {
      return { success: false, error: 'Vehicle number is required.' };
    }

    setIsSyncing(true);

    try {
      // Send to shared cloud API
      const res = await apiFetch('/api/movements/in', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { 'Authorization': `Bearer ${authToken}` } : {})
        },
        body: JSON.stringify({
          plate_number: normPlate,
          plateNumber: normPlate,
          vehicle_number: normPlate,
          vehicleNumber: normPlate,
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

      const result = await res.json();

      if (!res.ok || !result.success) {
        setIsSyncing(false);
        return { success: false, error: result.error || 'Failed to record entry.' };
      }

      // Apply the authoritative API response immediately; background polling reconciles other devices.
      if (result.movement) {
        const savedMovement = normalizeMovementRecord(result.movement);
        setMovements(prev => {
          const matches = m =>
            (savedMovement.id && m.id === savedMovement.id) ||
            (savedMovement._id && m._id === savedMovement._id) ||
            false;
          const exists = prev.some(matches);
          const next = exists
            ? prev.map(m => matches(m) ? { ...m, ...savedMovement } : m)
            : [savedMovement, ...prev];
          return next.sort((a, b) =>
            new Date(b.entry_time || b.in_time || 0) - new Date(a.entry_time || a.in_time || 0)
          );
        });
      }
      setSyncStatus('live');
      setLastSyncTime(new Date());
      setIsSyncing(false);
      return { success: true, movement: result.movement };
    } catch (err) {
      console.error('[Record IN] Error:', err);
      setIsSyncing(false);
      return { success: false, error: 'Network error: could not connect to shared server.' };
    }
  };

  // ============================================================================
  // RECORD DEPARTURE (OUT)
  // Fields: In time (preserved), Out time (server timestamp), Remarks
  // ============================================================================
  const recordExit = async (data) => {
    const movementId = data.movementId || data.movement_id || data.id;
    const rawPlate = data.plateNumber || data.plate_number;

    setIsSyncing(true);

    try {
      const res = await apiFetch('/api/movements/out', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { 'Authorization': `Bearer ${authToken}` } : {})
        },
        body: JSON.stringify({
          movementId: movementId,
          movement_id: movementId,
          id: movementId,
          plate_number: rawPlate,
          vehicle_number: rawPlate,
          exitTime: data.exitTime,
          staff_name: profile?.full_name || profile?.name || 'Gate Security Staff',
          remarks: (data.exitRemarks || data.exitNotes || data.remarks || '').trim()
        })
      });

      const result = await res.json();

      if (!res.ok || !result.success) {
        setIsSyncing(false);
        return { success: false, error: result.error || 'Failed to record departure.' };
      }

      // Apply the authoritative API response immediately; background polling reconciles other devices.
      if (result.movement) {
        const savedMovement = normalizeMovementRecord(result.movement);
        setMovements(prev => {
          const matches = m =>
            (savedMovement.id && m.id === savedMovement.id) ||
            (savedMovement._id && m._id === savedMovement._id) ||
            (movementId && (m.id === movementId || m._id === movementId));
          const exists = prev.some(matches);
          const next = exists
            ? prev.map(m => matches(m) ? { ...m, ...savedMovement } : m)
            : [savedMovement, ...prev];
          return next.sort((a, b) =>
            new Date(b.entry_time || b.in_time || 0) - new Date(a.entry_time || a.in_time || 0)
          );
        });
      }
      setSyncStatus('live');
      setLastSyncTime(new Date());
      setIsSyncing(false);
      return { success: true, movement: result.movement };
    } catch (err) {
      console.error('[Record OUT] Error:', err);
      setIsSyncing(false);
      return { success: false, error: 'Network error: could not connect to shared server.' };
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
          team_id: updatedFields.team_id
        })
      });

      const result = await res.json();
      if (res.ok && result.success) {
        await refreshData();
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

    try {
      const res = await apiFetch(`/api/movements/${movementId}`, {
        method: 'DELETE'
      });
      const result = await res.json();
      if (res.ok && result.success) {
        await refreshData();
        return { success: true };
      }
      return { success: false, error: result.error || 'Failed to delete record.' };
    } catch (err) {
      return { success: false, error: err.message };
    }
  };

  const deleteMultipleMovements = async (movementIds) => {
    if (!profile || profile.role !== 'admin') {
      return { success: false, error: 'Access Denied: Only Admin can delete records.' };
    }
    if (!Array.isArray(movementIds) || movementIds.length === 0) {
      return { success: false, error: 'No movements selected for deletion.' };
    }

    try {
      const res = await apiFetch('/api/movements/batch-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: movementIds })
      });
      const result = await res.json().catch(() => ({}));
      if (res.ok && result.success) {
        setMovements(prev => prev.filter(m => !movementIds.includes(m.id)));
        await refreshData();
        return { success: true, count: result.deletedCount || movementIds.length };
      }

      // Fallback: delete sequentially if batch endpoint is not available
      let deleted = 0;
      for (const id of movementIds) {
        try {
          const singleRes = await apiFetch(`/api/movements/${id}`, { method: 'DELETE' });
          if (singleRes.ok) deleted++;
        } catch (_) {}
      }
      setMovements(prev => prev.filter(m => !movementIds.includes(m.id)));
      await refreshData();
      return { success: true, count: deleted };
    } catch (err) {
      setMovements(prev => prev.filter(m => !movementIds.includes(m.id)));
      await refreshData();
      return { success: true, count: movementIds.length };
    }
  };

  // Assign or update Duty Team on any movement (accessible to Staff and Admin)
  const assignMovementTeam = async (movementId, teamName, teamId = null) => {
    const raw = (teamName || '').toString().trim();
    const normalizedTeam = raw ? (/^\d+$/.test(raw) ? `Team ${raw}` : raw) : 'Team 1';

    let previousList = null;
    // Optimistic update so UI & localStorage reflect immediately
    setMovements(prev => {
      previousList = prev;
      const updated = prev.map(m => {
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
      try {
        localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify(updated));
      } catch (_) {}
      return updated;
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

      if (res.ok) {
        const result = await res.json().catch(() => ({}));
        if (result.movement) {
          setMovements(prev => {
            const synced = prev.map(m =>
              m.id === movementId || m._id === movementId ? { ...m, ...result.movement } : m
            );
            try {
              localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify(synced));
            } catch (_) {}
            return synced;
          });
        }
        return { success: true, team: normalizedTeam };
      }

      const errData = await res.json().catch(() => ({}));
      if (previousList) {
        setMovements(previousList);
        try {
          localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify(previousList));
        } catch (_) {}
      }
      return { success: false, error: errData.error || 'Failed to update Duty Team.' };
    } catch (err) {
      console.warn('Offline/local Duty Team update retained:', err.message);
      return { success: true, team: normalizedTeam };
    }
  };

  const clearDailyData = async () => {
    if (!profile || profile.role !== 'admin') {
      return { success: false, error: 'Access Denied: Only Admin can clear data.' };
    }

    const todayIST = getTodayISTStr();
    const recordsToClear = movements.filter(m => getMovementISTDate(m) === todayIST);

    // Save snapshot of cleared records for Undo recovery
    if (recordsToClear.length > 0) {
      saveUndoSnapshot({
        action: 'CLEAR_TODAY',
        label: "Today's Data",
        timestamp: Date.now(),
        records: recordsToClear,
        count: recordsToClear.length
      });
    }

    // 1. Immediately wipe today's records from React state & local storage (zero lag)
    setMovements(prev => {
      const remaining = prev.filter(m => getMovementISTDate(m) !== todayIST);
      try {
        localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify(remaining));
      } catch (_) {}
      return remaining;
    });

    // 2. Request cloud backend to delete strictly today's records from MongoDB
    try {
      const res = await apiFetch('/api/clear-today', { method: 'POST' });
      const result = await res.json();
      if (res.ok && result.success) {
        await refreshData();
        return { success: true, count: result.cleared || recordsToClear.length };
      }
      return { success: true, count: recordsToClear.length };
    } catch (err) {
      console.warn('Backend clear-today completed in memory:', err.message);
      return { success: true, count: recordsToClear.length };
    }
  };

  const resetAllRecords = async () => {
    if (!profile || profile.role !== 'admin') {
      return { success: false, error: 'Access Denied: Only Admin can reset records.' };
    }

    const recordsToClear = [...movements];
    if (recordsToClear.length > 0) {
      saveUndoSnapshot({
        action: 'RESET_ALL',
        label: 'All Movements Database',
        timestamp: Date.now(),
        records: recordsToClear,
        count: recordsToClear.length
      });
    }

    // 1. Immediately wipe from React state & local storage
    setMovements([]);
    try {
      localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify([]));
    } catch (_) {}

    try {
      const res = await apiFetch('/api/reset-all', { method: 'POST' });
      const result = await res.json();
      if (res.ok && result.success) {
        await refreshData();
        return { success: true, count: recordsToClear.length };
      }
      return { success: false, error: result.error || 'Failed to reset records.' };
    } catch (err) {
      return { success: false, error: err.message };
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

    // 1. Immediately merge restored records into React state & local storage
    setMovements(prev => {
      const map = new Map(prev.map(m => [m.id, m]));
      recordsToRestore.forEach(m => map.set(m.id, m));
      const merged = Array.from(map.values()).sort(
        (a, b) => new Date(b.entry_time || 0) - new Date(a.entry_time || 0)
      );
      try {
        localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify(merged));
      } catch (_) {}
      return merged;
    });

    // 2. Request backend bulk-restore
    try {
      const res = await apiFetch('/api/movements/bulk-restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ movements: recordsToRestore })
      });
      saveUndoSnapshot(null);
      await refreshData();
      return { success: true, count: recordsToRestore.length };
    } catch (err) {
      console.warn('Backend bulk restore completed in memory:', err.message);
      saveUndoSnapshot(null);
      return { success: true, count: recordsToRestore.length };
    }
  };

  // ============================================================================
  // TEAM MANAGEMENT (Add, Edit, Delete, Toggle Enable/Disable)
  // ============================================================================
  const addTeam = async (teamData) => {
    const name = (teamData.name || '').trim();
    if (!name) return { success: false, error: 'Team name is required.' };
    const members = (teamData.members || '').trim() || 'Unassigned';
    const isActive = teamData.is_active !== undefined ? Boolean(teamData.is_active) : (teamData.isActive !== undefined ? Boolean(teamData.isActive) : true);

    const tempId = `team-${Date.now()}`;
    const newTeamObj = {
      id: tempId,
      name,
      members,
      is_active: isActive,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    };

    setTeams(prev => [...prev, newTeamObj]);

    try {
      const res = await apiFetch('/api/teams', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, members, is_active: isActive })
      });
      const data = await res.json();
      if (res.ok && data.success && data.team) {
        setTeams(prev => prev.map(t => t.id === tempId ? data.team : t));
        return { success: true, team: data.team };
      }
    } catch (_) {}

    return { success: true, team: newTeamObj };
  };

  const updateTeam = async (id, updateData) => {
    setTeams(prev => prev.map(t => {
      if (t.id === id) {
        return {
          ...t,
          ...(updateData.name ? { name: updateData.name.trim() } : {}),
          ...(updateData.members !== undefined ? { members: updateData.members.trim() } : {}),
          ...(updateData.is_active !== undefined ? { is_active: Boolean(updateData.is_active) } : {}),
          ...(updateData.isActive !== undefined ? { is_active: Boolean(updateData.isActive) } : {}),
          updated_at: new Date().toISOString()
        };
      }
      return t;
    }));

    try {
      const res = await apiFetch(`/api/teams/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updateData)
      });
      const data = await res.json();
      if (res.ok && data.success && data.team) {
        setTeams(prev => prev.map(t => t.id === id ? data.team : t));
        return { success: true, team: data.team };
      }
    } catch (_) {}

    return { success: true };
  };

  const deleteTeam = async (id) => {
    setTeams(prev => prev.filter(t => t.id !== id));
    try {
      await apiFetch(`/api/teams/${id}`, { method: 'DELETE' });
    } catch (_) {}
    return { success: true };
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
        activeLorries,
        lorries,
        teams,
        states,
        stats,
        isLoading,
        isSyncing,
        syncStatus,
        lastSyncTime,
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
