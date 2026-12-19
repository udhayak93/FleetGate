import React, { useState, useMemo, useEffect, useRef, useCallback, Suspense, lazy } from 'react';
import { format } from 'date-fns';
import {
  Eye, RefreshCw, Search, FileText, Download, Calendar, TrendingUp, Truck,
  ChevronLeft, ChevronRight, X, ShieldCheck
} from 'lucide-react';
import { useLorryData } from '../../context/LorryDataContext';
import { useAuth } from '../../context/AuthContext';
import { TipperTruckIcon } from '../common/TipperTruckIcon';
import { ThemeToggle } from '../common/ThemeToggle';
import { TripWiseVehicleReportSection } from '../common/TripWiseVehicleReportSection';
import {
  AdminOverview,
  ThroughputTrend7Days,
  TripFrequencyBreakdown,
  ShiftDutyPerformance,
  isMovementPendingOut
} from '../admin/AdminOverview';
const HourlyLorryComparison = lazy(() => import('../admin/HourlyLorryComparison').then(m => ({ default: m.HourlyLorryComparison })));
const AdminVehicleHistoryDrawer = lazy(() => import('../admin/AdminVehicleHistoryDrawer').then(m => ({ default: m.AdminVehicleHistoryDrawer })));
import { calculateDailyReport, getISTDateString, formatISTDisplayDate } from '../../utils/reportCalculator';
import { generateDailyReportPDF } from '../../utils/pdfGenerator';
import { exportMovementsToCSV } from '../../utils/csvExport';
import {
  getTripLabel,
  getTripBadgeStyle,
  getTripColorConfig,
  getTripOrdinal
} from '../../utils/vehicleFormatter';
import { sortTeamsInOrder } from '../../utils/teamOrder';

const getCompactTeamNumber = (mov) => {
  let t = mov?.team || mov?.team_name || 'Team 1';
  if (t.includes(':')) t = t.split(':')[0].trim();
  const match = t.match(/\d+/);
  return match ? match[0] : t.replace(/team/i, '').trim() || '1';
};

const formatViewerTime = (isoString, todayIST = '', istDate = '', includeDate = false) => {
  if (!isoString) return '';
  try {
    const dt = new Date(isoString);
    if (includeDate || (todayIST && istDate && istDate !== todayIST)) {
      return format(dt, 'dd MMM, hh:mm a');
    }
    return format(dt, 'hh:mm a');
  } catch {
    return '';
  }
};

const getMovementMsFast = (m, isExit = false) => {
  if (isExit) {
    if (typeof m?._exitMs === 'number' && !isNaN(m._exitMs)) return m._exitMs;
    const t = m?.exit_time || m?.out_time || m?.updated_at;
    const ms = typeof t === 'number' ? t : Date.parse(t || '');
    return isNaN(ms) ? 0 : ms;
  }
  if (typeof m?._entryMs === 'number' && !isNaN(m._entryMs)) return m._entryMs;
  const t = m?.entry_time || m?.in_time || m?.created_at;
  const ms = typeof t === 'number' ? t : Date.parse(t || '');
  return isNaN(ms) ? 0 : ms;
};

/**
 * Read-Only Dashboard for USER role: provides live fleet visibility,
 * filtering, analytics, and report downloads without any write/edit actions.
 */
export const UserReadOnlyScreen = () => {
  const {
    movements = [],
    weeklySummaries = [],
    historicalMovements = [],
    activeLocation = 'Site A',
    setActiveLocation,
    siteLocations = ['Site A', 'Site B', 'Site C'],
    getMovementTripNumber: getGlobalMovementTripNumber,
    teams = [],
    tripTiers = [],
    isSyncing,
    isInitialSyncPending = false,
    isHistoryLoading,
    historyProgress,
    syncStatus,
    refreshData,
    fetchActiveInsideByDate,
    todayIST,
    yesterdayIST,
    allowedSites = siteLocations,
    canAccessAllSites = false
  } = useLorryData();
  const { logout, profile } = useAuth();

  const [locationScope, setLocationScope] = useState(() => (canAccessAllSites ? 'ALL' : activeLocation));

  useEffect(() => {
    setLocationScope(prev => {
      if (prev === 'ALL' && canAccessAllSites) return 'ALL';
      if (allowedSites.includes(prev)) return prev;
      if (allowedSites.includes(activeLocation)) return activeLocation;
      return allowedSites[0] || 'Site A';
    });
  }, [activeLocation, allowedSites, canAccessAllSites]);

  const effectiveLocationFilter =
    locationScope === 'ALL' && canAccessAllSites
      ? 'ALL'
      : allowedSites.includes(locationScope)
      ? locationScope
      : activeLocation;
  const isSiteAView = effectiveLocationFilter === 'Site A';
  const isSiteBView = effectiveLocationFilter === 'Site B';
  const isSiteCView = effectiveLocationFilter === 'Site C';
  const allowedSitesSet = useMemo(() => new Set(allowedSites), [allowedSites]);

  const siteMovements = useMemo(() => {
    if (locationScope === 'ALL' && canAccessAllSites) {
      return (movements || []).filter(m => allowedSitesSet.has(m.location || 'Site A'));
    }
    const targetLoc = allowedSitesSet.has(locationScope) ? locationScope : activeLocation;
    return (movements || []).filter(m => (m.location || 'Site A') === targetLoc);
  }, [movements, locationScope, activeLocation, allowedSitesSet, canAccessAllSites]);

  const allowedHistoricalMovements = useMemo(() => {
    const src = Array.isArray(historicalMovements) && historicalMovements.length > 0 ? historicalMovements : movements;
    return (src || []).filter(m => allowedSitesSet.has(m.location || 'Site A'));
  }, [historicalMovements, movements, allowedSitesSet]);

  const siteAllHistoricalMovements = useMemo(() => {
    const src = Array.isArray(historicalMovements) && historicalMovements.length > 0 ? historicalMovements : movements;
    if (locationScope === 'ALL' && canAccessAllSites) {
      return (src || []).filter(m => allowedSitesSet.has(m.location || 'Site A'));
    }
    const targetLoc = allowedSitesSet.has(locationScope) ? locationScope : activeLocation;
    return (src || []).filter(m => (m.location || 'Site A') === targetLoc);
  }, [historicalMovements, movements, locationScope, canAccessAllSites, allowedSitesSet, activeLocation]);

  const prevTodayRef = useRef(todayIST);
  const [selectedRecordsDate, setSelectedRecordsDate] = useState(todayIST);
  const [dailyReportDate, setDailyReportDate] = useState(todayIST);
  const [isExportingDailyPDF, setIsExportingDailyPDF] = useState(false);

  useEffect(() => {
    if (prevTodayRef.current !== todayIST) {
      const oldToday = prevTodayRef.current;
      prevTodayRef.current = todayIST;
      setSelectedRecordsDate(prev => (prev === oldToday ? todayIST : prev));
      setDailyReportDate(prev => (prev === oldToday ? todayIST : prev));
    }
  }, [todayIST]);

  useEffect(() => {
    if (
      typeof fetchActiveInsideByDate === 'function' &&
      selectedRecordsDate &&
      selectedRecordsDate !== 'ALL' &&
      selectedRecordsDate !== todayIST
    ) {
      fetchActiveInsideByDate(selectedRecordsDate, effectiveLocationFilter);
    }
  }, [selectedRecordsDate, todayIST, effectiveLocationFilter, fetchActiveInsideByDate]);

  const siteHistoricalMovements = useMemo(() => {
    if (dailyReportDate === todayIST || !Array.isArray(weeklySummaries) || weeklySummaries.length === 0) {
      return siteMovements;
    }
    return siteAllHistoricalMovements;
  }, [weeklySummaries, siteMovements, siteAllHistoricalMovements, dailyReportDate, todayIST]);

  const orderedTeams = useMemo(() => sortTeamsInOrder(teams), [teams]);

  const [activeFilter, setActiveFilter] = useState('ALL');
  const [selectedTripFilter, setSelectedTripFilter] = useState('ALL');
  const [teamFilter, setTeamFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [visibleLimit, setVisibleLimit] = useState(40);
  const [selectedVehicleHistoryPlate, setSelectedVehicleHistoryPlate] = useState(null);

  useEffect(() => {
    setVisibleLimit(40);
  }, [selectedRecordsDate, activeFilter, selectedTripFilter, teamFilter, searchQuery, locationScope]);

  const baseRecordsPool = useMemo(() => {
    if (selectedRecordsDate === todayIST) return siteMovements;
    if (Array.isArray(siteAllHistoricalMovements) && siteAllHistoricalMovements.length > 0) {
      return siteAllHistoricalMovements;
    }
    return siteMovements;
  }, [selectedRecordsDate, todayIST, siteMovements, siteAllHistoricalMovements]);

  const dayMovements = useMemo(() => {
    if (!selectedRecordsDate || selectedRecordsDate === 'ALL') return baseRecordsPool;
    return baseRecordsPool.filter(m => {
      if (!m) return false;
      const d = m._istDate || getISTDateString(m.entry_time || m.in_time || m.created_at);
      return d === selectedRecordsDate;
    });
  }, [baseRecordsPool, selectedRecordsDate]);

  const dateScopedActiveLorries = useMemo(
    () => dayMovements.filter(m => isMovementPendingOut(m)),
    [dayMovements]
  );

  const dayVehicleTripCounts = useMemo(() => {
    const map = {};
    dayMovements.forEach(m => {
      const compact = (m.compact_plate || m.plate_number || m.vehicle_number || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (!compact) return;
      map[compact] = (map[compact] || 0) + 1;
    });
    return map;
  }, [dayMovements]);

  const movementTripNumberMap = useMemo(() => {
    const map = new Map();
    const byPlate = new Map();
    dayMovements.forEach(m => {
      if (!m || m.trip_number || m.visit_number) return;
      const compact = (m.plate_number || m.vehicle_number || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (!compact) return;
      if (!byPlate.has(compact)) byPlate.set(compact, []);
      byPlate.get(compact).push(m);
    });
    byPlate.forEach(arr => {
      arr.sort((a, b) => getMovementMsFast(a, false) - getMovementMsFast(b, false));
      arr.forEach((m, i) => {
        if (m?.id) map.set(m.id, i + 1);
      });
    });
    return map;
  }, [dayMovements]);

  const getMovementTripNumber = useCallback((mov) => {
    if (!mov) return 1;
    if (getGlobalMovementTripNumber) {
      return getGlobalMovementTripNumber(mov);
    }
    if (mov.trip_number) return mov.trip_number;
    if (mov.visit_number) return mov.visit_number;
    return movementTripNumberMap.get(mov.id) || 1;
  }, [getGlobalMovementTripNumber, movementTripNumberMap]);

  const vehicleTripBreakdown = useMemo(() => {
    const buckets = {};
    Object.entries(dayVehicleTripCounts).forEach(([compact, count]) => {
      if (!buckets[count]) buckets[count] = [];
      buckets[count].push(compact);
    });
    return {
      totalUniqueVehicles: Object.keys(dayVehicleTripCounts).length,
      tripBuckets: buckets
    };
  }, [dayVehicleTripCounts]);

  const displayedMovements = useMemo(() => {
    let list = dayMovements;

    if (activeFilter === 'INSIDE') {
      list = list.filter(m => isMovementPendingOut(m));
    } else if (activeFilter === 'RECENT_OUT') {
      const completedPool = selectedRecordsDate === todayIST ? siteMovements : dayMovements;
      list = [...completedPool]
        .filter(m => Boolean(m.exit_time || m.out_time) && !isMovementPendingOut(m))
        .sort((a, b) => getMovementMsFast(b, true) - getMovementMsFast(a, true));
    } else if (activeFilter === 'COMPLETED') {
      list = list.filter(m => !isMovementPendingOut(m));
    } else if (activeFilter === 'MULTI') {
      list = list.filter(m => {
        const c = (m.compact_plate || m.plate_number || m.vehicle_number || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        return (dayVehicleTripCounts[c] || 0) >= 2;
      });
    }

    if (selectedTripFilter !== 'ALL') {
      if (selectedTripFilter === '4_PLUS') {
        list = list.filter(m => {
          const c = (m.compact_plate || m.plate_number || m.vehicle_number || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
          return (dayVehicleTripCounts[c] || 0) >= 4;
        });
      } else if (selectedTripFilter === 'OVERFLOW') {
        const tierSet = new Set(tripTiers.map(t => t.tier));
        list = list.filter(m => {
          const c = (m.compact_plate || m.plate_number || m.vehicle_number || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
          return !tierSet.has(dayVehicleTripCounts[c] || 0);
        });
      } else if (typeof selectedTripFilter === 'number') {
        list = list.filter(m => {
          const c = (m.compact_plate || m.plate_number || m.vehicle_number || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
          return (dayVehicleTripCounts[c] || 0) === selectedTripFilter;
        });
      }
    }

    if (teamFilter !== 'ALL') {
      list = list.filter(m => {
        const t = (m.team_name || m.team || 'Team 1').split(':')[0].trim();
        return t === teamFilter;
      });
    }

    const q = searchQuery.trim().toUpperCase();
    if (q) {
      const compactQ = q.replace(/[^A-Z0-9]/g, '');
      list = list.filter(m => {
        const plate = String(m.plate_number || '').toUpperCase();
        const compact = plate.replace(/[^A-Z0-9]/g, '');
        const remarks = String(m.remarks || m.entry_notes || '').toUpperCase();
        return plate.includes(q) || (compactQ && compact.includes(compactQ)) || remarks.includes(q);
      });
    }

    if (activeFilter !== 'RECENT_OUT') {
      list = [...list].sort((a, b) => getMovementMsFast(b, false) - getMovementMsFast(a, false));
    }
    return list;
  }, [dayMovements, siteMovements, selectedRecordsDate, todayIST, activeFilter, selectedTripFilter, teamFilter, searchQuery, dayVehicleTripCounts, tripTiers]);

  const visibleMovements = useMemo(() => displayedMovements.slice(0, visibleLimit), [displayedMovements, visibleLimit]);

  const availableDates = useMemo(() => {
    const set = new Set();
    siteAllHistoricalMovements.forEach(m => {
      const d = m?._istDate || getISTDateString(m?.entry_time || m?.in_time || m?.created_at);
      if (d) set.add(d);
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [siteAllHistoricalMovements]);

  const userDailyReport = useMemo(
    () => calculateDailyReport(siteHistoricalMovements, dailyReportDate, tripTiers),
    [siteHistoricalMovements, dailyReportDate, tripTiers]
  );

  const selectedTierVehicles = useMemo(() => {
    if (selectedTripFilter === 'ALL' || !userDailyReport?.vehicleWiseRows) return [];
    if (selectedTripFilter === 'OVERFLOW') {
      const configuredTierSet = new Set(tripTiers.map(t => t.tier));
      return userDailyReport.vehicleWiseRows.filter(v => !configuredTierSet.has(v.total_trips));
    }
    return userDailyReport.vehicleWiseRows.filter(v => v.total_trips === selectedTripFilter);
  }, [selectedTripFilter, userDailyReport, tripTiers]);

  const scrollToLorryRecords = useCallback(() => {
    const el = document.getElementById('user-lorry-records');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  const handleOverviewDateRangeChange = useCallback((preset, particularDateVal) => {
    if (preset === 'TODAY') {
      setSelectedRecordsDate(todayIST);
      setDailyReportDate(todayIST);
    } else if (preset === 'YESTERDAY') {
      setSelectedRecordsDate(yesterdayIST);
      setDailyReportDate(yesterdayIST);
    } else if (preset === 'ALL') {
      setSelectedRecordsDate('ALL');
    } else if (preset === 'PARTICULAR_DATE' && particularDateVal) {
      setSelectedRecordsDate(particularDateVal);
      setDailyReportDate(particularDateVal);
    }
  }, [todayIST, yesterdayIST]);

  const handlePrevRecordsDay = () => {
    const base = selectedRecordsDate === 'ALL' ? todayIST : selectedRecordsDate;
    const cur = new Date(`${base}T00:00:00+05:30`);
    cur.setDate(cur.getDate() - 1);
    const d = getISTDateString(cur);
    setSelectedRecordsDate(d);
    setDailyReportDate(d);
  };

  const handleNextRecordsDay = () => {
    const base = selectedRecordsDate === 'ALL' ? todayIST : selectedRecordsDate;
    const cur = new Date(`${base}T00:00:00+05:30`);
    cur.setDate(cur.getDate() + 1);
    const d = getISTDateString(cur);
    if (d <= todayIST) {
      setSelectedRecordsDate(d);
      setDailyReportDate(d);
    }
  };

  const handleDownloadDailyPDF = async () => {
    try {
      setIsExportingDailyPDF(true);
      await generateDailyReportPDF(userDailyReport);
    } catch (err) {
      alert('Failed to generate PDF: ' + err.message);
    } finally {
      setIsExportingDailyPDF(false);
    }
  };

  const handleRecordsTableScroll = (e) => {
    const el = e.currentTarget;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 120 && visibleLimit < displayedMovements.length) {
      setVisibleLimit(prev => Math.min(prev + 40, displayedMovements.length));
    }
  };

  return (
    <div className={`min-h-screen text-[#344054] dark:text-[#F1F5F9] flex flex-col font-sans select-none pb-12 transition-colors duration-200 ${
      isSiteAView
        ? 'bg-[#FFF1F5] dark:bg-[#200811]'
        : isSiteBView
        ? 'bg-[#FDF4FF] dark:bg-[#190B24]'
        : isSiteCView
        ? 'bg-[#ECFDF5] dark:bg-[#061D15]'
        : 'bg-[#EFF6FF] dark:bg-[#08142B]'
    }`}>
      {/* Header */}
      <header className={`backdrop-blur-md sticky top-0 z-30 safe-top shadow-xs transition-colors ${
        isSiteAView
          ? 'bg-[#FFEBF0]/95 dark:bg-[#2A0A16]/95 border-b-2 border-[#AB274F]/60 dark:border-[#AB274F]/55'
          : isSiteBView
          ? 'bg-[#FAF0FF]/95 dark:bg-[#220E30]/95 border-b-2 border-[#B44BC2]/60 dark:border-[#B44BC2]/50'
          : isSiteCView
          ? 'bg-[#E6FBF1]/95 dark:bg-[#09291E]/95 border-b-2 border-[#059669]/60 dark:border-[#10B981]/50'
          : 'bg-[#EBF3FF]/95 dark:bg-[#0C1C3A]/95 border-b-2 border-[#2563EB]/60 dark:border-[#3B82F6]/50'
      }`}>
        <div className="max-w-7xl w-full mx-auto px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center space-x-3">
            <div className={`w-10 h-10 rounded-xl bg-gradient-to-br border flex items-center justify-center text-white shadow-md ${
              isSiteAView
                ? 'from-[#AB274F] to-[#D6336C] border-[#AB274F]/40 shadow-[#AB274F]/25'
                : isSiteBView
                ? 'from-[#B44BC2] to-[#E11D48] border-[#B44BC2]/40 shadow-[#B44BC2]/25'
                : isSiteCView
                ? 'from-[#059669] to-[#0D9488] border-[#059669]/40 shadow-[#059669]/25'
                : 'from-[#1D4ED8] to-[#2563EB] border-[#2563EB]/40 shadow-[#2563EB]/25'
            }`}>
              <TipperTruckIcon className="w-5 h-5 text-white" />
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <h1 className="text-base sm:text-lg font-black tracking-tight leading-none">
                  <span className="text-slate-900 dark:text-white">FLEET</span><span className={
                    isSiteAView
                      ? 'text-[#AB274F] dark:text-[#FF7AA2]'
                      : isSiteBView
                      ? 'text-[#B44BC2] dark:text-[#DC84E8]'
                      : isSiteCView
                      ? 'text-[#059669] dark:text-[#34D399]'
                      : 'text-[#2563EB] dark:text-[#60A5FA]'
                  }>GATE</span>
                </h1>
                <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider border ${
                  isSiteAView
                    ? 'bg-[#AB274F] text-white border-[#8A1C3E] shadow-xs'
                    : isSiteBView
                    ? 'bg-[#B44BC2] text-white border-[#9636A3] shadow-xs'
                    : isSiteCView
                    ? 'bg-[#059669] text-white border-[#047857] shadow-xs'
                    : 'bg-[#2563EB] text-white border-[#1D4ED8] shadow-xs'
                }`}>
                  <Eye className="w-3 h-3" />
                  <span>{isSiteAView ? 'Site A · Read-Only' : isSiteBView ? 'Site B · Read-Only' : isSiteCView ? 'Site C · Read-Only' : 'All Sites · Read-Only'}</span>
                </span>
              </div>
              <p className="text-[10px] sm:text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 font-medium">
                Live Fleet Monitoring, Analytics & Report Viewer (View Only)
              </p>
            </div>
          </div>

          <div className="flex items-center space-x-2">
            {/* Site Scope Switcher */}
            <div
              role="group"
              aria-label="Select Gate Location"
              className="inline-flex items-center p-0.5 rounded-xl bg-slate-100 dark:bg-[#1B2640] border border-slate-200 dark:border-[#24324D]"
            >
              {canAccessAllSites && (
                <button
                  type="button"
                  onClick={() => setLocationScope('ALL')}
                  className={`px-2 sm:px-2.5 py-1 rounded-lg text-[11px] font-bold transition whitespace-nowrap cursor-pointer ${
                    locationScope === 'ALL'
                      ? 'bg-[#2563EB] text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  All Sites
                </button>
              )}
              {allowedSites.map((loc) => (
                <button
                  key={loc}
                  type="button"
                  onClick={() => {
                    setLocationScope(loc);
                    if (loc !== activeLocation) setActiveLocation?.(loc);
                  }}
                  className={`px-2 sm:px-2.5 py-1 rounded-lg text-[11px] font-bold transition whitespace-nowrap cursor-pointer ${
                    locationScope === loc
                      ? loc === 'Site A'
                        ? 'bg-[#AB274F] text-white shadow-xs'
                        : loc === 'Site B'
                        ? 'bg-[#B44BC2] text-white shadow-xs'
                        : loc === 'Site C'
                        ? 'bg-[#059669] text-white shadow-xs'
                        : 'bg-[#6555D9] text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {loc}
                </button>
              ))}
            </div>

            <ThemeToggle className="w-9 h-9" />

            <span className="text-xs text-[#1A849E] dark:text-[#63D2EE] font-bold hidden sm:inline px-2.5 py-1 rounded-lg bg-[#28A6C5]/12 border border-[#28A6C5]/30">
              {profile?.full_name || 'Read-Only User'}
            </span>
            <button
              onClick={logout}
              className="h-9 px-3.5 rounded-xl bg-slate-100 hover:bg-[#E34B3F]/10 hover:text-[#E34B3F] dark:bg-[#1B2640] dark:hover:bg-[#24324D] text-slate-700 dark:text-slate-200 text-xs font-semibold border border-slate-200 dark:border-[#24324D] transition shadow-xs flex items-center cursor-pointer"
              title="Sign Out"
            >
              Logout
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 space-y-5">
        {/* Sync & Read-Only Mode Bar */}
        <div className="bg-white/95 dark:bg-[#131C31]/95 border border-slate-200/80 dark:border-[#24324D] rounded-2xl px-4 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2 shadow-xs">
          <div className="flex items-center space-x-2.5">
            <span className={`w-2.5 h-2.5 rounded-full ${syncStatus === 'live' ? 'bg-[#35A66F] animate-pulse ring-4 ring-[#35A66F]/20' : syncStatus === 'syncing' ? 'bg-[#D7A52E] animate-spin' : 'bg-[#E34B3F]'}`} />
            <span className="font-semibold text-xs">
              {isInitialSyncPending ? (
                <span className="text-[#28A6C5] font-bold">Loading live fleet records...</span>
              ) : syncStatus === 'live' ? (
                <span className="text-slate-800 dark:text-[#5EE0A0] font-bold">Live Cloud Monitoring Active</span>
              ) : syncStatus === 'syncing' ? (
                <span className="text-[#D7A52E] font-semibold">Syncing...</span>
              ) : (
                <span className="text-[#E34B3F] font-semibold">Offline View</span>
              )}
            </span>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-[#28A6C5]/12 text-[#1A849E] dark:text-[#63D2EE] border border-[#28A6C5]/25">
              <ShieldCheck className="w-3 h-3" />
              <span>View-Only Mode (Edits Disabled)</span>
            </span>
          </div>

          <button
            onClick={() => refreshData({ force: true, includeConfig: true })}
            disabled={isSyncing}
            className="flex items-center space-x-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-[#1B2640] dark:hover:bg-[#24324D] text-slate-700 dark:text-slate-200 font-bold border border-slate-200 dark:border-[#24324D] text-[11px] transition active:scale-95 shadow-xs cursor-pointer"
          >
            <RefreshCw className={`w-3 h-3 text-[#6555D9] dark:text-[#A599FF] ${isSyncing ? 'animate-spin' : ''}`} />
            <span>{isSyncing ? 'Syncing...' : 'Sync Now'}</span>
          </button>
        </div>

        {/* Executive Operations Dashboard */}
        <div id="user-executive-dashboard">
          <AdminOverview
            movements={siteMovements}
            historicalMovements={siteAllHistoricalMovements}
            locationFilter={effectiveLocationFilter}
            allowedSites={allowedSites}
            teams={teams}
            selectedDate={selectedRecordsDate}
            isHistoryLoading={isHistoryLoading}
            historyProgress={historyProgress}
            isInitialSyncPending={isInitialSyncPending}
            onNavigateToMovements={scrollToLorryRecords}
            onSelectFilter={(f) => {
              setActiveFilter(f);
              setSelectedTripFilter('ALL');
              scrollToLorryRecords();
            }}
            onSelectTripBucket={(bucket) => {
              setSelectedTripFilter(bucket);
              setActiveFilter('ALL');
              scrollToLorryRecords();
            }}
            onSelectTeam={(t) => {
              setTeamFilter(t);
              scrollToLorryRecords();
            }}
            onDateRangeChange={handleOverviewDateRangeChange}
            activeFilter={activeFilter}
            selectedTripFilter={selectedTripFilter}
            teamFilter={teamFilter}
            hideThroughputTrend={true}
            hideTripFrequency={true}
            hideShiftDuty={true}
            hideHourlyComparison={true}
          />
        </div>

        {/* Lorry Records & Side Analytics */}
        <div id="user-lorry-records" className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="min-w-0 lg:col-span-7 xl:col-span-8 bg-white dark:bg-[#131C31] border border-slate-200/90 dark:border-[#24324D] rounded-2xl overflow-hidden shadow-xs">
            <div className="p-4 bg-slate-50 dark:bg-[#0F172A] border-b border-slate-200 dark:border-[#24324D] space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center flex-wrap gap-2">
                  <span className="text-slate-900 dark:text-white font-black uppercase tracking-wider text-xs sm:text-sm">
                    {selectedRecordsDate === todayIST
                      ? "Today's Lorry Records"
                      : selectedRecordsDate === yesterdayIST
                      ? "Yesterday's Lorry Records"
                      : selectedRecordsDate === 'ALL'
                      ? 'All Lorry Records'
                      : `Lorry Records (${formatISTDisplayDate(selectedRecordsDate)})`}
                  </span>
                  <span className="text-[11px] font-mono font-bold text-slate-700 dark:text-slate-300 bg-slate-200/80 dark:bg-[#1B2640] px-2 py-0.5 rounded-md border border-slate-300/80 dark:border-[#24324D]">
                    {displayedMovements.length} records
                  </span>
                </div>

                <div className="flex items-center space-x-1.5">
                  <button
                    type="button"
                    onClick={() => exportMovementsToCSV(displayedMovements)}
                    disabled={displayedMovements.length === 0}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#3478E5] hover:bg-[#2968CC] text-white text-[11px] font-bold disabled:opacity-40 cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    <span>CSV</span>
                  </button>
                  <button
                    type="button"
                    onClick={handlePrevRecordsDay}
                    className="p-1.5 rounded-lg border border-slate-200 dark:border-[#24324D] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1B2640] cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <div className="flex items-center bg-white dark:bg-[#1B2640] border border-slate-300 dark:border-[#24324D] rounded-lg px-2.5 py-1">
                    <Calendar className="w-3.5 h-3.5 text-[#3478E5] mr-1.5 shrink-0" />
                    <input
                      type="date"
                      value={selectedRecordsDate === 'ALL' ? todayIST : selectedRecordsDate}
                      onChange={(e) => {
                        setSelectedRecordsDate(e.target.value);
                        setDailyReportDate(e.target.value);
                      }}
                      className="bg-transparent text-xs font-semibold text-slate-900 dark:text-white outline-none cursor-pointer"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleNextRecordsDay}
                    disabled={selectedRecordsDate >= todayIST && selectedRecordsDate !== 'ALL'}
                    className="p-1.5 rounded-lg border border-slate-200 dark:border-[#24324D] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1B2640] disabled:opacity-40 cursor-pointer"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Filters */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/70 dark:border-[#24324D]">
                <div className="flex items-center space-x-1.5 overflow-x-auto scrollbar-none">
                  <button
                    type="button"
                    onClick={() => { setActiveFilter('ALL'); setSelectedTripFilter('ALL'); }}
                    className={`px-3 py-1 rounded-xl text-xs font-bold transition cursor-pointer ${
                      activeFilter === 'ALL'
                        ? 'bg-[#6555D9] text-white'
                        : 'bg-white dark:bg-[#1B2640] text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-[#24324D]'
                    }`}
                  >
                    All Status
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveFilter(p => (p === 'INSIDE' ? 'ALL' : 'INSIDE'))}
                    className={`px-3 py-1 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
                      activeFilter === 'INSIDE'
                        ? 'bg-[#12A89A] text-white'
                        : 'bg-white dark:bg-[#1B2640] text-[#0E8378] dark:text-[#4AE0D2] border border-[#12A89A]/30'
                    }`}
                  >
                    <span>Inside Now</span>
                    <span className="font-mono text-[10px]">{dateScopedActiveLorries.length}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveFilter(p => (p === 'RECENT_OUT' ? 'ALL' : 'RECENT_OUT'))}
                    className={`px-3 py-1 rounded-xl text-xs font-bold transition cursor-pointer ${
                      activeFilter === 'RECENT_OUT'
                        ? 'bg-[#3478E5] text-white'
                        : 'bg-white dark:bg-[#1B2640] text-[#235FC2] dark:text-[#7AB0FF] border border-[#3478E5]/30'
                    }`}
                  >
                    Recent OUT
                  </button>
                </div>

                <div className="relative flex items-center w-full sm:w-56">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 pointer-events-none" />
                  <input
                    type="text"
                    placeholder="Search Lorry (e.g. 5432)"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value.toUpperCase())}
                    className="w-full bg-white dark:bg-[#0B1120] border border-slate-300 dark:border-[#24324D] rounded-xl pl-8 pr-8 py-1.5 text-xs font-mono font-bold uppercase text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#6555D9]/30"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      className="absolute right-2.5 text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Mobile Cards */}
            <div onScroll={handleRecordsTableScroll} className="sm:hidden divide-y divide-slate-100 dark:divide-[#24324D]/70 max-h-[500px] overflow-y-auto">
              {displayedMovements.length === 0 ? (
                <div className="py-10 px-4 text-center text-slate-400 text-xs">
                  No lorry records found for selected filter.
                </div>
              ) : (
                visibleMovements.map((mov, idx) => {
                  const isPending = isMovementPendingOut(mov);
                  const entryIst = mov._istDate || getISTDateString(mov.entry_time);
                  const exitIst = mov._exitIstDate || getISTDateString(mov.exit_time);
                  const inTimeStr = formatViewerTime(mov.entry_time, todayIST, entryIst, activeFilter === 'RECENT_OUT');
                  const outTimeStr = mov.exit_time ? formatViewerTime(mov.exit_time, todayIST, exitIst, activeFilter === 'RECENT_OUT') : null;
                  const tripNumber = getMovementTripNumber(mov);
                  const siteName = mov.location || 'Site A';
                  return (
                    <div key={`umob-${mov.id}`} className={`p-3.5 space-y-1.5 ${isPending ? 'bg-[#12A89A]/6 dark:bg-[#12A89A]/10' : ''}`}>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-[10px] font-mono text-slate-400">#{idx + 1}</span>
                            <button
                              type="button"
                              onClick={() => setSelectedVehicleHistoryPlate(mov.plate_number)}
                              className="font-mono font-black text-sm text-slate-900 dark:text-white hover:text-[#6555D9] dark:hover:text-[#A599FF] hover:underline cursor-pointer text-left"
                              title="Click to view vehicle visit history"
                            >
                              {mov.plate_number}
                            </button>
                            <span className={getTripBadgeStyle(tripNumber)}>{getTripLabel(tripNumber)}</span>
                          </div>
                          <div className="mt-1 flex items-center gap-1.5">
                            <span className={`text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded border ${
                              siteName === 'Site B'
                                ? 'bg-[#B44BC2]/12 text-[#9636A3] dark:text-[#DC84E8] border-[#B44BC2]/30'
                                : siteName === 'Site C'
                                ? 'bg-[#059669]/12 text-[#047857] dark:text-[#34D399] border-[#059669]/30'
                                : 'bg-[#AB274F]/12 text-[#8A1C3E] dark:text-[#FF7AA2] border-[#AB274F]/30'
                            }`}>{siteName}</span>
                            <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-[#3478E5]/12 text-[#235FC2] dark:text-[#7AB0FF]">
                              Team {getCompactTeamNumber(mov)}
                            </span>
                          </div>
                        </div>
                        {isPending ? (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-[#12A89A]/15 text-[#0E8378] dark:text-[#4AE0D2] border border-[#12A89A]/35">
                            Inside
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-[#35A66F]/15 text-[#227D51] dark:text-[#5EE0A0] border border-[#35A66F]/30">
                            OUT Done
                          </span>
                        )}
                      </div>
                      <div className="flex items-center justify-between text-[11px] font-mono">
                        <span className="text-[#D15B1B] dark:text-[#FF9B62] font-bold">IN: {inTimeStr}</span>
                        <span className={isPending ? 'text-[#A87D16] dark:text-[#F4CB62] font-bold' : 'text-[#235FC2] dark:text-[#7AB0FF]'}>
                          OUT: {isPending ? 'Pending' : (outTimeStr || 'Pending')}
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Desktop Read-Only Table */}
            <div onScroll={handleRecordsTableScroll} className="hidden sm:block overflow-x-auto max-h-[500px] overflow-y-auto scrollbar-thin">
              <table className="w-full text-left text-xs sm:text-sm border-collapse">
                <thead className={`sticky top-0 z-10 bg-gradient-to-r text-white ${
                  isSiteAView
                    ? 'from-[#8A1C3E] to-[#AB274F]'
                    : isSiteBView
                    ? 'from-[#9636A3] to-[#C026D3]'
                    : isSiteCView
                    ? 'from-[#047857] to-[#0D9488]'
                    : 'from-[#1D4ED8] to-[#2563EB]'
                }`}>
                  <tr className="font-bold uppercase text-[11px] tracking-wider">
                    <th className="py-3 px-2.5 w-12 text-center">S.No</th>
                    <th className="py-3 px-4">Lorry Number</th>
                    <th className="py-3 px-3 text-center">Status</th>
                    <th className="py-3 px-4">IN Time</th>
                    <th className="py-3 px-4">OUT Time</th>
                    <th className="py-3 px-3 text-center">Team</th>
                    <th className="py-3 px-4">Remarks</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-[#24324D]/70 font-medium">
                  {displayedMovements.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-400 text-xs">
                        No lorry records found for selected filter.
                      </td>
                    </tr>
                  ) : (
                    visibleMovements.map((mov, idx) => {
                      const isPending = isMovementPendingOut(mov);
                      const entryIst = mov._istDate || getISTDateString(mov.entry_time);
                      const exitIst = mov._exitIstDate || getISTDateString(mov.exit_time);
                      const inTimeStr = formatViewerTime(mov.entry_time, todayIST, entryIst, activeFilter === 'RECENT_OUT');
                      const outTimeStr = mov.exit_time ? formatViewerTime(mov.exit_time, todayIST, exitIst, activeFilter === 'RECENT_OUT') : null;
                      const tripNumber = getMovementTripNumber(mov);
                      const siteName = mov.location || 'Site A';
                      return (
                        <tr key={mov.id} className={`hover:bg-slate-50/90 dark:hover:bg-[#1B2640]/80 ${isPending ? 'bg-[#12A89A]/6 dark:bg-[#12A89A]/10' : ''}`}>
                          <td className="py-3 px-2.5 text-center font-mono text-xs font-bold text-slate-500">{idx + 1}</td>
                          <td className="py-3 px-4 font-mono font-bold text-slate-900 dark:text-white whitespace-nowrap">
                            <div className="flex items-center space-x-2">
                              <button
                                type="button"
                                onClick={() => setSelectedVehicleHistoryPlate(mov.plate_number)}
                                className="hover:text-[#6555D9] dark:hover:text-[#A599FF] hover:underline cursor-pointer text-left"
                                title="Click to view vehicle visit history"
                              >
                                {mov.plate_number}
                              </button>
                              <span className={getTripBadgeStyle(tripNumber)}>{getTripLabel(tripNumber)}</span>
                            </div>
                            <span className={`inline-block mt-0.5 text-[9px] font-sans font-extrabold uppercase px-1.5 py-0.2 rounded border ${
                              siteName === 'Site B'
                                ? 'bg-[#B44BC2]/12 text-[#9636A3] dark:text-[#DC84E8] border-[#B44BC2]/30'
                                : siteName === 'Site C'
                                ? 'bg-[#059669]/12 text-[#047857] dark:text-[#34D399] border-[#059669]/30'
                                : 'bg-[#AB274F]/12 text-[#8A1C3E] dark:text-[#FF7AA2] border-[#AB274F]/30'
                            }`}>{siteName}</span>
                          </td>
                          <td className="py-3 px-3 text-center whitespace-nowrap">
                            {isPending ? (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-[#12A89A]/15 text-[#0E8378] dark:text-[#4AE0D2] border border-[#12A89A]/35">
                                ● Inside Yard
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-[#35A66F]/15 text-[#227D51] dark:text-[#5EE0A0] border border-[#35A66F]/25">
                                ✓ OUT Done
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 font-mono font-bold text-[#D15B1B] dark:text-[#FF9B62] whitespace-nowrap">{inTimeStr}</td>
                          <td className="py-3 px-4 font-mono whitespace-nowrap">
                            {isPending ? (
                              <span className="text-[#A87D16] dark:text-[#F4CB62] font-bold text-xs">Pending</span>
                            ) : (
                              <span className="font-semibold text-[#235FC2] dark:text-[#7AB0FF]">{outTimeStr || 'Pending'}</span>
                            )}
                          </td>
                          <td className="py-3 px-3 text-center">
                            <span className="inline-flex items-center justify-center min-w-[26px] h-7 px-2 rounded-lg bg-[#3478E5]/12 text-[#235FC2] dark:text-[#7AB0FF] font-mono text-xs font-black border border-[#3478E5]/25">
                              {getCompactTeamNumber(mov)}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300 max-w-[200px] truncate">
                            {mov.remarks || mov.entry_notes || '-'}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="min-w-0 lg:col-span-5 xl:col-span-4 sticky top-16 space-y-4">
            <TripFrequencyBreakdown
              movements={dayMovements}
              onSelectTripBucket={(b) => { setSelectedTripFilter(b); setActiveFilter('ALL'); }}
              selectedTripFilter={selectedTripFilter}
            />
            <ThroughputTrend7Days
              movements={siteMovements}
              historicalMovements={siteAllHistoricalMovements}
              weeklySummaries={weeklySummaries}
              locationFilter={effectiveLocationFilter}
              allowedSites={allowedSites}
              selectedDate={selectedRecordsDate}
              onSelectDate={(d) => {
                setSelectedRecordsDate(d);
                setDailyReportDate(d);
                scrollToLorryRecords();
              }}
            />
            <ShiftDutyPerformance
              movements={dayMovements}
              teams={orderedTeams}
              onSelectTeam={(t) => setTeamFilter(t)}
              teamFilter={teamFilter}
            />
          </div>
        </div>

        {/* Hourly Comparison */}
        <Suspense fallback={null}>
          <HourlyLorryComparison movements={siteAllHistoricalMovements} />
        </Suspense>

        {/* Daily Reports & Trip-Wise Vehicle Count (Read-Only) */}
        <div className="bg-white dark:bg-[#131C31] border border-slate-200/90 dark:border-[#24324D] rounded-2xl p-4 sm:p-5 shadow-xs space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-[#24324D]">
            <div>
              <div className="flex items-center space-x-2">
                <span className="p-2 rounded-xl bg-[#28A6C5]/15 text-[#28A6C5]">
                  <FileText className="w-5 h-5" />
                </span>
                <h2 className="text-base sm:text-lg font-black text-slate-900 dark:text-white tracking-wide">
                  DAILY REPORTS & AUDIT (READ-ONLY)
                </h2>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                View trip distribution and export official A4 Daily Report PDF.
              </p>
            </div>
            <button
              type="button"
              onClick={handleDownloadDailyPDF}
              disabled={isExportingDailyPDF}
              className="flex items-center space-x-1.5 px-3.5 py-2 bg-[#F07835] hover:bg-[#DC6624] text-white rounded-xl text-xs font-black shadow-md transition-all cursor-pointer disabled:opacity-50 self-start md:self-auto"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{isExportingDailyPDF ? 'Generating...' : 'Download Daily Report (PDF)'}</span>
            </button>
          </div>

          {availableDates.length > 0 && (
            <div className="flex items-center space-x-1.5 overflow-x-auto pb-1 scrollbar-none">
              <span className="text-[10px] font-bold text-slate-400 uppercase shrink-0">Dates:</span>
              {availableDates.slice(0, 7).map(dStr => (
                <button
                  key={dStr}
                  type="button"
                  onClick={() => {
                    setDailyReportDate(dStr);
                    setSelectedRecordsDate(dStr);
                  }}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-semibold shrink-0 cursor-pointer ${
                    dailyReportDate === dStr
                      ? 'bg-[#6555D9] text-white font-bold'
                      : 'bg-slate-100 dark:bg-[#1B2640] text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-[#24324D]'
                  }`}
                >
                  {formatISTDisplayDate(dStr)}
                </button>
              ))}
            </div>
          )}

          <div>
            <div className="flex items-center justify-between mb-2.5">
              <h3 className="text-xs sm:text-sm font-black uppercase tracking-wider text-slate-900 dark:text-white flex items-center space-x-1.5">
                <TrendingUp className="w-4 h-4 text-[#B44BC2]" />
                <span>Trip-Wise Vehicle Count ({userDailyReport.displayDate})</span>
              </h3>
              <span className="text-[10px] text-slate-400 italic">Unique vehicles: {vehicleTripBreakdown.totalUniqueVehicles}</span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
              {tripTiers.map((tier) => {
                const count = (userDailyReport?.tripCategories?.tierCounts?.[tier.tier] ?? 0) || 0;
                const colorCfg = getTripColorConfig(tier.tier);
                const hex = colorCfg.hex || '#6555D9';
                const isSelected = selectedTripFilter === tier.tier;
                const totalCat = Object.values(userDailyReport?.tripCategories?.tierCounts || {}).reduce((a, b) => a + Number(b || 0), 0) || 0;
                const pct = totalCat > 0 ? Math.round((count / totalCat) * 100) : 0;

                return (
                  <button
                    key={tier.tier}
                    type="button"
                    onClick={() => setSelectedTripFilter(isSelected ? 'ALL' : tier.tier)}
                    style={{
                      background: isSelected
                        ? `linear-gradient(135deg, ${hex} 0%, ${hex}DD 100%)`
                        : `linear-gradient(145deg, ${hex}24 0%, ${hex}0D 60%, ${hex}05 100%)`,
                      borderColor: isSelected ? hex : `${hex}66`
                    }}
                    className={`relative overflow-hidden p-3.5 rounded-2xl border text-center transition-all cursor-pointer ${
                      isSelected ? 'text-white ring-2 ring-[#F07835] scale-[1.03]' : 'hover:scale-[1.03]'
                    }`}
                  >
                    <div className="absolute inset-x-0 top-0 h-1" style={{ backgroundColor: isSelected ? 'rgba(255,255,255,0.6)' : hex }} />
                    <div
                      className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${isSelected ? 'bg-black/20 text-white' : 'text-white'}`}
                      style={!isSelected ? { backgroundColor: hex } : undefined}
                    >
                      {tier.label}
                    </div>
                    <div className={`text-2xl font-black font-mono mt-1.5 ${isSelected ? 'text-white' : 'text-slate-900 dark:text-white'}`}>
                      {count}
                    </div>
                    <div className="text-[10px] font-bold mt-1 font-mono" style={!isSelected ? { color: hex } : undefined}>
                      {count} {count === 1 ? 'vehicle' : 'vehicles'} · {pct}%
                    </div>
                  </button>
                );
              })}
            </div>

            {selectedTripFilter !== 'ALL' && selectedTierVehicles.length > 0 && (
              <div className="mt-3 p-3 rounded-xl bg-slate-50 dark:bg-[#0B1120] border border-slate-200 dark:border-[#24324D] flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] font-bold uppercase text-slate-400 mr-1">
                  {typeof selectedTripFilter === 'number' ? `${selectedTripFilter}${getTripOrdinal(selectedTripFilter)} Trip` : 'Filtered'} Vehicles:
                </span>
                {selectedTierVehicles.map((v, idx) => (
                  <button
                    key={v.plate_number}
                    type="button"
                    onClick={() => setSelectedVehicleHistoryPlate(v.plate_number)}
                    className="px-2 py-0.5 rounded-lg text-xs font-mono font-bold bg-white dark:bg-[#131C31] border border-slate-200 dark:border-[#24324D] hover:border-[#6555D9] hover:text-[#6555D9] dark:hover:text-[#A599FF] cursor-pointer transition"
                    title="Click to view vehicle visit history"
                  >
                    {idx + 1}. {v.plate_number}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Trip-Wise Vehicle Count Report & PDF Download (Read-Only) */}
        <TripWiseVehicleReportSection
          movements={allowedHistoricalMovements}
          todayIST={todayIST}
          yesterdayIST={yesterdayIST}
          siteLocations={siteLocations}
          allowedSites={allowedSites}
          canAccessAllSites={canAccessAllSites}
          initialSiteFilter={locationScope}
        />
      </main>

      {selectedVehicleHistoryPlate && (
        <Suspense fallback={null}>
          <AdminVehicleHistoryDrawer
            plateNumber={selectedVehicleHistoryPlate}
            movements={siteAllHistoricalMovements}
            onClose={() => setSelectedVehicleHistoryPlate(null)}
          />
        </Suspense>
      )}
    </div>
  );
};
