// src/components/admin/AdminOverview.jsx
import React, { useState, useMemo, useEffect, useRef } from 'react';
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
import { format, subDays, startOfMonth, isWithinInterval, parseISO } from 'date-fns';
import { formatISTDisplayDate } from '../../utils/reportCalculator';

export const AdminOverview = ({ 
  movements = [], 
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
  selectedDate = null
}) => {
  // Current IST Date string YYYY-MM-DD
  const todayIST = useMemo(() => {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date());
  }, []);

  const yesterdayIST = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(d);
  }, []);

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

  // 1. OVERALL UNIQUE VEHICLES COUNT ACROSS ALL DATES (Must NEVER change with date filter)
  const totalRegisteredVehiclesAllTime = useMemo(() => {
    const uniquePlates = new Set();
    movements.forEach(m => {
      const plate = (m.plate_number || '').toUpperCase().replace(/\s+/g, '');
      if (plate) uniquePlates.add(plate);
    });
    return uniquePlates.size;
  }, [movements]);

  // Helper to get movement IST date string
  const getMovementISTDate = (m) => {
    const time = m.entry_time || m.created_at;
    if (!time) return '';
    try {
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      }).format(new Date(time));
    } catch {
      return '';
    }
  };

  // Filter movements according to selected date range preset
  const filteredMovements = useMemo(() => {
    if (dateRangePreset === 'ALL') {
      return movements;
    }
    if (dateRangePreset === 'TODAY') {
      return movements.filter(m => getMovementISTDate(m) === todayIST);
    }
    if (dateRangePreset === 'YESTERDAY') {
      return movements.filter(m => getMovementISTDate(m) === yesterdayIST);
    }
    if (dateRangePreset === 'PARTICULAR_DATE' && particularDate) {
      return movements.filter(m => getMovementISTDate(m) === particularDate);
    }
    if (dateRangePreset === '7_DAYS') {
      const sevenDaysAgo = format(subDays(new Date(), 7), 'yyyy-MM-dd');
      return movements.filter(m => {
        const d = getMovementISTDate(m);
        return d >= sevenDaysAgo && d <= todayIST;
      });
    }
    if (dateRangePreset === '30_DAYS') {
      const thirtyDaysAgo = format(subDays(new Date(), 30), 'yyyy-MM-dd');
      return movements.filter(m => {
        const d = getMovementISTDate(m);
        return d >= thirtyDaysAgo && d <= todayIST;
      });
    }
    if (dateRangePreset === 'THIS_MONTH') {
      const monthStart = format(startOfMonth(new Date()), 'yyyy-MM-dd');
      return movements.filter(m => {
        const d = getMovementISTDate(m);
        return d >= monthStart && d <= todayIST;
      });
    }
    if (dateRangePreset === 'CUSTOM' && customStartDate && customEndDate) {
      return movements.filter(m => {
        const d = getMovementISTDate(m);
        return d >= customStartDate && d <= customEndDate;
      });
    }
    return movements.filter(m => getMovementISTDate(m) === todayIST);
  }, [movements, dateRangePreset, particularDate, customStartDate, customEndDate, todayIST, yesterdayIST]);

  // Compute Required KPI Statistics
  const stats = useMemo(() => {
    let inEntries = 0;
    let outEntries = 0;
    let insideNow = 0;
    let pendingOut = 0;
    let completedVisits = 0;
    const vehicleTripsMap = {};

    // Inside now is live state across all active lorries
    movements.forEach(m => {
      if (m.is_active_inside && m.status === 'IN') {
        insideNow++;
        pendingOut++;
      }
    });

    // Date-filtered metrics
    filteredMovements.forEach(m => {
      if (m.entry_time) inEntries++;
      if (m.exit_time || m.status === 'OUT') outEntries++;
      if (m.entry_time && (m.exit_time || m.status === 'OUT')) completedVisits++;

      const plate = (m.plate_number || '').toUpperCase().replace(/\s+/g, '');
      if (plate) {
        vehicleTripsMap[plate] = (vehicleTripsMap[plate] || 0) + 1;
      }
    });

    // Multi-trip vehicles (vehicles with 2 or more trips in selected period)
    const multiTripVehiclesCount = Object.values(vehicleTripsMap).filter(c => c >= 2).length;
    const totalTrips = filteredMovements.length;
    const dailyVehiclesCount = Object.keys(vehicleTripsMap).length;

    return {
      totalRegisteredVehicles: dailyVehiclesCount,
      dailyVehiclesCount,
      inEntries,
      outEntries,
      insideNow,
      pendingOut,
      todayTrips: totalTrips,
      multiTripVehiclesCount,
      completedVisits
    };
  }, [movements, filteredMovements, totalRegisteredVehiclesAllTime]);

  // Daily, Weekly, and Monthly Analytics: 7-Day Trend
  const trend7Days = useMemo(() => {
    const days = [];
    for (let i = 6; i >= 0; i--) {
      const targetDate = subDays(new Date(), i);
      const dateStr = format(targetDate, 'yyyy-MM-dd');
      const label = format(targetDate, 'EEE, d MMM');
      const dayMovements = movements.filter(m => getMovementISTDate(m) === dateStr);
      const trips = dayMovements.length;
      const uniqueLorries = new Set(dayMovements.map(m => (m.plate_number || '').toUpperCase().replace(/\s+/g, ''))).size;
      days.push({ dateStr, label, trips, uniqueLorries });
    }
    return days;
  }, [movements]);

  const maxTripsInTrend = Math.max(...trend7Days.map(d => d.trips), 1);

  // Peak Influx Hours (00:00 to 23:00)
  const hourlyInflux = useMemo(() => {
    const hours = Array(24).fill(0);
    filteredMovements.forEach(m => {
      if (m.entry_time) {
        try {
          const hour = new Date(m.entry_time).getHours();
          if (hour >= 0 && hour < 24) hours[hour]++;
        } catch (_) {}
      }
    });
    return hours;
  }, [filteredMovements]);

  const maxHourlyCount = Math.max(...hourlyInflux, 1);

  // Multi-Trip Distribution (1st Trip vs 2nd vs 3rd vs 4+)
  const tripDistribution = useMemo(() => {
    const counts = { 1: 0, 2: 0, 3: 0, '4+': 0 };
    const plateCounts = {};
    filteredMovements.forEach(m => {
      const p = (m.plate_number || '').toUpperCase().replace(/\s+/g, '');
      if (p) plateCounts[p] = (plateCounts[p] || 0) + 1;
    });

    Object.values(plateCounts).forEach(c => {
      if (c === 1) counts[1]++;
      else if (c === 2) counts[2]++;
      else if (c === 3) counts[3]++;
      else if (c >= 4) counts['4+']++;
    });

    return counts;
  }, [filteredMovements]);

  // Team Performance Breakdown
  const teamPerformance = useMemo(() => {
    const map = {};
    (teams || []).forEach(t => {
      map[t.name] = { name: t.name, trips: 0, plates: new Set(), isActive: t.is_active };
    });

    filteredMovements.forEach(m => {
      const teamName = m.team_name || m.team || 'Team 1';
      if (!map[teamName]) {
        map[teamName] = { name: teamName, trips: 0, plates: new Set(), isActive: true };
      }
      map[teamName].trips++;
      const p = (m.plate_number || '').toUpperCase().replace(/\s+/g, '');
      if (p) map[teamName].plates.add(p);
    });

    return Object.values(map);
  }, [filteredMovements, teams]);

  // Operational Alert: Long Stay Lorries (>4h)
  const overstayVehicles = useMemo(() => {
    const now = Date.now();
    return movements.filter(m => {
      if (!m.is_active_inside || m.status !== 'IN' || !m.entry_time) return false;
      const hours = (now - new Date(m.entry_time).getTime()) / (1000 * 60 * 60);
      return hours >= 4;
    });
  }, [movements]);

  return (
    <div className="space-y-6 animate-fadeIn">
      
      {/* ── TOP CONTROLS & FILTER BAR ── */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-black text-slate-900 dark:text-white flex items-center space-x-2">
            <span>Executive Operations Dashboard</span>
            <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800 whitespace-nowrap shrink-0">
              Live IST Sync
            </span>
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

    </div>
  );
};

const THROUGHPUT_PIE_COLORS = [
  '#3b82f6', // Blue
  '#8b5cf6', // Violet
  '#f59e0b', // Amber
  '#10b981', // Emerald
  '#06b6d4', // Cyan
  '#ec4899', // Pink
  '#6366f1'  // Indigo
];

export const ThroughputTrend7Days = ({ movements = [], onSelectDate, selectedDate = null, className = '' }) => {
  const [hoveredDate, setHoveredDate] = useState(null);

  const getMovementISTDate = (m) => {
    const time = m.entry_time || m.created_at;
    if (!time) return '';
    try {
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      }).format(new Date(time));
    } catch {
      return '';
    }
  };

  const trend7Days = useMemo(() => {
    const days = [];
    for (let i = 6; i >= 0; i--) {
      const targetDate = subDays(new Date(), i);
      const dateStr = format(targetDate, 'yyyy-MM-dd');
      const label = format(targetDate, 'EEE, d MMM');
      const shortLabel = format(targetDate, 'd MMM');
      const dayMovements = movements.filter(m => getMovementISTDate(m) === dateStr);
      const trips = dayMovements.length;
      const uniqueLorries = new Set(dayMovements.map(m => (m.plate_number || '').toUpperCase().replace(/\s+/g, ''))).size;
      days.push({
        dateStr,
        label,
        shortLabel,
        trips,
        uniqueLorries,
        color: THROUGHPUT_PIE_COLORS[(6 - i) % THROUGHPUT_PIE_COLORS.length]
      });
    }
    return days;
  }, [movements]);

  const totalTrips = useMemo(() => trend7Days.reduce((acc, d) => acc + d.trips, 0), [trend7Days]);

  const pieSlices = useMemo(() => {
    if (totalTrips <= 0) return [];
    const cx = 110;
    const cy = 110;
    const r = 90;
    const labelR = 54;
    const activeDays = trend7Days.filter(d => d.trips > 0);
    let currentAngle = -Math.PI / 2;

    return activeDays.map((d) => {
      const fraction = d.trips / totalTrips;
      const pct = Math.round(fraction * 100);
      const sweep = fraction * Math.PI * 2;
      const startAngle = currentAngle;
      const endAngle = currentAngle + sweep;
      const midAngle = startAngle + sweep / 2;
      currentAngle = endAngle;

      const isFullCircle = activeDays.length === 1;
      const x1 = cx + r * Math.cos(startAngle);
      const y1 = cy + r * Math.sin(startAngle);
      const x2 = cx + r * Math.cos(endAngle);
      const y2 = cy + r * Math.sin(endAngle);
      const largeArcFlag = sweep > Math.PI ? 1 : 0;
      const pathD = `M ${cx} ${cy} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${largeArcFlag} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z`;

      const labelX = isFullCircle ? cx : cx + labelR * Math.cos(midAngle);
      const labelY = isFullCircle ? cy : cy + labelR * Math.sin(midAngle);

      return {
        ...d,
        fraction,
        pct,
        midAngle,
        isFullCircle,
        pathD,
        labelX,
        labelY
      };
    });
  }, [trend7Days, totalTrips]);

  const activeInfoDay = useMemo(() => {
    const target = hoveredDate || selectedDate;
    if (!target) return null;
    const day = trend7Days.find(d => d.dateStr === target);
    if (!day) return null;
    const pct = totalTrips > 0 ? Math.round((day.trips / totalTrips) * 100) : 0;
    return { ...day, pct };
  }, [hoveredDate, selectedDate, trend7Days, totalTrips]);

  return (
    <div className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs ${className}`}>
      <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
        <div>
          <h3 className="text-sm font-black uppercase tracking-wider text-slate-900 dark:text-white flex items-center space-x-2">
            <TrendingUp className="w-4 h-4 text-amber-500" />
            <span>7-Day Throughput Trend</span>
          </h3>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            Daily trip counts vs unique lorries over the last week.
          </p>
        </div>
        <span className="text-xs font-mono font-bold text-slate-500 shrink-0 ml-2">
          Total: {totalTrips} trips
        </span>
      </div>

      {/* Interactive SVG Pie Chart */}
      <div className="mt-4 flex flex-col items-center">
        <div className="relative w-48 h-48 sm:w-52 sm:h-52 flex items-center justify-center">
          <svg
            viewBox="0 0 220 220"
            className="w-full h-full overflow-visible drop-shadow-xs"
            role="img"
            aria-label="7-Day Throughput Trend Pie Chart"
          >
            {totalTrips === 0 ? (
              <g>
                <circle
                  cx={110}
                  cy={110}
                  r={88}
                  className="fill-slate-100 dark:fill-slate-800/80 stroke-slate-200 dark:stroke-slate-700"
                  strokeWidth={2}
                />
                <text
                  x={110}
                  y={104}
                  textAnchor="middle"
                  className="fill-slate-500 dark:fill-slate-400 text-xs font-bold"
                >
                  0 trips
                </text>
                <text
                  x={110}
                  y={122}
                  textAnchor="middle"
                  className="fill-slate-400 dark:fill-slate-500 text-[10px]"
                >
                  Last 7 days
                </text>
              </g>
            ) : (
              pieSlices.map((slice) => {
                const isHovered = hoveredDate === slice.dateStr;
                const isSelected = selectedDate === slice.dateStr;
                const isEmphasized = isHovered || isSelected;
                const isDimmed = hoveredDate && hoveredDate !== slice.dateStr;
                const offset = !slice.isFullCircle && isEmphasized ? 5 : 0;
                const tx = (offset * Math.cos(slice.midAngle)).toFixed(2);
                const ty = (offset * Math.sin(slice.midAngle)).toFixed(2);

                return (
                  <g
                    key={slice.dateStr}
                    transform={`translate(${tx}, ${ty})`}
                    className={`transition-all duration-200 ${onSelectDate ? 'cursor-pointer' : ''}`}
                    style={{ opacity: isDimmed ? 0.55 : 1 }}
                    role={onSelectDate ? 'button' : undefined}
                    tabIndex={onSelectDate ? 0 : undefined}
                    aria-label={`${slice.label}: ${slice.trips} trips (${slice.uniqueLorries} lorries, ${slice.pct}%)`}
                    onMouseEnter={() => setHoveredDate(slice.dateStr)}
                    onMouseLeave={() => setHoveredDate(null)}
                    onClick={() => onSelectDate?.(slice.dateStr)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectDate?.(slice.dateStr);
                      }
                    }}
                  >
                    <title>{`${slice.label}: ${slice.trips} trips (${slice.uniqueLorries} lorries, ${slice.pct}%) — Click to view records`}</title>
                    {slice.isFullCircle ? (
                      <circle
                        cx={110}
                        cy={110}
                        r={90}
                        fill={slice.color}
                        className="stroke-white dark:stroke-slate-900"
                        strokeWidth={isEmphasized ? 3 : 2}
                      />
                    ) : (
                      <path
                        d={slice.pathD}
                        fill={slice.color}
                        className="stroke-white dark:stroke-slate-900"
                        strokeWidth={isEmphasized ? 3 : 2}
                        strokeLinejoin="round"
                      />
                    )}

                    {slice.fraction >= 0.08 && (
                      <text
                        x={slice.labelX}
                        y={slice.labelY}
                        textAnchor="middle"
                        dominantBaseline="central"
                        className="pointer-events-none select-none fill-white"
                        style={{ textShadow: '0 1px 2px rgba(0,0,0,0.45)' }}
                      >
                        <tspan x={slice.labelX} dy="-0.45em" fontSize="10" fontWeight="700">
                          {slice.shortLabel}
                        </tspan>
                        <tspan x={slice.labelX} dy="1.25em" fontSize="11" fontWeight="800">
                          {slice.fraction >= 0.16 ? `${slice.trips} trips` : `${slice.pct}%`}
                        </tspan>
                      </text>
                    )}
                  </g>
                );
              })
            )}
          </svg>
        </div>

        {/* Interactive Summary / Hover Readout */}
        <div className="mt-2 min-h-[24px] flex items-center justify-center text-center">
          {activeInfoDay ? (
            <span className="inline-flex items-center space-x-1.5 px-2.5 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200">
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: activeInfoDay.color }}
              />
              <span>{activeInfoDay.label}:</span>
              <span className="font-mono font-bold text-slate-900 dark:text-white">
                {activeInfoDay.trips} trips ({activeInfoDay.uniqueLorries} lorries)
              </span>
              {totalTrips > 0 && (
                <span className="text-slate-400">• {activeInfoDay.pct}%</span>
              )}
            </span>
          ) : (
            <span className="text-[11px] text-slate-400 dark:text-slate-500">
              Click any pie slice or date below to view its lorry records
            </span>
          )}
        </div>
      </div>

      {/* Clear Interactive 7-Day Legend */}
      <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 space-y-1">
        {trend7Days.map((d) => {
          const pct = totalTrips > 0 ? Math.round((d.trips / totalTrips) * 100) : 0;
          const isSelected = selectedDate === d.dateStr;
          const isHovered = hoveredDate === d.dateStr;
          return (
            <button
              key={d.dateStr}
              type="button"
              onMouseEnter={() => setHoveredDate(d.dateStr)}
              onMouseLeave={() => setHoveredDate(null)}
              onClick={() => onSelectDate?.(d.dateStr)}
              className={`w-full flex items-center justify-between text-xs rounded-xl px-2.5 py-1.5 transition group ${
                onSelectDate ? 'cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/70 active:scale-[0.99]' : ''
              } ${
                isSelected
                  ? 'bg-amber-50/80 dark:bg-amber-950/25 ring-1 ring-amber-400/60'
                  : isHovered
                  ? 'bg-slate-50 dark:bg-slate-800/60'
                  : ''
              }`}
              title={onSelectDate ? `View lorry records for ${d.label}` : undefined}
            >
              <span className="flex items-center space-x-2 min-w-0">
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0 ring-1 ring-black/10 dark:ring-white/20"
                  style={{ backgroundColor: d.color }}
                />
                <span className={`font-semibold truncate transition-colors ${
                  isSelected
                    ? 'text-amber-700 dark:text-amber-300 font-bold'
                    : 'text-slate-700 dark:text-slate-300 group-hover:text-amber-600 dark:group-hover:text-amber-400'
                }`}>
                  {d.label}
                </span>
                {d.trips > 0 && (
                  <span className="px-1.5 py-0.2 rounded text-[10px] font-mono font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                    {pct}%
                  </span>
                )}
              </span>

              <span className="font-mono font-bold text-slate-900 dark:text-white shrink-0 ml-2">
                {d.trips} trips <span className="text-slate-400 font-normal">({d.uniqueLorries} lorries)</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};

export const TripFrequencyBreakdown = ({ 
  movements = [], 
  onSelectTripBucket, 
  selectedTripFilter,
  className = ''
}) => {
  const tripDistribution = useMemo(() => {
    const counts = { 1: 0, 2: 0, 3: 0, '4+': 0 };
    const plateCounts = {};
    movements.forEach(m => {
      const p = (m.plate_number || '').toUpperCase().replace(/\s+/g, '');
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
};

// ── EXPORTED STANDALONE SHIFT DUTY PERFORMANCE COMPONENT ──
export const ShiftDutyPerformance = ({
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
      const p = (m.plate_number || '').toUpperCase().replace(/\s+/g, '');
      if (p) map[teamName].plates.add(p);
    });

    return Object.values(map);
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
};
