import React, { useState, useEffect, useMemo, useRef, Suspense, lazy } from 'react';
import {
  ShieldAlert,
  Loader2,
  RefreshCw,
  Settings2,
  Calendar,
  ChevronLeft,
  ChevronRight,
  FileText,
  Download,
  TrendingUp,
  MapPin
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useLorryData } from '../../context/LorryDataContext';
import { apiFetch } from '../../utils/api';
import { TipperTruckIcon } from '../common/TipperTruckIcon';
import { ThemeToggle } from '../common/ThemeToggle';
import { ResponsiveLogoutButton } from '../common/ResponsiveLogoutButton';
import { AdminOverview, ThroughputTrend7Days } from '../admin/AdminOverview';
import { TripWiseVehicleReportSection } from '../common/TripWiseVehicleReportSection';
import { DailyReportTripDrilldownModal } from '../common/DailyReportTripDrilldownModal';
import {
  buildGlobalFirstEntrySiteMap,
  calculateDailyReport,
  getDailyReportDrilldownVehicles,
  formatISTDisplayDate,
  getISTDateString,
  normalizeSiteName
} from '../../utils/reportCalculator';
import { generateDailyReportPDF } from '../../utils/pdfGenerator';
import { getTripColorConfig } from '../../utils/vehicleFormatter';
import { useDashboardMotion, AnimatedNumber } from '../../utils/gsapMotion';
import {
  ALL_SITES,
  getSitePageBgClass,
  getSiteHeaderClass,
  getSiteHeaderBadgeClass,
  getSitePillActiveClass
} from '../../utils/siteTheme';

const HourlyLorryComparison = lazy(() =>
  import('../admin/HourlyLorryComparison').then(m => ({ default: m.HourlyLorryComparison }))
);

const EXECUTIVE_FIVE_TIERS = [
  { tier: 1, label: '1st Trip' },
  { tier: 2, label: '2nd Trip' },
  { tier: 3, label: '3rd Trip' },
  { tier: 4, label: '4th Trip' },
  { tier: 5, label: '5th Trip' }
];

/**
 * Dedicated Private Executive Management Dashboard (/executive).
 * - Strictly protected for authorized permanent Management / Admin accounts only.
 * - Combines all 4 operational & analytical sections into one vertically scrollable workspace:
 *   1. Executive Operations Dashboard (All Sites / Site A-E, presets + calendar, 6 KPIs)
 *   2. 7-Day Throughput Trend (Mon-Sat, Sunday excluded, selected date highlight)
 *   3. Hourly Lorry Count Comparison (Date A vs B, Swap, 5 AM - 7 PM IST IN-only)
 *   4. Daily Reports & Audit (Daily A4 PDF + Trip-Wise 1st-5th Trip cards & full Trip-Wise PDF table)
 */
export const ExecutiveManagementDashboard = ({ onOpenAdminConsole }) => {
  const { profile, authToken, logout, isAdmin } = useAuth();
  const isAuthorizedRole = Boolean(isAdmin && !profile?.is_temporary_admin);

  const [accessState, setAccessState] = useState({
    checking: true,
    authorized: isAuthorizedRole,
    error: null
  });

  useEffect(() => {
    let cancelled = false;
    if (!isAuthorizedRole) {
      setAccessState({
        checking: false,
        authorized: false,
        error: 'Access Denied: Only authorized Management / Admin accounts can access the Executive Management Dashboard.'
      });
      return;
    }

    const verifyExecutiveAccess = async () => {
      try {
        const res = await apiFetch('/api/executive/access', {
          headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined
        });
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (res.ok && data?.authorized) {
          setAccessState({ checking: false, authorized: true, error: null });
        } else if (res.status === 403 || res.status === 401) {
          setAccessState({
            checking: false,
            authorized: false,
            error: data?.error || 'Forbidden: Not authorized for Executive Management Dashboard.'
          });
        } else {
          setAccessState({ checking: false, authorized: isAuthorizedRole, error: null });
        }
      } catch {
        if (!cancelled) {
          setAccessState({ checking: false, authorized: isAuthorizedRole, error: null });
        }
      }
    };

    verifyExecutiveAccess();
    return () => {
      cancelled = true;
    };
  }, [profile?.id, profile?.role, profile?.is_temporary_admin, authToken, isAuthorizedRole]);

  const {
    movements = [],
    weeklySummaries = [],
    historicalMovements = [],
    siteLocations = ALL_SITES,
    selectedSiteScope: locationFilter = 'ALL',
    setSelectedSiteScope: setLocationFilter,
    tripTiers = EXECUTIVE_FIVE_TIERS,
    isSyncing = false,
    isInitialSyncPending = false,
    isHistoryLoading = false,
    historyProgress = null,
    refreshData,
    todayIST,
    yesterdayIST
  } = useLorryData();

  const [selectedFocusDate, setSelectedFocusDate] = useState(todayIST);
  const [dailyReportDate, setDailyReportDate] = useState(todayIST);
  const [availableDates, setAvailableDates] = useState(() => (todayIST ? [todayIST] : []));
  const [isExportingDailyPDF, setIsExportingDailyPDF] = useState(false);
  const [drilldownTier, setDrilldownTier] = useState(null); // { tier: number | 'OVERFLOW', label: string }

  const prevTodayRef = useRef(todayIST);
  const rootRef = useRef(null);
  useDashboardMotion(rootRef, []);

  useEffect(() => {
    if (prevTodayRef.current !== todayIST) {
      const oldToday = prevTodayRef.current;
      prevTodayRef.current = todayIST;
      setSelectedFocusDate(prev => (prev === oldToday ? todayIST : prev));
      setDailyReportDate(prev => (prev === oldToday ? todayIST : prev));
      setAvailableDates(prev => (prev.includes(todayIST) ? prev : [todayIST, ...prev]));
    }
  }, [todayIST]);

  // Fetch available report dates once when authorized
  useEffect(() => {
    if (!accessState.authorized) return;
    let cancelled = false;
    apiFetch('/api/reports/dates')
      .then(r => (r.ok ? r.json() : null))
      .then(data => {
        if (!cancelled && Array.isArray(data?.dates) && data.dates.length > 0) {
          setAvailableDates(data.dates);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [accessState.authorized]);

  const allHistoricalPool = useMemo(
    () => (Array.isArray(historicalMovements) && historicalMovements.length > 0 ? historicalMovements : movements),
    [historicalMovements, movements]
  );

  const globalFirstSiteMap = useMemo(
    () => buildGlobalFirstEntrySiteMap(allHistoricalPool),
    [allHistoricalPool]
  );

  const siteMovements = useMemo(() => {
    if (locationFilter === 'ALL') return movements;
    const target = normalizeSiteName(locationFilter);
    return movements.filter(m => normalizeSiteName(m?.location) === target);
  }, [movements, locationFilter]);

  const siteHistoricalMovements = useMemo(() => {
    if (locationFilter === 'ALL') return allHistoricalPool;
    const target = normalizeSiteName(locationFilter);
    return allHistoricalPool.filter(m => normalizeSiteName(m?.location) === target);
  }, [allHistoricalPool, locationFilter]);

  // Selected date Daily Report + 1st-5th Trip Category Breakdown
  // When All Sites is selected, aggregateBySite: true sums qualifying buckets across Sites A..E (e.g. 69 + 88 = 157)
  const dailyReport = useMemo(() => {
    const source = dailyReportDate === todayIST ? siteMovements : siteHistoricalMovements;
    return calculateDailyReport(source, dailyReportDate, tripTiers, {
      aggregateBySite: locationFilter === 'ALL',
      globalFirstSiteMap,
      siteFilter: locationFilter
    });
  }, [siteMovements, siteHistoricalMovements, dailyReportDate, todayIST, tripTiers, locationFilter, globalFirstSiteMap]);

  const tierTotalDenominator = useMemo(() => {
    const counts = dailyReport?.tripCategories?.tierCounts || {};
    const sum = Object.values(counts).reduce((acc, v) => acc + Number(v || 0), 0);
    return sum > 0 ? sum : (dailyReport?.totalUniqueVehicles || 0);
  }, [dailyReport]);

  const overflowSixPlusCount = useMemo(() => {
    const counts = dailyReport?.tripCategories?.tierCounts || {};
    return Object.entries(counts).reduce((acc, [tierStr, val]) => {
      const n = Number(tierStr);
      return n >= 6 ? acc + Number(val || 0) : acc;
    }, 0);
  }, [dailyReport]);

  const drilldownRows = useMemo(() => {
    if (!drilldownTier) return [];
    return getDailyReportDrilldownVehicles(dailyReport, drilldownTier.tier, 5);
  }, [dailyReport, drilldownTier]);

  const handleSection1DateChange = (preset, customVal) => {
    if (preset === 'TODAY') {
      setSelectedFocusDate(todayIST);
      setDailyReportDate(todayIST);
    } else if (preset === 'YESTERDAY') {
      setSelectedFocusDate(yesterdayIST);
      setDailyReportDate(yesterdayIST);
    } else if (preset === 'PARTICULAR_DATE' && customVal) {
      setSelectedFocusDate(customVal);
      setDailyReportDate(customVal);
    }
  };

  const handlePrevDailyDate = () => {
    const cur = new Date(`${dailyReportDate}T00:00:00+05:30`);
    cur.setDate(cur.getDate() - 1);
    const prevStr = getISTDateString(cur);
    if (prevStr) {
      setDailyReportDate(prevStr);
      setSelectedFocusDate(prevStr);
    }
  };

  const handleNextDailyDate = () => {
    const cur = new Date(`${dailyReportDate}T00:00:00+05:30`);
    cur.setDate(cur.getDate() + 1);
    const nextStr = getISTDateString(cur);
    if (nextStr && nextStr <= todayIST) {
      setDailyReportDate(nextStr);
      setSelectedFocusDate(nextStr);
    }
  };

  const handleDownloadDailyPDF = async () => {
    if (isExportingDailyPDF) return;
    setIsExportingDailyPDF(true);
    try {
      await generateDailyReportPDF(dailyReport);
    } catch (err) {
      alert(`Failed to generate Daily Report PDF: ${err?.message || 'Unknown error'}`);
    } finally {
      setIsExportingDailyPDF(false);
    }
  };

  const todayDisplayIST = useMemo(() => {
    try {
      return new Intl.DateTimeFormat('en-IN', {
        timeZone: 'Asia/Kolkata',
        weekday: 'short',
        day: '2-digit',
        month: 'short',
        year: 'numeric'
      }).format(new Date());
    } catch {
      return '';
    }
  }, []);

  if (accessState.checking && !accessState.authorized) {
    return (
      <div className="min-h-screen bg-[#F5F6FA] dark:bg-[#0B1120] flex flex-col items-center justify-center space-y-3 text-slate-600 dark:text-slate-300">
        <Loader2 className="w-7 h-7 animate-spin text-[#6555D9]" />
        <p className="text-xs font-bold uppercase tracking-wider">Verifying Executive Access...</p>
      </div>
    );
  }

  if (!accessState.authorized || !isAuthorizedRole) {
    return (
      <div className="min-h-screen bg-[#F5F6FA] dark:bg-[#0B1120] flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white dark:bg-[#131C31] border border-rose-300 dark:border-rose-800 rounded-3xl p-6 text-center space-y-4 shadow-xl">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-rose-500/15 text-rose-600 dark:text-rose-400 flex items-center justify-center">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <h2 className="text-base font-black text-slate-900 dark:text-white">
            Executive Management Access Restricted
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            {accessState.error || 'Only authorized Management / Admin accounts can access this Executive Dashboard.'}
          </p>
          <button
            type="button"
            onClick={logout}
            className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-black cursor-pointer"
          >
            Return to Sign In
          </button>
        </div>
      </div>
    );
  }

  return (
    <div ref={rootRef} className={`min-h-screen flex flex-col font-sans transition-colors ${getSitePageBgClass(locationFilter)}`}>
      {/* ── STICKY EXECUTIVE HEADER & 5-SITE FILTER BAR ── */}
      <header className={`sticky top-0 z-30 backdrop-blur-md transition-colors ${getSiteHeaderClass(locationFilter)}`}>
        <div className="max-w-7xl mx-auto px-4 sm:px-6">
          <div className="flex flex-wrap items-center justify-between min-h-16 py-2.5 gap-3">
            {/* Brand & Dashboard Title */}
            <div className="flex items-center space-x-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#6555D9] to-[#3478E5] flex items-center justify-center text-white shadow-md shadow-[#6555D9]/25 shrink-0">
                <TipperTruckIcon className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center flex-wrap gap-2">
                  <span className="text-base sm:text-lg font-black tracking-tight text-slate-900 dark:text-white">
                    FLEET<span className="text-[#6555D9] dark:text-[#A599FF]">GATE</span>
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-[#6555D9]/15 text-[#5142C4] dark:text-[#A599FF] border border-[#6555D9]/30">
                    Executive Management
                  </span>
                  <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider text-white border shadow-xs ${getSiteHeaderBadgeClass(locationFilter)}`}>
                    {locationFilter === 'ALL' ? 'All Sites' : locationFilter}
                  </span>
                </div>
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                  Unified Operations Analytics, 7-Day Trend, Hourly Comparison &amp; Daily Audit
                </p>
              </div>
            </div>

            {/* Site Switcher + Quick Actions */}
            <div className="flex flex-wrap items-center gap-2">
              {todayDisplayIST && (
                <span className="hidden xl:inline-flex items-center space-x-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-mono font-bold bg-[#28A6C5]/10 text-[#1B849E] dark:text-[#5ED3F0] border border-[#28A6C5]/30">
                  <Calendar className="w-3.5 h-3.5" />
                  <span>{todayDisplayIST} · IST</span>
                </span>
              )}

              {/* Five-Site Filter Pills */}
              <div
                role="group"
                aria-label="Filter Executive Dashboard by Site"
                className="inline-flex flex-wrap items-center p-0.5 rounded-xl bg-[#F5F6FA] dark:bg-[#1B2640] border border-slate-200 dark:border-[#24324D]"
              >
                {[
                  { id: 'ALL', label: 'All Sites' },
                  ...(siteLocations && siteLocations.length > 0 ? siteLocations : ALL_SITES).map(loc => ({
                    id: loc,
                    label: loc
                  }))
                ].map((opt) => {
                  const isActive = locationFilter === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setLocationFilter(opt.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition whitespace-nowrap cursor-pointer ${
                        isActive
                          ? `${getSitePillActiveClass(opt.id)} font-black`
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => refreshData?.()}
                disabled={isSyncing}
                className="inline-flex items-center space-x-1.5 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-[#24324D] bg-slate-50 dark:bg-[#1B2640] text-slate-700 dark:text-slate-200 text-xs font-bold hover:border-[#3478E5] transition cursor-pointer disabled:opacity-60"
                title="Refresh Live Telemetry"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-[#3478E5] ${isSyncing ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">Sync</span>
              </button>

              {onOpenAdminConsole && (
                <button
                  type="button"
                  data-gsap-btn
                  onClick={() => onOpenAdminConsole('movements')}
                  className="inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-xl bg-[#6555D9] hover:bg-[#5444C8] text-white text-xs font-black shadow-xs transition cursor-pointer"
                  title="Open Full Admin Console (Movements, Staff & Teams, Audit)"
                >
                  <Settings2 className="w-3.5 h-3.5" />
                  <span>Admin Console</span>
                </button>
              )}

              <ThemeToggle />

              <div className="flex items-center space-x-2 pl-2 border-l border-slate-200 dark:border-[#24324D]">
                <span className="hidden md:inline text-[11px] font-mono font-bold text-[#6555D9] dark:text-[#A599FF] truncate max-w-[160px]">
                  {profile?.email || 'Management'}
                </span>
                <ResponsiveLogoutButton onClick={logout} title="Sign Out" />
              </div>
            </div>
          </div>
        </div>
      </header>

      {/* ── VERTICALLY SCROLLABLE UNIFIED 4-SECTION EXECUTIVE WORKSPACE ── */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-5 sm:py-6 space-y-6">

        {/* SECTION 1 – EXECUTIVE OPERATIONS DASHBOARD */}
        <section aria-label="Section 1: Executive Operations Dashboard">
          <AdminOverview
            movements={siteMovements}
            historicalMovements={siteHistoricalMovements}
            globalMovements={allHistoricalPool}
            globalFirstSiteMap={globalFirstSiteMap}
            weeklySummaries={weeklySummaries}
            locationFilter={locationFilter}
            selectedDate={selectedFocusDate}
            isHistoryLoading={isHistoryLoading}
            historyProgress={historyProgress}
            isInitialSyncPending={isInitialSyncPending}
            hideThroughputTrend={true}
            hideShiftDuty={true}
            hideHourlyComparison={true}
            onDateRangeChange={handleSection1DateChange}
            onNavigateToMovements={() => onOpenAdminConsole?.('movements')}
          />
        </section>

        {/* SECTION 2 – 7-DAY THROUGHPUT TREND */}
        <section aria-label="Section 2: 7-Day Throughput Trend" data-gsap-reveal>
          <ThroughputTrend7Days
            movements={siteMovements}
            historicalMovements={siteHistoricalMovements}
            globalMovements={allHistoricalPool}
            globalFirstSiteMap={globalFirstSiteMap}
            weeklySummaries={weeklySummaries}
            locationFilter={locationFilter}
            selectedDate={selectedFocusDate}
            onSelectDate={(dateStr) => {
              setSelectedFocusDate(dateStr);
              setDailyReportDate(dateStr);
            }}
          />
        </section>

        {/* SECTION 3 – HOURLY LORRY COUNT COMPARISON */}
        <section aria-label="Section 3: Hourly Lorry Count Comparison" data-gsap-reveal>
          <Suspense fallback={null}>
            <HourlyLorryComparison movements={siteHistoricalMovements} />
          </Suspense>
        </section>

        {/* SECTION 4 – DAILY REPORTS & AUDIT */}
        <section aria-label="Section 4: Daily Reports and Audit" className="space-y-5">
          {/* 4A: Daily Reports + 1st-5th Trip Category Breakdown Cards */}
          <div data-gsap-reveal className="bg-white dark:bg-[#131C31] border border-slate-200/90 dark:border-[#24324D] rounded-2xl p-4 sm:p-5 shadow-xs space-y-5">
            {/* Daily Reports Header & Date Navigation */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-100 dark:border-[#24324D]">
              <div>
                <div className="flex items-center space-x-2">
                  <span className="p-2 rounded-xl bg-[#28A6C5]/15 text-[#28A6C5]">
                    <FileText className="w-5 h-5" />
                  </span>
                  <div>
                    <h2 className="text-base sm:text-lg font-black text-slate-900 dark:text-white tracking-wide uppercase">
                      Daily Reports &amp; Audit
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Certified daily audit summary, A4 report download, and trip-wise breakdown ({locationFilter === 'ALL' ? 'All Sites' : locationFilter}).
                    </p>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handlePrevDailyDate}
                  className="p-2 rounded-xl border border-slate-200 dark:border-[#24324D] bg-slate-50 dark:bg-[#1B2640] text-slate-700 dark:text-slate-200 hover:border-[#6555D9] transition cursor-pointer"
                  title="Previous Day"
                  aria-label="Previous Day"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>

                <div className="flex items-center bg-slate-50 dark:bg-[#1B2640] border border-slate-200 dark:border-[#24324D] rounded-xl px-3 py-1.5">
                  <Calendar className="w-4 h-4 text-[#28A6C5] mr-2 shrink-0" />
                  <input
                    type="date"
                    aria-label="Daily Report Date"
                    value={dailyReportDate}
                    max={todayIST}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (!val) return;
                      setDailyReportDate(val);
                      setSelectedFocusDate(val);
                    }}
                    className="bg-transparent text-xs font-mono font-bold text-slate-900 dark:text-white outline-none cursor-pointer"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setDailyReportDate(todayIST);
                    setSelectedFocusDate(todayIST);
                  }}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                    dailyReportDate === todayIST
                      ? 'bg-[#6555D9] text-white font-black shadow-xs'
                      : 'bg-slate-100 dark:bg-[#1B2640] text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-[#24324D]'
                  }`}
                >
                  Today
                </button>

                <button
                  type="button"
                  onClick={handleNextDailyDate}
                  disabled={dailyReportDate >= todayIST}
                  className="p-2 rounded-xl border border-slate-200 dark:border-[#24324D] bg-slate-50 dark:bg-[#1B2640] text-slate-700 dark:text-slate-200 hover:border-[#6555D9] transition disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  title="Next Day"
                  aria-label="Next Day"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  data-gsap-btn
                  onClick={handleDownloadDailyPDF}
                  disabled={isExportingDailyPDF}
                  className="flex items-center space-x-1.5 px-4 py-2 bg-[#F07835] hover:bg-[#DC6624] text-white rounded-xl text-xs font-black shadow-md shadow-[#F07835]/20 transition cursor-pointer disabled:opacity-50"
                >
                  <Download className="w-4 h-4" />
                  <span>{isExportingDailyPDF ? 'Generating...' : 'Download Daily Report PDF'}</span>
                </button>
              </div>
            </div>

            {/* Available Dates Strip & Quick Daily Audit Figures */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              {availableDates.length > 0 && (
                <div className="flex items-center space-x-1.5 overflow-x-auto pb-1 scrollbar-none">
                  <span className="text-[10px] font-black uppercase text-slate-400 shrink-0 mr-1">Available Dates:</span>
                  {availableDates.slice(0, 8).map(dStr => (
                    <button
                      key={dStr}
                      type="button"
                      onClick={() => {
                        setDailyReportDate(dStr);
                        setSelectedFocusDate(dStr);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-semibold shrink-0 cursor-pointer transition ${
                        dailyReportDate === dStr
                          ? 'bg-[#6555D9] text-white font-bold shadow-2xs'
                          : 'bg-slate-100 dark:bg-[#1B2640] text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-[#24324D] hover:border-[#6555D9]'
                      }`}
                    >
                      {formatISTDisplayDate(dStr)}
                    </button>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#1B2640] border border-slate-200 dark:border-[#24324D] text-slate-700 dark:text-slate-200">
                  Vehicles: <strong>{dailyReport.totalUniqueVehicles}</strong>
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-[#3478E5]/10 border border-[#3478E5]/25 text-[#235FC2] dark:text-[#7AB0FF]">
                  Total IN: <strong>{dailyReport.totalIn}</strong>
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-[#35A66F]/10 border border-[#35A66F]/25 text-[#227D52] dark:text-[#5CE09E]">
                  OUT: <strong>{dailyReport.totalOut}</strong>
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-[#D7A52E]/10 border border-[#D7A52E]/25 text-[#9E720E] dark:text-[#F4CE6A]">
                  Pending: <strong>{dailyReport.pendingOut}</strong>
                </span>
              </div>
            </div>

            {/* 4B: Trip-Wise 1st–5th Trip Cards (Selected Date) */}
            <div className="pt-2 border-t border-slate-100 dark:border-[#24324D]">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <h3 className="text-xs sm:text-sm font-black uppercase tracking-wider text-slate-900 dark:text-white flex items-center space-x-2">
                  <TrendingUp className="w-4 h-4 text-[#B44BC2]" />
                  <span>Trip-Wise Vehicle Count — {dailyReport.displayDate}</span>
                  <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 dark:bg-[#1B2640] text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-[#24324D]">
                    <MapPin className="w-3 h-3 text-[#3478E5]" />
                    <span>{locationFilter === 'ALL' ? 'All Sites Aggregated' : locationFilter}</span>
                  </span>
                </h3>
                <div className="flex items-center gap-2 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  <span>Unique: <strong className="text-slate-900 dark:text-white">{dailyReport.totalUniqueVehicles}</strong></span>
                  {overflowSixPlusCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setDrilldownTier({ tier: 'OVERFLOW', label: '6+ Trips' })}
                      className="px-2.5 py-0.5 rounded-md bg-rose-500/12 hover:bg-rose-500/22 text-rose-600 dark:text-rose-400 border border-rose-500/35 font-bold cursor-pointer transition"
                      title="Click to view 6+ Trips vehicle records"
                    >
                      6+ Trips: {overflowSixPlusCount} →
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                {EXECUTIVE_FIVE_TIERS.map((tier) => {
                  const tc = dailyReport?.tripCategories || {};
                  const count = Number(
                    tc.tierCounts?.[tier.tier] ??
                    (tier.tier === 1 ? tc.trips1 :
                     tier.tier === 2 ? tc.trips2 :
                     tier.tier === 3 ? tc.trips3 :
                     tier.tier === 4 ? tc.trips4 :
                     tc.trips5) ?? 0
                  );
                  const pct = tierTotalDenominator > 0
                    ? Math.round((count / tierTotalDenominator) * 100)
                    : 0;
                  const colorCfg = getTripColorConfig(tier.tier);
                  const hex = colorCfg.hex || '#6555D9';
                  const isActiveTier = drilldownTier?.tier === tier.tier;

                  return (
                    <button
                      key={tier.tier}
                      type="button"
                      data-gsap-card
                      onClick={() => setDrilldownTier({ tier: tier.tier, label: tier.label })}
                      style={{
                        background: `linear-gradient(145deg, ${hex}1F 0%, ${hex}0B 60%, ${hex}04 100%)`,
                        borderColor: isActiveTier ? hex : `${hex}55`
                      }}
                      className={`relative overflow-hidden p-4 rounded-2xl border text-center transition-all shadow-2xs cursor-pointer hover:scale-[1.02] hover:shadow-md active:scale-[0.99] focus:outline-none focus:ring-2 focus:ring-[#6555D9]/40 ${
                        isActiveTier ? 'ring-2 ring-offset-1 ring-[#6555D9]' : ''
                      }`}
                      title={`Click to view all ${count} ${tier.label} vehicle records`}
                    >
                      <div className="absolute inset-x-0 top-0 h-1" style={{ backgroundColor: hex }} />
                      <div
                        className="inline-block px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase text-white shadow-2xs"
                        style={{ backgroundColor: hex }}
                      >
                        {tier.label}
                      </div>
                      <div className="text-2xl sm:text-3xl font-black font-mono mt-2 text-slate-900 dark:text-white">
                        <AnimatedNumber value={count} />
                      </div>
                      <div className="text-[11px] font-bold mt-1 font-mono" style={{ color: hex }}>
                        {count} {count === 1 ? 'vehicle' : 'vehicles'} · {pct}%
                      </div>
                      <div className="text-[10px] font-semibold text-slate-400 dark:text-slate-500 mt-1">
                        View details →
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <DailyReportTripDrilldownModal
            isOpen={Boolean(drilldownTier)}
            onClose={() => setDrilldownTier(null)}
            tier={drilldownTier?.tier}
            tierLabel={drilldownTier?.label || ''}
            displayDate={dailyReport.displayDate}
            siteLabel={locationFilter === 'ALL' ? 'All Sites' : locationFilter}
            rows={drilldownRows}
          />

          {/* 4C: Complete Trip-Wise Vehicle Count Filterable Table & PDF Download */}
          <TripWiseVehicleReportSection
            movements={allHistoricalPool}
            todayIST={todayIST}
            yesterdayIST={yesterdayIST}
            siteLocations={siteLocations}
            canAccessAllSites={true}
            initialSiteFilter={locationFilter}
          />
        </section>
      </main>

      <footer className="py-4 text-center text-xs text-slate-500 dark:text-slate-400 border-t border-slate-200 dark:border-[#24324D]">
        FLEETGATE Executive Management Dashboard &bull; Private Role-Protected Console &bull; IST Synchronized
      </footer>
    </div>
  );
};
