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
  MapPin,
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

  const movementsTriggerCount = movements.length;
  useEffect(() => {
    if (!activeStatsDate || typeof fetchDateInsideStats !== 'function') {
      setServerInsideStat(null);
      return;
    }
    let cancelled = false;
    const targetKey = `${activeStatsDate}:${locationFilter || 'ALL'}`;
    const timer = setTimeout(() => {
      fetchDateInsideStats(activeStatsDate, locationFilter || 'ALL').then((resStats) => {
        if (cancelled) return;
        if (resStats && typeof resStats.inside === 'number') {
          setServerInsideStat({ key: targetKey, count: resStats.inside });
        } else {
          setServerInsideStat(prev => (prev?.key === targetKey ? null : prev));
        }
      });
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [activeStatsDate, locationFilter, movementsTriggerCount, fetchDateInsideStats]);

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
    let siteACount = 0;
    let siteBCount = 0;
    let siteCCount = 0;
    let reconciledCompleted = 0;
    let reconciledPending = 0;
    for (let i = 0; i < filteredMovements.length; i++) {
      const m = filteredMovements[i];
      if (m.entry_time) inEntries++;
      if (m.exit_time || m.status === 'OUT') outEntries++;
      if (m.entry_time && (m.exit_time || m.status === 'OUT')) completedVisits++;
      if (isMovementPendingOut(m)) {
        filteredPendingOut++;
        reconciledPending++;
      } else {
        reconciledCompleted++;
      }

      const locNorm = normalizeSiteName(m.location);
      if (locNorm === 'Site B') siteBCount++;
      else if (locNorm === 'Site C') siteCCount++;
      else siteACount++;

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
    const totalFiltered = filteredMovements.length;
    const completionPct = totalFiltered > 0 ? Number(((reconciledCompleted / totalFiltered) * 100).toFixed(1)) : 0;

    return {
      stats: {
        totalRegisteredVehicles: dailyVehiclesCount,
        dailyVehiclesCount,
        inEntries,
        outEntries,
        insideNow,
        pendingOut,
        todayTrips: totalFiltered,
        multiTripVehiclesCount,
        completedVisits,
        reconciledCompleted,
        reconciledPending,
        completionPct,
        siteACount,
        siteBCount,
        siteCCount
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
      <div className="bg-white dark:bg-[#131C31] border border-slate-200 dark:border-[#24324D] rounded-2xl p-4 sm:p-5 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-black text-[#344054] dark:text-slate-100 flex items-center space-x-2 flex-wrap gap-y-1">
            <span>Executive Operations Dashboard</span>
            <span className={`text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full border whitespace-nowrap shrink-0 ${
              isInitialSyncPending
                ? 'bg-[#28A6C5]/15 text-[#1B849E] dark:text-[#5ED3F0] border-[#28A6C5]/35'
                : 'bg-[#35A66F]/15 text-[#227D52] dark:text-[#5CE09E] border-[#35A66F]/35'
            }`}>
              {isInitialSyncPending ? 'Cached · Verifying Cloud...' : 'Live IST Sync'}
            </span>
            {showHistorySyncBadge && (
              <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-[#D7A52E]/15 text-[#9E720E] dark:text-[#F4CE6A] border border-[#D7A52E]/35 whitespace-nowrap shrink-0">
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
            { id: 'TODAY', label: 'Today', color: '#6555D9' },
            { id: 'YESTERDAY', label: 'Yesterday', color: '#3478E5' },
            { id: '7_DAYS', label: 'Last 7 Days', color: '#12A89A' },
            { id: '30_DAYS', label: 'Last 30 Days', color: '#35A66F' },
            { id: 'THIS_MONTH', label: 'This Month', color: '#B44BC2' },
            { id: 'ALL', label: 'All Dates', color: '#344054' }
          ].map(preset => (
            <button
              key={preset.id}
              type="button"
              onClick={() => {
                setDateRangePreset(preset.id);
                onDateRangeChange?.(preset.id);
              }}
              style={dateRangePreset === preset.id ? { backgroundColor: preset.color, color: '#FFFFFF' } : undefined}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                dateRangePreset === preset.id
                  ? 'shadow-sm'
                  : 'bg-[#F5F6FA] dark:bg-[#1B2640] text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-[#24324D] hover:bg-slate-200/70 dark:hover:bg-[#24324D]'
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
                ? 'bg-[#6555D9] text-white border-[#6555D9] shadow-sm ring-2 ring-[#6555D9]/25'
                : 'bg-[#F5F6FA] dark:bg-[#1B2640] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-[#24324D] hover:bg-slate-200/70 dark:hover:bg-[#24324D]'
            }`}
            title="Select date via calendar for Executive Operations Dashboard"
          >
            <Calendar className={`w-3.5 h-3.5 mr-1.5 shrink-0 ${
              dateRangePreset === 'PARTICULAR_DATE'
                ? 'text-white'
                : 'text-[#28A6C5]'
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
                  ? 'text-white font-black'
                  : 'text-slate-700 dark:text-slate-200'
              }`}
              title="Select date via calendar for Executive Operations Dashboard"
            />
          </label>
        </div>
      </div>

      {/* ── OPERATIONAL ALERT NOTICE IF LONG-STAY DETECTED ── */}
      {overstayVehicles.length > 0 && (
        <div className="bg-[#E34B3F]/10 border border-[#E34B3F]/40 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center space-x-3">
            <div className="w-9 h-9 rounded-xl bg-[#E34B3F] text-white flex items-center justify-center shrink-0 shadow-xs">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <h4 className="text-xs font-black uppercase tracking-wider text-[#C83428] dark:text-[#FF7B70]">
                Yard Alert: {overstayVehicles.length} Vehicle(s) Inside for Over 4 Hours
              </h4>
              <p className="text-[11px] text-slate-700 dark:text-slate-300 mt-0.5">
                Plates: <span className="font-mono font-bold">{overstayVehicles.map(m => m.plate_number).join(', ')}</span> require checkout or inspection.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onNavigateToMovements}
            className="px-3.5 py-2 bg-[#E34B3F] hover:opacity-90 text-white rounded-xl text-xs font-bold transition shrink-0 cursor-pointer shadow-xs"
          >
            Manage in Movements
          </button>
        </div>
      )}

      {/* ── 6 PRISM SPECTRUM EXECUTIVE KPI CARDS ── */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 sm:gap-4">

        {/* KPI 1: TOTAL VEHICLES — Royal Violet (#6555D9) */}
        <div
          onClick={() => {
            onSelectFilter?.('ALL');
            onNavigateToMovements?.();
          }}
          style={{ borderTop: '3px solid #6555D9' }}
          className={`bg-gradient-to-b from-[#6555D9]/10 to-white dark:from-[#6555D9]/15 dark:to-[#131C31] border border-slate-200 dark:border-[#24324D] rounded-2xl p-4 shadow-xs transition kpi-card-hover ${onSelectFilter ? 'cursor-pointer hover:scale-[1.01]' : ''}`}
        >
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] font-black uppercase tracking-wider text-[#5142C4] dark:text-[#A599FF]">
              Total Vehicles
            </span>
            <span className="w-7 h-7 rounded-lg bg-[#6555D9] text-white flex items-center justify-center shadow-xs">
              <TipperTruckIcon className="w-4 h-4" />
            </span>
          </div>
          <div className="text-2xl sm:text-3xl font-black font-mono text-[#344054] dark:text-slate-100">
            {stats.dailyVehiclesCount}
          </div>
          <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 flex items-center justify-between">
            <span>Unique count</span>
            <span className="font-bold text-[#6555D9] dark:text-[#A599FF]">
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
                : 'Selected'}
            </span>
          </div>
        </div>

        {/* KPI 2: INSIDE NOW — Teal (#12A89A) */}
        <div
          onClick={() => {
            onSelectFilter?.('INSIDE');
            onNavigateToMovements?.();
          }}
          style={{ borderTop: '3px solid #12A89A' }}
          className={`bg-gradient-to-b from-[#12A89A]/10 to-white dark:from-[#12A89A]/15 dark:to-[#131C31] border rounded-2xl p-4 shadow-xs transition kpi-card-hover ${
            activeFilter === 'INSIDE'
              ? 'border-[#12A89A] ring-2 ring-[#12A89A]/40'
              : 'border-slate-200 dark:border-[#24324D]'
          } ${onSelectFilter ? 'cursor-pointer hover:scale-[1.01]' : ''}`}
        >
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] font-black uppercase tracking-wider text-[#0C857A] dark:text-[#4AD8CA]">
              Inside Now
            </span>
            <span className="w-7 h-7 rounded-lg bg-[#12A89A] text-white flex items-center justify-center shadow-xs">
              <span className="w-2.5 h-2.5 rounded-full bg-white animate-pulse" />
            </span>
          </div>
          <div className="text-2xl sm:text-3xl font-black font-mono text-[#344054] dark:text-slate-100">
            {stats.insideNow}
          </div>
          <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 flex items-center justify-between">
            <span>Awaiting exit</span>
            {stats.insideNow > 0 && (
              <span className="text-[#D7A52E] dark:text-[#F4CE6A] font-bold font-mono">Active IN</span>
            )}
          </div>
        </div>

        {/* KPI 3: COMPLETED TRIPS — Emerald (#35A66F) */}
        <div
          onClick={() => {
            onSelectFilter?.('COMPLETED');
            onNavigateToMovements?.();
          }}
          style={{ borderTop: '3px solid #35A66F' }}
          className={`bg-gradient-to-b from-[#35A66F]/10 to-white dark:from-[#35A66F]/15 dark:to-[#131C31] border rounded-2xl p-4 shadow-xs transition kpi-card-hover ${
            activeFilter === 'COMPLETED'
              ? 'border-[#35A66F] ring-2 ring-[#35A66F]/40'
              : 'border-slate-200 dark:border-[#24324D]'
          } ${onNavigateToMovements ? 'cursor-pointer hover:scale-[1.01]' : ''}`}
        >
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] font-black uppercase tracking-wider text-[#227D52] dark:text-[#5CE09E]">
              Completed Trips
            </span>
            <span className="w-7 h-7 rounded-lg bg-[#35A66F] text-white flex items-center justify-center shadow-xs">
              <CheckCircle2 className="w-4 h-4" />
            </span>
          </div>
          <div className="text-2xl sm:text-3xl font-black font-mono text-[#344054] dark:text-slate-100">
            {stats.completedVisits}
          </div>
          <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 flex items-center justify-between">
            <span>Cleared OUT</span>
            <span className="text-[#35A66F] dark:text-[#5CE09E] font-bold font-mono">{stats.completionPct}%</span>
          </div>
        </div>

        {/* KPI 4: PENDING OUT — Golden Yellow (#D7A52E) */}
        <div
          onClick={() => {
            onSelectFilter?.('INSIDE');
            onNavigateToMovements?.();
          }}
          style={{ borderTop: '3px solid #D7A52E' }}
          className={`bg-gradient-to-b from-[#D7A52E]/12 to-white dark:from-[#D7A52E]/15 dark:to-[#131C31] border border-slate-200 dark:border-[#24324D] rounded-2xl p-4 shadow-xs transition kpi-card-hover ${onSelectFilter ? 'cursor-pointer hover:scale-[1.01]' : ''}`}
        >
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] font-black uppercase tracking-wider text-[#9E720E] dark:text-[#F4CE6A]">
              Pending OUT
            </span>
            <span className="w-7 h-7 rounded-lg bg-[#D7A52E] text-white flex items-center justify-center shadow-xs">
              <Clock className="w-4 h-4" />
            </span>
          </div>
          <div className="text-2xl sm:text-3xl font-black font-mono text-[#344054] dark:text-slate-100">
            {stats.pendingOut}
          </div>
          <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 flex items-center justify-between">
            <span>Open movements</span>
            <span className="text-[#9E720E] dark:text-[#F4CE6A] font-bold font-mono">Queue</span>
          </div>
        </div>

        {/* KPI 5: TOTAL TRIPS — Royal Blue (#3478E5) */}
        <div
          onClick={() => {
            onSelectFilter?.('ALL');
            onNavigateToMovements?.();
          }}
          style={{ borderTop: '3px solid #3478E5' }}
          className={`bg-gradient-to-b from-[#3478E5]/10 to-white dark:from-[#3478E5]/15 dark:to-[#131C31] border border-slate-200 dark:border-[#24324D] rounded-2xl p-4 shadow-xs transition kpi-card-hover ${onNavigateToMovements ? 'cursor-pointer hover:scale-[1.01]' : ''}`}
        >
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] font-black uppercase tracking-wider text-[#235FC2] dark:text-[#7AB0FF]">
              Total Trips
            </span>
            <span className="w-7 h-7 rounded-lg bg-[#3478E5] text-white flex items-center justify-center shadow-xs">
              <TrendingUp className="w-4 h-4" />
            </span>
          </div>
          <div className="text-2xl sm:text-3xl font-black font-mono text-[#344054] dark:text-slate-100">
            {stats.todayTrips}
          </div>
          <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 flex items-center justify-between">
            <span>Gate arrivals (IN)</span>
            <span className="text-[#3478E5] dark:text-[#7AB0FF] font-bold font-mono">{stats.multiTripVehiclesCount} 2+</span>
          </div>
        </div>

        {/* KPI 6: SITE-WISE ACTIVITY — Rose Pink (#E65372) */}
        <div
          onClick={() => {
            onSelectFilter?.('MULTI_TRIP');
            onNavigateToMovements?.();
          }}
          style={{ borderTop: '3px solid #E65372' }}
          className={`bg-gradient-to-b from-[#E65372]/10 to-white dark:from-[#E65372]/15 dark:to-[#131C31] border rounded-2xl p-4 shadow-xs transition kpi-card-hover ${
            activeFilter === 'MULTI_TRIP'
              ? 'border-[#E65372] ring-2 ring-[#E65372]/40'
              : 'border-slate-200 dark:border-[#24324D]'
          } ${onSelectFilter ? 'cursor-pointer hover:scale-[1.01]' : ''}`}
        >
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] font-black uppercase tracking-wider text-[#C83656] dark:text-[#FF859E]">
              Site Activity
            </span>
            <span className="w-7 h-7 rounded-lg bg-[#E65372] text-white flex items-center justify-center shadow-xs">
              <MapPin className="w-4 h-4" />
            </span>
          </div>
          <div className="text-xl sm:text-2xl font-black font-mono text-[#344054] dark:text-slate-100">
            {stats.siteACount} <span className="text-xs font-normal text-slate-400">/</span> {stats.siteBCount} <span className="text-xs font-normal text-slate-400">/</span> {stats.siteCCount}
          </div>
          <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 flex items-center justify-between">
            <span>Site A · Site B · Site C</span>
            <span className="text-[#E65372] dark:text-[#FF859E] font-bold font-mono">{stats.multiTripVehiclesCount} Multi</span>
          </div>
        </div>

      </div>

      {/* ── RECONCILED TOTAL TRIP PROGRESS BAR (Completed + Pending = Total) ── */}
      <div className="bg-white dark:bg-[#131C31] border border-slate-200 dark:border-[#24324D] rounded-2xl p-4 sm:p-5 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs sm:text-sm font-black uppercase tracking-wider text-[#344054] dark:text-slate-100">
              Total Trip Progress
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              Completed + Pending reconciles strictly with Total Trips ({stats.reconciledCompleted} + {stats.reconciledPending} = {stats.todayTrips})
            </p>
          </div>
          <span className="px-3 py-1 rounded-full text-xs font-mono font-black bg-[#35A66F] text-white shadow-xs">
            {stats.completionPct}% Completed
          </span>
        </div>

        <div className="w-full h-4 rounded-full overflow-hidden flex p-0.5 bg-slate-200/80 dark:bg-[#24324D]">
          {stats.todayTrips > 0 ? (
            <>
              {stats.reconciledCompleted > 0 && (
                <div
                  className="h-full prism-progress-completed transition-all duration-500 rounded-l-full"
                  style={{ width: `${(stats.reconciledCompleted / stats.todayTrips) * 100}%` }}
                  title={`Completed Trips: ${stats.reconciledCompleted}`}
                />
              )}
              {stats.reconciledPending > 0 && (
                <div
                  className={`h-full bg-[#D7A52E] transition-all duration-500 ${stats.reconciledCompleted === 0 ? 'rounded-l-full' : ''} rounded-r-full`}
                  style={{ width: `${(stats.reconciledPending / stats.todayTrips) * 100}%` }}
                  title={`Pending OUT: ${stats.reconciledPending}`}
                />
              )}
            </>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
          <div className="flex flex-wrap items-center gap-4">
            <span className="inline-flex items-center space-x-1.5 font-bold text-[#227D52] dark:text-[#5CE09E]">
              <span className="w-2.5 h-2.5 rounded-full bg-[#35A66F]" />
              <span>Completed: {stats.reconciledCompleted}</span>
            </span>
            <span className="inline-flex items-center space-x-1.5 font-bold text-[#9E720E] dark:text-[#F4CE6A]">
              <span className="w-2.5 h-2.5 rounded-full bg-[#D7A52E]" />
              <span>Pending: {stats.reconciledPending}</span>
            </span>
          </div>
          <span className="font-bold text-[#235FC2] dark:text-[#7AB0FF]">
            Total Trips: {stats.todayTrips}
          </span>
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
            <div className="bg-white dark:bg-[#131C31] border border-slate-200 dark:border-[#24324D] rounded-2xl p-5 shadow-xs flex flex-col justify-between">
              <div>
                {!hideTripFrequency && (
                  <div className="pb-4">
                    <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-[#24324D]">
                      <div>
                        <h3 className="text-sm font-black uppercase tracking-wider text-[#344054] dark:text-slate-100 flex items-center space-x-2">
                          <BarChart3 className="w-4 h-4 text-[#B44BC2]" />
                          <span>Trip Frequency Breakdown</span>
                        </h3>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          Categorization of vehicles by total trips completed in period.
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-4">
                      {[
                        { bucket: 1, label: '1st Trip', count: tripDistribution[1], color: '#F07835' },
                        { bucket: 2, label: '2nd Trip', count: tripDistribution[2], color: '#3478E5' },
                        { bucket: 3, label: '3rd Trip', count: tripDistribution[3], color: '#B44BC2' },
                        { bucket: '4_PLUS', label: '4+ Trips', count: tripDistribution['4+'], color: '#E65372' }
                      ].map(t => {
                        const isSelected = selectedTripFilter === t.bucket;
                        const pct = stats.dailyVehiclesCount > 0 ? Math.round((t.count / stats.dailyVehiclesCount) * 100) : 0;
                        return (
                          <div
                            key={String(t.bucket)}
                            onClick={() => {
                              onSelectTripBucket?.(t.bucket);
                              onNavigateToMovements?.();
                            }}
                            style={{
                              backgroundColor: `${t.color}14`,
                              borderColor: isSelected ? t.color : `${t.color}44`
                            }}
                            className={`p-3 rounded-xl border text-center transition ${
                              isSelected ? 'ring-2 shadow-sm' : ''
                            } ${onSelectTripBucket ? 'cursor-pointer hover:scale-[1.02]' : ''}`}
                          >
                            <div className="text-[10px] font-black uppercase" style={{ color: t.color }}>{t.label}</div>
                            <div className="text-2xl font-black font-mono text-[#344054] dark:text-slate-100 mt-1">{t.count}</div>
                            <div className="w-full h-1.5 rounded-full bg-white/70 dark:bg-[#24324D] mt-2 overflow-hidden">
                              <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: t.color }} />
                            </div>
                            <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 font-mono">{pct}% share</div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Shift Duty Team Breakdown */}
                {!hideShiftDuty && (
                  <div className={!hideTripFrequency ? "pt-4 border-t border-slate-100 dark:border-[#24324D]" : ""}>
                    <h4 className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-3 flex items-center space-x-1.5">
                      <Users className="w-3.5 h-3.5 text-[#6555D9]" />
                      <span>Shift Duty Performance ({filteredMovements.length} trips)</span>
                    </h4>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {teamPerformance.map((t, idx) => {
                        const teamColors = ['#6555D9', '#3478E5', '#12A89A', '#F07835'];
                        const tCol = teamColors[idx % teamColors.length];
                        const isSel = teamFilter === t.name;
                        return (
                          <div
                            key={t.name}
                            onClick={() => {
                              onSelectTeam?.(t.name);
                              onNavigateToMovements?.();
                            }}
                            style={isSel ? { borderColor: tCol, backgroundColor: `${tCol}18` } : undefined}
                            className={`p-2.5 rounded-xl border transition ${
                              isSel
                                ? 'ring-2 shadow-xs'
                                : 'border-slate-200 dark:border-[#24324D] bg-[#F5F6FA] dark:bg-[#1B2640] hover:border-slate-300 dark:hover:border-slate-600'
                            } ${onSelectTeam ? 'cursor-pointer hover:scale-[1.02]' : ''}`}
                          >
                            <div className="text-[11px] font-bold text-[#344054] dark:text-slate-100 truncate">{t.name}</div>
                            <div className="text-base font-black font-mono mt-0.5" style={{ color: tCol }}>
                              {t.trips} <span className="text-[10px] font-normal text-slate-500 dark:text-slate-400">trips</span>
                            </div>
                            <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">{t.plates.size} unique vehicles</div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              <div className="mt-4 pt-3 border-t border-slate-100 dark:border-[#24324D] flex items-center justify-between text-xs">
                <span className="text-slate-500 dark:text-slate-400">Ready to inspect or export all movement rows?</span>
                <button
                  type="button"
                  onClick={onNavigateToMovements}
                  className="font-bold text-[#6555D9] dark:text-[#A599FF] hover:underline flex items-center space-x-1 cursor-pointer"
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
  '#6555D9', // Monday — Royal Violet
  '#3478E5', // Tuesday — Royal Blue
  '#12A89A', // Wednesday — Teal
  '#35A66F', // Thursday — Emerald
  '#D7A52E', // Friday — Golden Yellow
  '#E65372', // Saturday — Rose Pink
  '#A0A6B0'  // Sunday — Grey (excluded)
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
    <div className={`bg-white dark:bg-[#131C31] border border-slate-200 dark:border-[#24324D] rounded-2xl p-5 shadow-xs ${className}`}>
      <div className="flex items-start justify-between gap-2 pb-3 border-b border-slate-100 dark:border-[#24324D]">
        <div>
          <h3 className="text-sm font-black uppercase tracking-wider text-[#344054] dark:text-slate-100 flex items-center space-x-2">
            <TrendingUp className="w-4 h-4 text-[#6555D9]" />
            <span>7-Day Throughput Trend</span>
          </h3>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            Monday to Saturday operational trips vs unique lorries (Sunday excluded · IST).
          </p>
        </div>
        <div className="text-right shrink-0">
          <span className="text-xs font-mono font-bold text-[#6555D9] dark:text-[#A599FF] block">
            Total: {weeklyTotals.trips} trips
          </span>
          <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
            <span className="text-[#35A66F] dark:text-[#5CE09E] font-semibold">{weeklyTotals.completed}</span> done ·{' '}
            <span className="text-[#D7A52E] dark:text-[#F4CE6A] font-semibold">{weeklyTotals.pending}</span> pending
          </span>
        </div>
      </div>

      {/* Compact Color Legend */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-400">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="inline-flex items-center space-x-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[#35A66F] inline-block shrink-0" />
            <span className="font-medium">Completed</span>
          </span>
          <span className="inline-flex items-center space-x-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[#D7A52E] inline-block shrink-0" />
            <span className="font-medium">Pending OUT</span>
          </span>
          <span className="inline-flex items-center space-x-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[#A0A6B0] inline-block shrink-0" />
            <span className="font-medium">Sun Excluded</span>
          </span>
        </div>
      </div>

      <div className="mt-3.5 space-y-2.5">
        {trend7Days.map((d) => {
          const isSelected = selectedDate === d.dateStr;
          const dayColor = d.barColorClass;
          return (
            <button
              key={d.dateStr}
              type="button"
              onClick={() => onSelectDate?.(d.dateStr)}
              style={isSelected ? { backgroundColor: `${dayColor}16`, borderColor: `${dayColor}66` } : undefined}
              className={`w-full text-left space-y-1.5 rounded-xl px-3 py-2 border border-transparent transition group ${
                onSelectDate ? 'cursor-pointer hover:bg-[#F5F6FA] dark:hover:bg-[#1B2640] active:scale-[0.99]' : ''
              } ${isSelected ? 'shadow-xs' : ''}`}
              title={`${d.label}: ${d.trips} Total Trips (${d.completed} Completed | ${d.pending} Pending) · ${d.uniqueLorries} Unique Lorries`}
            >
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-xs font-medium">
                <span className="inline-flex items-center space-x-2 font-bold text-[#344054] dark:text-slate-100">
                  <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: dayColor }} />
                  <span>{d.label}</span>
                </span>
                <span className="font-mono font-bold text-[#344054] dark:text-slate-100" style={{ color: d.trips > 0 ? dayColor : undefined }}>
                  {d.trips} Total Trips
                </span>
              </div>

              <div className="w-full bg-slate-200/70 dark:bg-[#24324D] h-2.5 rounded-full overflow-hidden flex">
                {d.totalBarPct > 0 && (
                  <div
                    className="h-full rounded-full overflow-hidden flex transition-all duration-500 ease-out"
                    style={{ width: `${d.totalBarPct}%`, backgroundColor: dayColor }}
                  />
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[11px]">
                <span className="font-mono">
                  <span className="text-[#227D52] dark:text-[#5CE09E] font-semibold">{d.completed} Completed</span>
                  <span className="text-slate-300 dark:text-slate-600 mx-1.5">|</span>
                  <span className="text-[#9E720E] dark:text-[#F4CE6A] font-semibold">{d.pending} Pending</span>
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

  const totalVehiclesDist = tripDistribution[1] + tripDistribution[2] + tripDistribution[3] + tripDistribution['4+'];

  return (
    <div className={`bg-white dark:bg-[#131C31] border border-slate-200 dark:border-[#24324D] rounded-2xl p-5 shadow-xs ${className}`}>
      <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-[#24324D]">
        <div>
          <h3 className="text-sm font-black uppercase tracking-wider text-[#344054] dark:text-slate-100 flex items-center space-x-2">
            <BarChart3 className="w-4 h-4 text-[#B44BC2]" />
            <span>Trip Frequency Breakdown</span>
          </h3>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            Categorization of vehicles by total trips completed.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4 gap-3 mt-4">
        {[
          { bucket: 1, label: '1st Trip', count: tripDistribution[1], color: '#F07835', grad: 'linear-gradient(135deg, rgba(240,120,53,0.22) 0%, rgba(240,120,53,0.06) 100%)' },
          { bucket: 2, label: '2nd Trip', count: tripDistribution[2], color: '#3478E5', grad: 'linear-gradient(135deg, rgba(52,120,229,0.22) 0%, rgba(52,120,229,0.06) 100%)' },
          { bucket: 3, label: '3rd Trip', count: tripDistribution[3], color: '#B44BC2', grad: 'linear-gradient(135deg, rgba(180,75,194,0.22) 0%, rgba(180,75,194,0.06) 100%)' },
          { bucket: '4_PLUS', label: '4+ Trips', count: tripDistribution['4+'], color: '#E65372', grad: 'linear-gradient(135deg, rgba(230,83,114,0.22) 0%, rgba(230,83,114,0.06) 100%)' }
        ].map(t => {
          const isSelected = selectedTripFilter === t.bucket;
          const pct = totalVehiclesDist > 0 ? Math.round((t.count / totalVehiclesDist) * 100) : 0;
          return (
            <div
              key={String(t.bucket)}
              onClick={() => onSelectTripBucket?.(isSelected ? 'ALL' : t.bucket)}
              style={{
                background: t.grad,
                borderColor: isSelected ? t.color : `${t.color}66`,
                boxShadow: isSelected ? `0 8px 20px -6px ${t.color}55` : undefined
              }}
              className={`relative overflow-hidden p-3.5 rounded-2xl border text-center transition-all ${
                isSelected ? 'ring-2 scale-[1.02]' : ''
              } ${onSelectTripBucket ? 'cursor-pointer hover:scale-[1.03] hover:shadow-md' : ''}`}
            >
              <div className="absolute inset-x-0 top-0 h-1" style={{ backgroundColor: t.color }} />
              <div
                className="inline-block px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider text-white shadow-2xs"
                style={{ backgroundColor: t.color }}
              >
                {t.label}
              </div>
              <div className="text-2xl font-black font-mono text-slate-900 dark:text-white mt-1.5">{t.count}</div>
              <div className="w-full h-2 rounded-full bg-slate-200/80 dark:bg-[#0B1120]/70 mt-2 overflow-hidden">
                <div className="h-full rounded-full transition-all duration-500" style={{ width: `${Math.max(pct, t.count > 0 ? 6 : 0)}%`, backgroundColor: t.color }} />
              </div>
              <div className="text-[10px] font-bold font-mono mt-1" style={{ color: t.color }}>{pct}% share</div>
            </div>
          );
        })}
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
    <div className={`bg-white dark:bg-[#131C31] border border-slate-200 dark:border-[#24324D] rounded-2xl p-5 shadow-xs ${className}`}>
      <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-[#24324D]">
        <div>
          <h3 className="text-sm font-black uppercase tracking-wider text-[#344054] dark:text-slate-100 flex items-center space-x-2">
            <Users className="w-4 h-4 text-[#6555D9]" />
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
            className="text-[10px] font-bold px-2.5 py-1 rounded-lg bg-[#6555D9]/15 text-[#6555D9] dark:text-[#A599FF] hover:opacity-80 transition cursor-pointer"
          >
            Reset
          </button>
        )}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4 gap-2.5 mt-4">
        {teamPerformance.map((t, idx) => {
          const teamColors = ['#6555D9', '#3478E5', '#12A89A', '#F07835'];
          const tCol = teamColors[idx % teamColors.length];
          const isSelected = teamFilter === t.name;
          return (
            <div 
              key={t.name}
              onClick={() => {
                onSelectTeam?.(isSelected ? 'ALL' : t.name);
              }}
              style={isSelected ? { borderColor: tCol, backgroundColor: `${tCol}18` } : undefined}
              className={`p-2.5 rounded-xl border transition ${
                isSelected 
                  ? 'ring-2 shadow-xs' 
                  : 'border-slate-200 dark:border-[#24324D] bg-[#F5F6FA] dark:bg-[#1B2640] hover:border-slate-300 dark:hover:border-slate-600'
              } ${onSelectTeam ? 'cursor-pointer hover:scale-[1.02]' : ''}`}
            >
              <div className="text-[11px] font-bold text-[#344054] dark:text-slate-100 truncate">{t.name}</div>
              <div className="text-base font-black font-mono mt-0.5" style={{ color: tCol }}>
                {t.trips} <span className="text-[10px] font-normal text-slate-500 dark:text-slate-400">trips</span>
              </div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">{t.plates.size} unique vehicles</div>
            </div>
          );
        })}
      </div>
    </div>
  );
});
