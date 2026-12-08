// src/components/admin/AdminOverview.jsx
import React, { useState, useMemo, useEffect, useRef, memo, Suspense, lazy } from 'react';
import { TipperTruckIcon } from '../common/TipperTruckIcon';
import { 
  Calendar, 
  Clock, 
  ArrowUpRight, 
  ArrowDownLeft, 
  RotateCcw, 
  CheckCircle2, 
  AlertTriangle, 
  TrendingUp, 
  BarChart3, 
  Users, 
  ShieldAlert,
  ChevronRight,
  Filter
} from 'lucide-react';
import { formatISTDisplayDate, getISTDateString, normalizeSiteName, reconstructArchivedMovements } from '../../utils/reportCalculator';
import { compareTeamEntries } from '../../utils/teamOrder';
import { useLorryData } from '../../context/LorryDataContext';

const HourlyLorryComparison = lazy(() => import('./HourlyLorryComparison').then(m => ({ default: m.HourlyLorryComparison })));

function formatMovementISTDate(m) {
  if (m?._istDate) return m._istDate;
  const time = m?.entry_time || m?.in_time || m?.created_at;
  return time ? getISTDateString(time) : '';
}

function getFastCompactPlate(m) {
  return m?.compact_plate || (m?.plate_number || m?.vehicle_number || '').toUpperCase().replace(/\s+/g, '');
}

export function isMovementPendingOut(m) {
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

export function isMovementCompletedTrip(m) {
  if (!m) return false;
  const hasIn = Boolean(m.entry_time || m.in_time || m.created_at);
  const exitTime = m.exit_time || m.out_time;
  const hasOut = exitTime !== null && exitTime !== undefined && String(exitTime).trim() !== '';
  if (!hasIn || !hasOut) return false;
  const status = String(m.status || '').trim().toUpperCase();
  if (m.is_active_inside === true || status === 'IN' || status === 'INSIDE') {
    return false;
  }
  return true;
}

export const AdminOverview = memo(({ 
  movements = [], 
  historicalMovements = null,
  weeklySummaries = [],
  locationFilter = 'ALL',
  allowedSites = null,
  teams = [],
  onNavigateToMovements,
  onSelectVehicleHistory,
  onSelectFilter,
  onSelectTripBucket,
  onSelectTeam,
  onDateRangeChange,
  onSelectThroughputDate,
  activeFilter,
  selectedTripFilter,
  teamFilter,
  hideThroughputTrend = false,
  hideTripFrequency = false,
  hideShiftDuty = false,
  hideHourlyComparison = false,
  selectedDate = null,
  isHistoryLoading = false,
  historyProgress = null,
  isInitialSyncPending = false
}) => {
  // Current IST Date strings synced reactively across IST midnight rollover
  const { todayIST, yesterdayIST, fetchDateInsideStats, pendingSyncCount = 0 } = useLorryData();
  const prevTodayRef = useRef(todayIST);

  // Date Range Filter State for Analytics (Presets: TODAY, YESTERDAY, 7_DAYS, 30_DAYS, THIS_MONTH, ALL, PARTICULAR_DATE)
  const [dateRangePreset, setDateRangePreset] = useState(() => {
    if (selectedDate && selectedDate !== 'ALL' && selectedDate !== todayIST && selectedDate !== yesterdayIST) {
      return 'PARTICULAR_DATE';
    }
    if (selectedDate === 'YESTERDAY') return 'YESTERDAY';
    if (selectedDate === 'ALL') return 'ALL';
    return 'TODAY';
  });
  const [particularDate, setParticularDate] = useState(() => {
    if (selectedDate && selectedDate !== 'ALL') return selectedDate;
    return todayIST;
  });
  const [customStartDate, setCustomStartDate] = useState('');
  const [customEndDate, setCustomEndDate] = useState('');
  const calendarInputRef = useRef(null);

  const handleOpenCalendarPicker = (e) => {
    const input = calendarInputRef.current;
    if (!input) return;
    if (typeof input.showPicker === 'function') {
      try {
        input.showPicker();
        e.preventDefault();
        return;
      } catch {
        // Fall back to native label/focus activation below
      }
    }
    input.focus();
  };

  useEffect(() => {
    if (prevTodayRef.current !== todayIST) {
      const oldToday = prevTodayRef.current;
      prevTodayRef.current = todayIST;
      if (!selectedDate) {
        setParticularDate(prev => (prev === oldToday ? todayIST : prev));
      }
    }
  }, [todayIST, selectedDate]);

  // Sync with selectedDate prop if provided from parent (e.g. StaffSimpleScreen)
  useEffect(() => {
    if (selectedDate) {
      if (selectedDate === 'ALL') {
        setDateRangePreset('ALL');
      } else if (selectedDate === todayIST) {
        setDateRangePreset('TODAY');
        setParticularDate(todayIST);
      } else if (selectedDate === yesterdayIST) {
        setDateRangePreset('YESTERDAY');
        setParticularDate(yesterdayIST);
      } else {
        setDateRangePreset('PARTICULAR_DATE');
        setParticularDate(selectedDate);
      }
    }
  }, [selectedDate, todayIST, yesterdayIST]);

  // Reuse pre-merged historicalMovements when provided to avoid duplicate archive reconstruction
  const overviewHistoricalMovements = useMemo(() => {
    if (Array.isArray(historicalMovements)) return historicalMovements;
    if (Array.isArray(weeklySummaries) && weeklySummaries.length > 0) {
      return reconstructArchivedMovements(weeklySummaries, movements, locationFilter, allowedSites);
    }
    return movements;
  }, [historicalMovements, weeklySummaries, movements, locationFilter, allowedSites]);

  // Date-filtered metrics respect archived records when querying historical presets/dates
  const analyticsSourceMovements = useMemo(() => {
    if (dateRangePreset === 'TODAY') return movements;
    return overviewHistoricalMovements;
  }, [dateRangePreset, movements, overviewHistoricalMovements]);

  // Filter movements according to selected date range preset
  const filteredMovements = useMemo(() => {
    if (dateRangePreset === 'ALL') {
      return analyticsSourceMovements;
    }
    if (dateRangePreset === 'TODAY') {
      return movements.filter(m => formatMovementISTDate(m) === todayIST);
    }
    if (dateRangePreset === 'YESTERDAY') {
      return analyticsSourceMovements.filter(m => formatMovementISTDate(m) === yesterdayIST);
    }
    if (dateRangePreset === 'PARTICULAR_DATE' && particularDate) {
      return analyticsSourceMovements.filter(m => formatMovementISTDate(m) === particularDate);
    }
    if (dateRangePreset === '7_DAYS') {
      const sevenDaysAgo = getISTDateString(Date.now() - 7 * 86400000);
      return analyticsSourceMovements.filter(m => {
        const d = formatMovementISTDate(m);
        return d >= sevenDaysAgo && d <= todayIST;
      });
    }
    if (dateRangePreset === '30_DAYS') {
      const thirtyDaysAgo = getISTDateString(Date.now() - 30 * 86400000);
      return analyticsSourceMovements.filter(m => {
        const d = formatMovementISTDate(m);
        return d >= thirtyDaysAgo && d <= todayIST;
      });
    }
    if (dateRangePreset === 'THIS_MONTH') {
      const monthStart = `${todayIST.slice(0, 7)}-01`;
      return analyticsSourceMovements.filter(m => {
        const d = formatMovementISTDate(m);
        return d >= monthStart && d <= todayIST;
      });
    }
    if (dateRangePreset === 'CUSTOM' && customStartDate && customEndDate) {
      return analyticsSourceMovements.filter(m => {
        const d = formatMovementISTDate(m);
        return d >= customStartDate && d <= customEndDate;
      });
    }
    return movements.filter(m => formatMovementISTDate(m) === todayIST);
  }, [movements, analyticsSourceMovements, dateRangePreset, particularDate, customStartDate, customEndDate, todayIST, yesterdayIST]);

  const activeStatsDate =
    dateRangePreset === 'YESTERDAY'
      ? yesterdayIST
      : (dateRangePreset === 'PARTICULAR_DATE' && particularDate && particularDate !== todayIST)
      ? particularDate
      : null;
  const activeStatsKey = activeStatsDate ? `${activeStatsDate}:${locationFilter || 'ALL'}` : null;
  const [serverInsideStat, setServerInsideStat] = useState(null);

  useEffect(() => {
    if (!activeStatsDate || typeof fetchDateInsideStats !== 'function') {
      setServerInsideStat(null);
      return;
    }
    let cancelled = false;
    const targetKey = `${activeStatsDate}:${locationFilter || 'ALL'}`;
    fetchDateInsideStats(activeStatsDate, locationFilter || 'ALL').then((resStats) => {
      if (cancelled) return;
      if (resStats && typeof resStats.inside === 'number') {
        setServerInsideStat({ key: targetKey, count: resStats.inside });
      } else {
        setServerInsideStat(prev => (prev?.key === targetKey ? null : prev));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeStatsDate, locationFilter, movements, fetchDateInsideStats]);

  // Single-pass computation for KPI stats, trip distribution, and team performance
  const { stats, tripDistribution, teamPerformance, overstayVehicles } = useMemo(() => {
    let inEntries = 0;
    let outEntries = 0;
    let todayInsideNow = 0;
    let filteredPendingOut = 0;
    let completedVisits = 0;
    const vehicleTripsMap = new Map();
    const overstay = [];
    const nowMs = Date.now();
    const fourHoursMs = 4 * 3600000;

    // Live Today Inside Now & Yard Overstay Alert scoped strictly to today's operational IST date
    for (let i = 0; i < movements.length; i++) {
      const m = movements[i];
      if (isMovementPendingOut(m) && formatMovementISTDate(m) === todayIST) {
        todayInsideNow++;
        if (m.entry_time) {
          const entryMs = typeof m.entry_time === 'number' ? m.entry_time : Date.parse(m.entry_time);
          if (!isNaN(entryMs) && nowMs - entryMs >= fourHoursMs) {
            overstay.push(m);
          }
        }
      }
    }

    const teamMap = new Map();
    if (!hideShiftDuty) {
      for (let i = 0; i < (teams || []).length; i++) {
        const t = teams[i];
        teamMap.set(t.name, { name: t.name, trips: 0, plates: new Set(), isActive: t.is_active });
      }
    }

    // Date-filtered metrics
    for (let i = 0; i < filteredMovements.length; i++) {
      const m = filteredMovements[i];
      if (m.entry_time) inEntries++;
      if (m.exit_time || m.status === 'OUT') outEntries++;
      if (m.entry_time && (m.exit_time || m.status === 'OUT')) completedVisits++;
      if (isMovementPendingOut(m)) filteredPendingOut++;

      const plate = getFastCompactPlate(m);
      if (plate) {
        vehicleTripsMap.set(plate, (vehicleTripsMap.get(plate) || 0) + 1);
      }

      if (!hideShiftDuty) {
        const teamName = m.team_name || m.team || 'Team 1';
        let tEntry = teamMap.get(teamName);
        if (!tEntry) {
          tEntry = { name: teamName, trips: 0, plates: new Set(), isActive: true };
          teamMap.set(teamName, tEntry);
        }
        tEntry.trips++;
        if (plate) tEntry.plates.add(plate);
      }
    }

    const hasMatchingServerStat =
      Boolean(activeStatsKey) &&
      serverInsideStat?.key === activeStatsKey &&
      typeof serverInsideStat.count === 'number' &&
      !pendingSyncCount;

    const insideNow =
      dateRangePreset === 'TODAY'
        ? todayInsideNow
        : (hasMatchingServerStat ? serverInsideStat.count : filteredPendingOut);
    const pendingOut = insideNow;

    let multiTripVehiclesCount = 0;
    const dist = { 1: 0, 2: 0, 3: 0, '4+': 0 };
    vehicleTripsMap.forEach((c) => {
      if (c >= 2) multiTripVehiclesCount++;
      if (c === 1) dist[1]++;
      else if (c === 2) dist[2]++;
      else if (c === 3) dist[3]++;
      else if (c >= 4) dist['4+']++;
    });

    const dailyVehiclesCount = vehicleTripsMap.size;

    return {
      stats: {
        totalRegisteredVehicles: dailyVehiclesCount,
        dailyVehiclesCount,
        inEntries,
        outEntries,
        insideNow,
        pendingOut,
        todayTrips: filteredMovements.length,
        multiTripVehiclesCount,
        completedVisits
      },
      tripDistribution: dist,
      teamPerformance: Array.from(teamMap.values()).sort(compareTeamEntries),
      overstayVehicles: overstay
    };
  }, [movements, filteredMovements, teams, hideShiftDuty, dateRangePreset, todayIST, activeStatsKey, serverInsideStat, pendingSyncCount]);

  const showHistorySyncBadge =
    isHistoryLoading &&
    dateRangePreset !== 'TODAY';

  return (
    <div className="space-y-6 animate-fadeIn">
      
      {/* ── TOP CONTROLS & FILTER BAR ── */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-black text-slate-900 dark:text-white flex items-center space-x-2 flex-wrap gap-y-1">
            <span>Executive Operations Dashboard</span>
            <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full border whitespace-nowrap shrink-0 ${
              isInitialSyncPending
                ? 'bg-sky-100 dark:bg-sky-950 text-sky-700 dark:text-sky-300 border-sky-300 dark:border-sky-800'
                : 'bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800'
            }`}>
              {isInitialSyncPending ? 'Cached · Verifying Cloud...' : 'Live IST Sync'}
            </span>
            {showHistorySyncBadge && (
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-300 dark:border-amber-800 whitespace-nowrap shrink-0">
                Loading history{historyProgress?.total ? ` (${historyProgress.loaded}/${historyProgress.total})` : '...'}
              </span>
            )}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Real-time yard analytics, gate throughput metrics, and trip distribution.
          </p>
        </div>

        {/* Date Range Presets Toolbar */}
        <div className="flex flex-wrap items-center gap-1.5 self-start lg:self-auto">
          {[
            { id: 'TODAY', label: 'Today' },
            { id: 'YESTERDAY', label: 'Yesterday' },
            { id: '7_DAYS', label: 'Last 7 Days' },
            { id: '30_DAYS', label: 'Last 30 Days' },
            { id: 'THIS_MONTH', label: 'This Month' },
            { id: 'ALL', label: 'All Dates' }
          ].map(preset => (
            <button
              key={preset.id}
              type="button"
              onClick={() => {
                setDateRangePreset(preset.id);
                onDateRangeChange?.(preset.id);
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                dateRangePreset === preset.id
                  ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 shadow-sm'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {preset.label}
            </button>
          ))}

          {/* Calendar Date Selector */}
          <label
            onClick={handleOpenCalendarPicker}
            className={`flex items-center rounded-xl px-2.5 py-1 transition border cursor-pointer select-none ${
              dateRangePreset === 'PARTICULAR_DATE'
                ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white shadow-sm ring-2 ring-emerald-500/20'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-700'
            }`}
            title="Select date via calendar for Executive Operations Dashboard"
          >
            <Calendar className={`w-3.5 h-3.5 mr-1.5 shrink-0 ${
              dateRangePreset === 'PARTICULAR_DATE'
                ? 'text-emerald-400 dark:text-emerald-600'
                : 'text-slate-500 dark:text-slate-400'
            }`} />
            <span className="text-[11px] font-bold mr-1.5 whitespace-nowrap">
              Calendar:
            </span>
            <input
              ref={calendarInputRef}
              type="date"
              value={particularDate || todayIST}
              max={todayIST}
              onChange={(e) => {
                const val = e.target.value;
                if (!val) return;
                setParticularDate(val);
                setDateRangePreset('PARTICULAR_DATE');
                onDateRangeChange?.('PARTICULAR_DATE', val);
              }}
              className={`bg-transparent text-xs font-bold outline-none cursor-pointer ${
                dateRangePreset === 'PARTICULAR_DATE'
                  ? 'text-white dark:text-slate-900 font-black'
                  : 'text-slate-700 dark:text-slate-200'
              }`}
              title="Select date via calendar for Executive Operations Dashboard"
            />
          </label>
        </div>
      </div>

      {/* ── OPERATIONAL ALERT NOTICE IF LONG-STAY DETECTED ── */}
      {overstayVehicles.length > 0 && (
        <div className="bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/60 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-pulse">
          <div className="flex items-center space-x-3">
            <div className="w-9 h-9 rounded-xl bg-rose-500/20 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <h4 className="text-xs font-black uppercase tracking-wider text-rose-800 dark:text-rose-300">
                Yard Alert: {overstayVehicles.length} Vehicle(s) Inside for Over 4 Hours
              </h4>
              <p className="text-[11px] text-rose-700/80 dark:text-rose-400 mt-0.5">
                Plates: {overstayVehicles.map(m => m.plate_number).join(', ')} require checkout or inspection.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onNavigateToMovements}
            className="px-3 py-1.5 bg-rose-600 hover:bg-rose-500 text-white rounded-xl text-xs font-bold transition shrink-0 cursor-pointer"
          >
            Manage in Movements
          </button>
        </div>
      )}

      {/* ── 5 EXECUTIVE DASHBOARD KPI SUMMARY CARDS (Minimalistic & Non-Redundant) ── */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-4">
        
        {/* KPI 1: TOTAL VEHICLES (Daily Unique Count for the selected date/period) */}
        <div 
          onClick={() => {
            onSelectFilter?.('ALL');
            onNavigateToMovements?.();
          }}
          className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs hover:border-emerald-300 dark:hover:border-emerald-700 transition kpi-card-hover ${onSelectFilter ? 'cursor-pointer hover:scale-[1.01]' : ''}`}
        >
          <div className="flex items-center justify-between mb-1">
            <span className="text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Total Vehicles
            </span>
            <TipperTruckIcon className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="text-2xl sm:text-3xl font-black font-mono text-emerald-600 dark:text-emerald-400">
            {stats.dailyVehiclesCount}
          </div>
          <div className="text-[10px] text-slate-400 dark:text-slate-500 mt-1 flex items-center justify-between">
            <span>Daily unique count</span>
            <span className="text-emerald-600 font-bold">
              {dateRangePreset === 'TODAY'
                ? 'Today'
                : dateRangePreset === 'YESTERDAY'
                ? 'Yesterday'
                : dateRangePreset === 'PARTICULAR_DATE'
                ? formatISTDisplayDate(particularDate)
                : dateRangePreset === '7_DAYS'
                ? 'Last 7 Days'
                : dateRangePreset === '30_DAYS'
                ? 'Last 30 Days'
                : dateRangePreset === 'THIS_MONTH'
                ? 'This Month'
                : dateRangePreset === 'ALL'
                ? 'All Dates'
                : 'Selected Date'}
            </span>
          </div>
        </div>

        {/* KPI 2: TOTAL TRIPS (All Gate Inward Movements Recorded) */}
        <div 
          onClick={() => {
            onSelectFilter?.('ALL');
            onNavigateToMovements?.();
          }}
          className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs hover:border-blue-300 dark:hover:border-blue-700 transition kpi-card-hover ${onNavigateToMovements ? 'cursor-pointer hover:scale-[1.01]' : ''}`}
        >
          <div className="flex items-center justify-between mb-1">
            <span className="text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Total Trips
            </span>
            <Clock className="w-4 h-4 text-blue-500" />
          </div>
          <div className="text-2xl sm:text-3xl font-black font-mono text-blue-600 dark:text-blue-400">
            {stats.todayTrips}
          </div>
          <div className="text-[10px] text-slate-400 dark:text-slate-500 mt-1">
            Total gate arrivals (IN)
          </div>
        </div>

        {/* KPI 3: MULTIPLE-TRIP VEHICLES (2+ TRIPS) */}
        <div 
          onClick={() => {
            onSelectFilter?.('MULTI_TRIP');
            onNavigateToMovements?.();
          }}
          className={`bg-white dark:bg-slate-900 border rounded-2xl p-4 shadow-xs transition kpi-card-hover ${
            activeFilter === 'MULTI_TRIP' 
              ? 'border-purple-500 ring-2 ring-purple-500/40 bg-purple-50/20 dark:bg-purple-950/20' 
              : 'border-slate-200 dark:border-slate-800 hover:border-purple-300 dark:hover:border-purple-700'
          } ${onSelectFilter ? 'cursor-pointer hover:scale-[1.01]' : ''}`}
        >
          <div className="flex items-center justify-between mb-1">
            <span className="text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
              2+ Trips Vehicles
            </span>
            <RotateCcw className="w-4 h-4 text-purple-500" />
          </div>
          <div className="text-2xl sm:text-3xl font-black font-mono text-purple-600 dark:text-purple-400">
            {stats.multiTripVehiclesCount}
          </div>
          <div className="text-[10px] text-slate-400 dark:text-slate-500 mt-1">
            Vehicles on 2nd or more trip
          </div>
        </div>

        {/* KPI 4: VEHICLES CURRENTLY INSIDE (AWAITING EXIT / PENDING OUT) */}
        <div 
          onClick={() => {
            onSelectFilter?.('INSIDE');
            onNavigateToMovements?.();
          }}
          className={`bg-white dark:bg-slate-900 border rounded-2xl p-4 shadow-xs transition kpi-card-hover ${
            activeFilter === 'INSIDE' 
              ? 'border-emerald-500 ring-2 ring-emerald-500/40 bg-emerald-50/20 dark:bg-emerald-950/20' 
              : 'border-slate-200 dark:border-slate-800 hover:border-emerald-400 dark:hover:border-emerald-600'
          } ${onSelectFilter ? 'cursor-pointer hover:scale-[1.01]' : ''}`}
        >
          <div className="flex items-center justify-between mb-1">
            <span className="text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Inside Now
            </span>
            <span className="flex items-center space-x-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping" />
              <span className="w-2 h-2 rounded-full bg-emerald-500" />
            </span>
          </div>
          <div className="text-2xl sm:text-3xl font-black font-mono text-emerald-600 dark:text-emerald-400">
            {stats.insideNow}
          </div>
          <div className="text-[10px] text-slate-400 dark:text-slate-500 mt-1 flex items-center justify-between">
            <span>Awaiting exit</span>
            {stats.insideNow > 0 && (
              <span className="text-amber-500 font-bold font-mono">Pending OUT</span>
            )}
          </div>
        </div>

        {/* KPI 5: COMPLETED VISITS (GATE DEPARTURES CLEARED / OUT) */}
        <div 
          onClick={() => {
            onSelectFilter?.('COMPLETED');
            onNavigateToMovements?.();
          }}
          className={`bg-white dark:bg-slate-900 border rounded-2xl p-4 shadow-xs transition kpi-card-hover ${
            activeFilter === 'COMPLETED'
              ? 'border-teal-500 ring-2 ring-teal-500/40 bg-teal-50/20 dark:bg-teal-950/20'
              : 'border-slate-200 dark:border-slate-800 hover:border-teal-300 dark:hover:border-teal-700'
          } ${onNavigateToMovements ? 'cursor-pointer hover:scale-[1.01]' : ''}`}
        >
          <div className="flex items-center justify-between mb-1">
            <span className="text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Completed Visits
            </span>
            <CheckCircle2 className="w-4 h-4 text-teal-500" />
          </div>
          <div className="text-2xl sm:text-3xl font-black font-mono text-teal-600 dark:text-teal-400">
            {stats.completedVisits}
          </div>
          <div className="text-[10px] text-slate-400 dark:text-slate-500 mt-1 flex items-center justify-between">
            <span>Gate departures cleared</span>
            <span className="text-teal-600 font-bold font-mono">OUT</span>
          </div>
        </div>

      </div>

      {/* ── DAILY, WEEKLY, MONTHLY ANALYTICS ── */}
      {(!hideThroughputTrend || !hideTripFrequency || !hideShiftDuty) && (
        <div className={hideThroughputTrend ? "w-full" : "grid grid-cols-1 lg:grid-cols-2 gap-5"}>
          
          {/* Analytics 1: 7-Day Gate Movement Trend */}
          {!hideThroughputTrend && (
            <ThroughputTrend7Days
              movements={movements}
              historicalMovements={overviewHistoricalMovements}
              weeklySummaries={weeklySummaries}
              locationFilter={locationFilter}
              allowedSites={allowedSites}
              selectedDate={
                dateRangePreset === 'PARTICULAR_DATE'
                  ? particularDate
                  : dateRangePreset === 'TODAY'
                  ? todayIST
                  : dateRangePreset === 'YESTERDAY'
                  ? yesterdayIST
                  : null
              }
              onSelectDate={(dateStr) => {
                if (onSelectThroughputDate) {
                  onSelectThroughputDate(dateStr);
                } else {
                  setParticularDate(dateStr);
                  setDateRangePreset('PARTICULAR_DATE');
                  onDateRangeChange?.('PARTICULAR_DATE', dateStr);
                }
              }}
            />
          )}

          {/* Analytics 2: Multi-Trip & Peak Hours Distribution */}
          {(!hideTripFrequency || !hideShiftDuty) && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs flex flex-col justify-between">
              <div>
                {!hideTripFrequency && (
                  <div className="pb-4">
                    <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
                      <div>
                        <h3 className="text-sm font-black uppercase tracking-wider text-slate-900 dark:text-white flex items-center space-x-2">
                          <BarChart3 className="w-4 h-4 text-purple-500" />
                          <span>Trip Frequency Breakdown</span>
                        </h3>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          Categorization of vehicles by total trips completed in period.
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-4">
                      <div 
                        onClick={() => {
                          onSelectTripBucket?.(1);
                          onNavigateToMovements?.();
                        }}
                        className={`p-3 rounded-xl border text-center transition ${
                          selectedTripFilter === 1
                            ? 'border-blue-500 ring-2 ring-blue-500/40 bg-blue-100 dark:bg-blue-900/40'
                            : 'border-blue-200 dark:border-blue-900/50 bg-blue-50 dark:bg-blue-950/40 hover:border-blue-400'
                        } ${onSelectTripBucket ? 'cursor-pointer hover:scale-[1.02]' : ''}`}
                      >
                        <div className="text-[10px] font-bold uppercase text-blue-600 dark:text-blue-400">1st Trip Only</div>
                        <div className="text-2xl font-black font-mono text-blue-700 dark:text-blue-300 mt-1">{tripDistribution[1]}</div>
                        <div className="text-[10px] text-blue-500 mt-0.5">Vehicles</div>
                      </div>

                      <div 
                        onClick={() => {
                          onSelectTripBucket?.(2);
                          onNavigateToMovements?.();
                        }}
                        className={`p-3 rounded-xl border text-center transition ${
                          selectedTripFilter === 2
                            ? 'border-purple-500 ring-2 ring-purple-500/40 bg-purple-100 dark:bg-purple-900/40'
                            : 'border-purple-200 dark:border-purple-900/50 bg-purple-50 dark:bg-purple-950/40 hover:border-purple-400'
                        } ${onSelectTripBucket ? 'cursor-pointer hover:scale-[1.02]' : ''}`}
                      >
                        <div className="text-[10px] font-bold uppercase text-purple-600 dark:text-purple-400">2nd Trip</div>
                        <div className="text-2xl font-black font-mono text-purple-700 dark:text-purple-300 mt-1">{tripDistribution[2]}</div>
                        <div className="text-[10px] text-purple-500 mt-0.5">Vehicles</div>
                      </div>

                      <div 
                        onClick={() => {
                          onSelectTripBucket?.(3);
                          onNavigateToMovements?.();
                        }}
                        className={`p-3 rounded-xl border text-center transition ${
                          selectedTripFilter === 3
                            ? 'border-emerald-500 ring-2 ring-emerald-500/40 bg-emerald-100 dark:bg-emerald-900/40'
                            : 'border-emerald-200 dark:border-emerald-900/50 bg-emerald-50 dark:bg-emerald-950/40 hover:border-emerald-400'
                        } ${onSelectTripBucket ? 'cursor-pointer hover:scale-[1.02]' : ''}`}
                      >
                        <div className="text-[10px] font-bold uppercase text-emerald-600 dark:text-emerald-400">3rd Trip</div>
                        <div className="text-2xl font-black font-mono text-emerald-700 dark:text-emerald-300 mt-1">{tripDistribution[3]}</div>
                        <div className="text-[10px] text-emerald-500 mt-0.5">Vehicles</div>
                      </div>

                      <div 
                        onClick={() => {
                          onSelectTripBucket?.('4_PLUS');
                          onNavigateToMovements?.();
                        }}
                        className={`p-3 rounded-xl border text-center transition ${
                          selectedTripFilter === '4_PLUS'
                            ? 'border-amber-500 ring-2 ring-amber-500/40 bg-amber-100 dark:bg-amber-900/40'
                            : 'border-amber-200 dark:border-amber-900/50 bg-amber-50 dark:bg-amber-950/40 hover:border-amber-400'
                        } ${onSelectTripBucket ? 'cursor-pointer hover:scale-[1.02]' : ''}`}
                      >
                        <div className="text-[10px] font-bold uppercase text-amber-600 dark:text-amber-400">4+ Trips</div>
                        <div className="text-2xl font-black font-mono text-amber-700 dark:text-amber-300 mt-1">{tripDistribution['4+']}</div>
                        <div className="text-[10px] text-amber-500 mt-0.5">Vehicles</div>
                      </div>
                    </div>
                  </div>
                )}

                {/* Shift Duty Team Breakdown */}
                {!hideShiftDuty && (
                  <div className={!hideTripFrequency ? "pt-4 border-t border-slate-100 dark:border-slate-800" : ""}>
                    <h4 className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-3 flex items-center space-x-1.5">
                      <Users className="w-3.5 h-3.5 text-amber-500" />
                      <span>Shift Duty Performance ({filteredMovements.length} trips)</span>
                    </h4>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {teamPerformance.map(t => (
                        <div 
                          key={t.name}
                          onClick={() => {
                            onSelectTeam?.(t.name);
                            onNavigateToMovements?.();
                          }}
                          className={`p-2.5 rounded-xl border transition ${
                            teamFilter === t.name 
                              ? 'border-amber-500 ring-2 ring-amber-500/40 bg-amber-50/20 dark:bg-amber-950/20' 
                              : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 hover:border-slate-300 dark:hover:border-slate-700'
                          } ${onSelectTeam ? 'cursor-pointer hover:scale-[1.02]' : ''}`}
                        >
                          <div className="text-[11px] font-bold text-slate-900 dark:text-white truncate">{t.name}</div>
                          <div className="text-base font-black font-mono text-amber-600 dark:text-amber-400 mt-0.5">{t.trips} <span className="text-[10px] font-normal text-slate-500">trips</span></div>
                          <div className="text-[10px] text-slate-400 mt-0.5">{t.plates.size} unique vehicles</div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
                <span className="text-slate-500">Ready to inspect or export all movement rows?</span>
                <button
                  type="button"
                  onClick={onNavigateToMovements}
                  className="font-bold text-amber-600 dark:text-amber-400 hover:underline flex items-center space-x-1 cursor-pointer"
                >
                  <span>Go to Gate Movements</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

        </div>
      )}

      {/* ── HOURLY LORRY COUNT COMPARISON (2-DATE GROUPED BAR CHART) ── */}
      {!hideHourlyComparison && (
        <Suspense fallback={null}>
          <HourlyLorryComparison movements={overviewHistoricalMovements} />
        </Suspense>
      )}

    </div>
  );
});

const THROUGHPUT_BAR_COLORS = [
  'bg-blue-500',    // Day 1 (Blue)
  'bg-violet-500',  // Day 2 (Violet)
  'bg-amber-500',   // Day 3 (Amber)
  'bg-emerald-500', // Day 4 (Emerald)
  'bg-cyan-500',    // Day 5 (Cyan)
  'bg-rose-500',    // Day 6 (Rose)
  'bg-indigo-500'   // Day 7 (Indigo)
];

const IST_WEEKDAY_FMT = new Intl.DateTimeFormat('en-US', {
  weekday: 'short',
  timeZone: 'Asia/Kolkata'
});
const IST_SHORT_DAY_FMT = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  timeZone: 'Asia/Kolkata'
});

export function getCurrentMonToSatDatesIST(todayStr) {
  const baseStr = /^\d{4}-\d{2}-\d{2}$/.test(todayStr || '') ? todayStr : getISTDateString(Date.now());
  const [y, m, d] = baseStr.split('-').map(Number);
  const utcMid = Date.UTC(y, m - 1, d, 12, 0, 0);
  const dow = new Date(utcMid).getUTCDay(); // Sun=0, Mon=1..Sat=6
  const diffToMon = dow === 0 ? -6 : 1 - dow;
  const monMs = utcMid + diffToMon * 86400000;
  const dates = [];
  for (let i = 0; i < 6; i++) {
    const dt = new Date(monMs + i * 86400000);
    dates.push(
      `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`
    );
  }
  return dates;
}

export function computeWeeklyThroughputTrend({
  movements = [],
  historicalMovements = null,
  weeklySummaries = [],
  locationFilter = 'ALL',
  allowedSites = null,
  todayIST = ''
} = {}) {
  const activeToday = /^\d{4}-\d{2}-\d{2}$/.test(todayIST || '') ? todayIST : getISTDateString(Date.now());
  const normFilter = locationFilter && locationFilter !== 'ALL' ? normalizeSiteName(locationFilter) : null;
  const allowedSet = Array.isArray(allowedSites) && allowedSites.length > 0
    ? new Set(allowedSites.map(normalizeSiteName))
    : null;
  const matchesSite = (loc) => {
    const n = normalizeSiteName(loc);
    if (allowedSet && !allowedSet.has(n)) return false;
    if (normFilter && n !== normFilter) return false;
    return true;
  };

  let sourceMovements;
  if (Array.isArray(historicalMovements)) {
    sourceMovements = (normFilter || allowedSet)
      ? historicalMovements.filter(m => m && matchesSite(m.location))
      : historicalMovements;
  } else if (Array.isArray(weeklySummaries) && weeklySummaries.length > 0) {
    sourceMovements = reconstructArchivedMovements(weeklySummaries, movements, locationFilter, allowedSites);
  } else {
    sourceMovements = (normFilter || allowedSet)
      ? (movements || []).filter(m => m && matchesSite(m.location))
      : (movements || []);
  }

  const days = [];
  const bucketMap = new Map();
  const monToSatDates = getCurrentMonToSatDatesIST(activeToday);
  for (let i = 0; i < monToSatDates.length; i++) {
    const dateStr = monToSatDates[i];
    const istNoon = new Date(`${dateStr}T12:00:00+05:30`);
    const label = `${IST_WEEKDAY_FMT.format(istNoon)}, ${IST_SHORT_DAY_FMT.format(istNoon)}`;
    const barColorClass = THROUGHPUT_BAR_COLORS[i % THROUGHPUT_BAR_COLORS.length];
    const entry = { dateStr, label, trips: 0, completed: 0, plates: new Set(), legacyUniqueLorries: 0, barColorClass };
    bucketMap.set(dateStr, entry);
    days.push(entry);
  }

  // Single O(N) pass across deduplicated Mon-Sat movements in current operational week (Sunday excluded)
  const seenIds = new Set();
  const seenCompKeys = new Set();
  for (let j = 0; j < (sourceMovements || []).length; j++) {
    const m = sourceMovements[j];
    if (!m) continue;
    const dStr = formatMovementISTDate(m);
    const bucket = dStr ? bucketMap.get(dStr) : null;
    if (!bucket) continue;

    const p = getFastCompactPlate(m);
    const rawIn = m.entry_time || m.in_time || m.created_at;
    const ms = rawIn ? (typeof rawIn === 'number' ? rawIn : Date.parse(rawIn)) : NaN;
    const ck = p && !isNaN(ms) ? `${p}:${ms}` : null;

    if ((m.id && seenIds.has(m.id)) || (ck && seenCompKeys.has(ck))) {
      continue;
    }
    if (m.id) seenIds.add(m.id);
    if (ck) seenCompKeys.add(ck);

    bucket.trips += 1;
    if (isMovementCompletedTrip(m)) {
      bucket.completed += 1;
    }
    if (p) bucket.plates.add(p);
  }

  // Legacy fallback: only for All Sites when a pre-upgrade weekly summary holds counts for missing rows
  const isUnfilteredAll =
    (!locationFilter || locationFilter === 'ALL') &&
    (!Array.isArray(allowedSites) || allowedSites.length > 1);
  if (isUnfilteredAll && Array.isArray(weeklySummaries)) {
    for (let w = 0; w < weeklySummaries.length; w++) {
      const dbList = weeklySummaries[w]?.daily_breakdown;
      if (!Array.isArray(dbList)) continue;
      for (let k = 0; k < dbList.length; k++) {
        const dSum = dbList[k];
        const bucket = dSum?.date ? bucketMap.get(dSum.date) : null;
        if (bucket && bucket.trips === 0 && dSum.totalTrips > 0) {
          bucket.trips = dSum.totalTrips;
          bucket.completed = Math.min(dSum.totalTrips, Math.max(0, Number(dSum.totalOut || 0)));
          bucket.legacyUniqueLorries = dSum.uniqueVehicles || 0;
        }
      }
    }
  }

  const maxTrips = Math.max(...days.map(d => d.trips), 1);

  return days.map(({ dateStr, label, trips, completed, plates, legacyUniqueLorries, barColorClass }) => {
    const safeCompleted = Math.min(trips, Math.max(0, completed));
    const pending = Math.max(0, trips - safeCompleted);
    const totalBarPct = trips > 0 ? Math.min(100, Number(((trips / maxTrips) * 100).toFixed(2))) : 0;
    const completedPctOfFilled = trips > 0 ? Number(((safeCompleted / trips) * 100).toFixed(2)) : 0;
    const pendingPctOfFilled = trips > 0 ? Number(Math.max(0, 100 - completedPctOfFilled).toFixed(2)) : 0;
    return {
      dateStr,
      label,
      trips,
      completed: safeCompleted,
      pending,
      uniqueLorries: plates.size > 0 ? plates.size : legacyUniqueLorries,
      totalBarPct,
      completedPctOfFilled,
      pendingPctOfFilled,
      barColorClass
    };
  });
}

export const ThroughputTrend7Days = memo(({ movements = [], historicalMovements = null, weeklySummaries = [], locationFilter = 'ALL', allowedSites = null, onSelectDate, selectedDate = null, className = '' }) => {
  const { todayIST } = useLorryData();

  const trend7Days = useMemo(() => computeWeeklyThroughputTrend({
    movements,
    historicalMovements,
    weeklySummaries,
    locationFilter,
    allowedSites,
    todayIST
  }), [movements, historicalMovements, weeklySummaries, locationFilter, allowedSites, todayIST]);

  const weeklyTotals = useMemo(() => {
    let trips = 0;
    let completed = 0;
    let pending = 0;
    for (let i = 0; i < trend7Days.length; i++) {
      trips += trend7Days[i].trips;
      completed += trend7Days[i].completed;
      pending += trend7Days[i].pending;
    }
    return { trips, completed, pending };
  }, [trend7Days]);

  return (
    <div className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs ${className}`}>
      <div className="flex items-start justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
        <div>
          <h3 className="text-sm font-black uppercase tracking-wider text-slate-900 dark:text-white flex items-center space-x-2">
            <TrendingUp className="w-4 h-4 text-amber-500" />
            <span>7-Day Throughput Trend</span>
          </h3>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            Monday to Saturday operational trips vs unique lorries (Sunday excluded · IST).
          </p>
        </div>
        <div className="text-right shrink-0">
          <span className="text-xs font-mono font-bold text-slate-700 dark:text-slate-200 block">
            Total: {weeklyTotals.trips} trips
          </span>
          <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
            <span className="text-emerald-600 dark:text-emerald-400 font-semibold">{weeklyTotals.completed}</span> done ·{' '}
            <span className="text-indigo-600 dark:text-indigo-400 font-semibold">{weeklyTotals.pending}</span> pending
          </span>
        </div>
      </div>

      {/* Compact Color Legend */}
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600 dark:text-slate-400">
        <span className="inline-flex items-center space-x-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block shrink-0" />
          <span className="font-medium">Completed Trips</span>
        </span>
        <span className="inline-flex items-center space-x-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-gradient-to-r from-blue-500 to-purple-500 inline-block shrink-0" />
          <span className="font-medium">Pending Trips</span>
        </span>
        <span className="inline-flex items-center space-x-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-slate-200 dark:bg-slate-700 inline-block shrink-0" />
          <span className="font-medium">Unused Capacity</span>
        </span>
      </div>

      <div className="mt-3.5 space-y-3">
        {trend7Days.map((d) => {
          const isSelected = selectedDate === d.dateStr;
          return (
            <button
              key={d.dateStr}
              type="button"
              onClick={() => onSelectDate?.(d.dateStr)}
              className={`w-full text-left space-y-1.5 rounded-xl px-2.5 py-1.5 -mx-2.5 transition group ${
                onSelectDate ? 'cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/60 active:scale-[0.99]' : ''
              } ${
                isSelected ? 'bg-amber-50/70 dark:bg-amber-950/20 ring-1 ring-amber-400/50' : ''
              }`}
              title={`${d.label}: ${d.trips} Total Trips (${d.completed} Completed | ${d.pending} Pending) · ${d.uniqueLorries} Unique Lorries`}
            >
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-xs font-medium">
                <span className={`font-semibold transition-colors ${
                  isSelected
                    ? 'text-amber-700 dark:text-amber-300 font-bold'
                    : 'text-slate-700 dark:text-slate-300 group-hover:text-amber-600 dark:group-hover:text-amber-400'
                }`}>
                  {d.label}
                </span>
                <span className="font-mono font-bold text-slate-900 dark:text-white">
                  {d.trips} Total Trips
                </span>
              </div>

              <div className="w-full bg-slate-100 dark:bg-slate-800 h-2.5 rounded-full overflow-hidden flex">
                {d.totalBarPct > 0 && (
                  <div
                    className="h-full rounded-full overflow-hidden flex transition-all duration-500 ease-out"
                    style={{ width: `${d.totalBarPct}%` }}
                  >
                    {d.completedPctOfFilled > 0 && (
                      <div
                        className="bg-emerald-500 h-full transition-all duration-500 ease-out"
                        style={{ width: `${d.completedPctOfFilled}%` }}
                      />
                    )}
                    {d.pendingPctOfFilled > 0 && (
                      <div
                        className="bg-gradient-to-r from-blue-500 to-purple-500 h-full transition-all duration-500 ease-out"
                        style={{ width: `${d.pendingPctOfFilled}%` }}
                      />
                    )}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[11px]">
                <span className="font-mono">
                  <span className="text-emerald-600 dark:text-emerald-400 font-semibold">{d.completed} Completed</span>
                  <span className="text-slate-300 dark:text-slate-600 mx-1.5">|</span>
                  <span className="text-indigo-600 dark:text-indigo-400 font-semibold">{d.pending} Pending</span>
                </span>
                <span className="text-slate-500 dark:text-slate-400 font-mono">
                  {d.uniqueLorries} {d.uniqueLorries === 1 ? 'Unique Lorry' : 'Unique Lorries'}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
});

export const TripFrequencyBreakdown = memo(({ 
  movements = [], 
  onSelectTripBucket, 
  selectedTripFilter,
  className = ''
}) => {
  const tripDistribution = useMemo(() => {
    const counts = { 1: 0, 2: 0, 3: 0, '4+': 0 };
    const plateCounts = {};
    movements.forEach(m => {
      const p = getFastCompactPlate(m);
      if (p) plateCounts[p] = (plateCounts[p] || 0) + 1;
    });

    Object.values(plateCounts).forEach(c => {
      if (c === 1) counts[1]++;
      else if (c === 2) counts[2]++;
      else if (c === 3) counts[3]++;
      else if (c >= 4) counts['4+']++;
    });

    return counts;
  }, [movements]);

  return (
    <div className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs ${className}`}>
      <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
        <div>
          <h3 className="text-sm font-black uppercase tracking-wider text-slate-900 dark:text-white flex items-center space-x-2">
            <BarChart3 className="w-4 h-4 text-purple-500" />
            <span>Trip Frequency Breakdown</span>
          </h3>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            Categorization of vehicles by total trips completed.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4 gap-2.5 mt-4">
        <div 
          onClick={() => onSelectTripBucket?.(selectedTripFilter === 1 ? 'ALL' : 1)}
          className={`p-3 rounded-xl border text-center transition ${
            selectedTripFilter === 1
              ? 'border-blue-500 ring-2 ring-blue-500/40 bg-blue-100 dark:bg-blue-900/40'
              : 'border-blue-200 dark:border-blue-900/50 bg-blue-50 dark:bg-blue-950/40 hover:border-blue-400'
          } ${onSelectTripBucket ? 'cursor-pointer hover:scale-[1.02]' : ''}`}
        >
          <div className="text-[10px] font-bold uppercase text-blue-600 dark:text-blue-400">1st Trip Only</div>
          <div className="text-2xl font-black font-mono text-blue-700 dark:text-blue-300 mt-1">{tripDistribution[1]}</div>
          <div className="text-[10px] text-blue-500 mt-0.5">Vehicles</div>
        </div>

        <div 
          onClick={() => onSelectTripBucket?.(selectedTripFilter === 2 ? 'ALL' : 2)}
          className={`p-3 rounded-xl border text-center transition ${
            selectedTripFilter === 2
              ? 'border-purple-500 ring-2 ring-purple-500/40 bg-purple-100 dark:bg-purple-900/40'
              : 'border-purple-200 dark:border-purple-900/50 bg-purple-50 dark:bg-purple-950/40 hover:border-purple-400'
          } ${onSelectTripBucket ? 'cursor-pointer hover:scale-[1.02]' : ''}`}
        >
          <div className="text-[10px] font-bold uppercase text-purple-600 dark:text-purple-400">2nd Trip</div>
          <div className="text-2xl font-black font-mono text-purple-700 dark:text-purple-300 mt-1">{tripDistribution[2]}</div>
          <div className="text-[10px] text-purple-500 mt-0.5">Vehicles</div>
        </div>

        <div 
          onClick={() => onSelectTripBucket?.(selectedTripFilter === 3 ? 'ALL' : 3)}
          className={`p-3 rounded-xl border text-center transition ${
            selectedTripFilter === 3
              ? 'border-emerald-500 ring-2 ring-emerald-500/40 bg-emerald-100 dark:bg-emerald-900/40'
              : 'border-emerald-200 dark:border-emerald-900/50 bg-emerald-50 dark:bg-emerald-950/40 hover:border-emerald-400'
          } ${onSelectTripBucket ? 'cursor-pointer hover:scale-[1.02]' : ''}`}
        >
          <div className="text-[10px] font-bold uppercase text-emerald-600 dark:text-emerald-400">3rd Trip</div>
          <div className="text-2xl font-black font-mono text-emerald-700 dark:text-emerald-300 mt-1">{tripDistribution[3]}</div>
          <div className="text-[10px] text-emerald-500 mt-0.5">Vehicles</div>
        </div>

        <div 
          onClick={() => onSelectTripBucket?.(selectedTripFilter === '4_PLUS' ? 'ALL' : '4_PLUS')}
          className={`p-3 rounded-xl border text-center transition ${
            selectedTripFilter === '4_PLUS'
              ? 'border-amber-500 ring-2 ring-amber-500/40 bg-amber-100 dark:bg-amber-900/40'
              : 'border-amber-200 dark:border-amber-900/50 bg-amber-50 dark:bg-amber-950/40 hover:border-amber-400'
          } ${onSelectTripBucket ? 'cursor-pointer hover:scale-[1.02]' : ''}`}
        >
          <div className="text-[10px] font-bold uppercase text-amber-600 dark:text-amber-400">4+ Trips</div>
          <div className="text-2xl font-black font-mono text-amber-700 dark:text-amber-300 mt-1">{tripDistribution['4+']}</div>
          <div className="text-[10px] text-amber-500 mt-0.5">Vehicles</div>
        </div>
      </div>
    </div>
  );
});

// ── EXPORTED STANDALONE SHIFT DUTY PERFORMANCE COMPONENT ──
export const ShiftDutyPerformance = memo(({
  movements = [],
  teams = [],
  onSelectTeam,
  teamFilter = 'ALL',
  className = ''
}) => {
  const teamPerformance = useMemo(() => {
    const defaultTeams = teams && teams.length > 0 
      ? teams 
      : [{ name: 'Team 1' }, { name: 'Team 2' }, { name: 'Team 3' }, { name: 'Team 4' }];
    const map = {};
    defaultTeams.forEach(t => {
      map[t.name] = { name: t.name, trips: 0, plates: new Set(), isActive: t.is_active ?? true };
    });

    movements.forEach(m => {
      const teamName = m.team_name || m.team || 'Team 1';
      if (!map[teamName]) {
        map[teamName] = { name: teamName, trips: 0, plates: new Set(), isActive: true };
      }
      map[teamName].trips++;
      const p = getFastCompactPlate(m);
      if (p) map[teamName].plates.add(p);
    });

    return Object.values(map).sort(compareTeamEntries);
  }, [movements, teams]);

  return (
    <div className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs ${className}`}>
      <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
        <div>
          <h3 className="text-sm font-black uppercase tracking-wider text-slate-900 dark:text-white flex items-center space-x-2">
            <Users className="w-4 h-4 text-amber-500" />
            <span>Shift Duty Performance</span>
          </h3>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            Gate throughput & unique lorries handled per duty team ({movements.length} trips)
          </p>
        </div>
        {teamFilter !== 'ALL' && (
          <button
            type="button"
            onClick={() => onSelectTeam?.('ALL')}
            className="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300 hover:bg-amber-200 transition cursor-pointer"
          >
            Reset
          </button>
        )}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4 gap-2.5 mt-4">
        {teamPerformance.map(t => {
          const isSelected = teamFilter === t.name;
          return (
            <div 
              key={t.name}
              onClick={() => {
                onSelectTeam?.(isSelected ? 'ALL' : t.name);
              }}
              className={`p-2.5 rounded-xl border transition ${
                isSelected 
                  ? 'border-amber-500 ring-2 ring-amber-500/40 bg-amber-100 dark:bg-amber-950/40' 
                  : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 hover:border-slate-300 dark:hover:border-slate-700'
              } ${onSelectTeam ? 'cursor-pointer hover:scale-[1.02]' : ''}`}
            >
              <div className="text-[11px] font-bold text-slate-900 dark:text-white truncate">{t.name}</div>
              <div className="text-base font-black font-mono text-amber-600 dark:text-amber-400 mt-0.5">
                {t.trips} <span className="text-[10px] font-normal text-slate-500">trips</span>
              </div>
              <div className="text-[10px] text-slate-400 mt-0.5">{t.plates.size} unique vehicles</div>
            </div>
          );
        })}
      </div>
    </div>
  );
});
