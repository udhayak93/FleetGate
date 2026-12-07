import React, { useState, useEffect, useMemo, useRef } from 'react';
import { 
  FileText, 
  Download, 
  Calendar, 
  ChevronLeft, 
  ChevronRight, 
  ChevronDown, 
  HardDrive, 
  ShieldCheck, 
  Clock, 
  TrendingUp, 
  CheckCircle2, 
  AlertCircle, 
  Search, 
  RefreshCw, 
  FileSpreadsheet, 
  Layers, 
  Truck,
  ArrowRight,
  Database,
  History
} from 'lucide-react';
import { 
  getISTDateString, 
  formatISTDisplayDate, 
  calculateDailyReport, 
  calculateWeeklyReport,
  reconstructArchivedMovements
} from '../../utils/reportCalculator';
import { generateDailyReportPDF, generateWeeklyReportPDF } from '../../utils/pdfGenerator';
import { CustomSelect } from '../common/CustomSelect';
import { TipperTruckIcon } from '../common/TipperTruckIcon';
import { apiFetch } from '../../utils/api';
import { useLorryData } from '../../context/LorryDataContext';
import { getTripColorConfig, getTripOrdinal } from '../../utils/vehicleFormatter';

export const ReportsView = ({ movements = [], onRefresh }) => {
  const { tripTiers = [], weeklySummaries: contextWeeklySummaries = [], todayIST } = useLorryData();
  const prevTodayRef = useRef(todayIST);
  // ── States ──────────────────────────────────────────────────────────────────
  const [selectedDate, setSelectedDate] = useState(todayIST);
  const [availableDates, setAvailableDates] = useState([todayIST]);

  useEffect(() => {
    if (prevTodayRef.current !== todayIST) {
      const oldToday = prevTodayRef.current;
      prevTodayRef.current = todayIST;
      setSelectedDate(prev => (prev === oldToday ? todayIST : prev));
      setAvailableDates(prev => (prev.includes(todayIST) ? prev : [todayIST, ...prev]));
    }
  }, [todayIST]);
  const [selectedTripTier, setSelectedTripTier] = useState(null);

  // Weekly States (seed from LorryDataContext so no empty flash or duplicate wait)
  const [savedWeeklySummaries, setSavedWeeklySummaries] = useState(() => contextWeeklySummaries);
  const [selectedWeekId, setSelectedWeekId] = useState('current');
  const [isGeneratingWeekly, setIsGeneratingWeekly] = useState(false);

  // Storage Status States
  const [storageStatus, setStorageStatus] = useState(null);
  const [isLoadingStatus, setIsLoadingStatus] = useState(false);
  const [isMaintenanceRunning, setIsMaintenanceRunning] = useState(false);
  const [maintenanceMessage, setMaintenanceMessage] = useState(null);

  // PDF Loading Indicator
  const [isExportingPDF, setIsExportingPDF] = useState(false);

  // ── Fetch Available Dates, Weekly Summaries & Storage Status Concurrently ────
  const fetchReportMetadata = async (signal) => {
    setIsLoadingStatus(true);
    try {
      const fetchOpts = signal ? { signal } : {};
      const needWeeklyFetch = contextWeeklySummaries.length === 0;
      const [resDates, resWeekly, resStatus] = await Promise.all([
        apiFetch('/api/reports/dates', fetchOpts).catch(() => null),
        needWeeklyFetch ? apiFetch('/api/reports/weekly', fetchOpts).catch(() => null) : Promise.resolve(null),
        apiFetch('/api/reports/storage-status', fetchOpts).catch(() => null)
      ]);
      if (signal?.aborted) return;

      if (resDates && resDates.ok) {
        const data = await resDates.json();
        if (data.dates && data.dates.length > 0) {
          setAvailableDates(data.dates);
        }
      }

      if (resWeekly && resWeekly.ok) {
        const data = await resWeekly.json();
        if (data.summaries) {
          setSavedWeeklySummaries(data.summaries);
        }
      }

      if (resStatus && resStatus.ok) {
        const data = await resStatus.json();
        setStorageStatus(data.storageStatus);
      }
    } catch (err) {
      if (err?.name !== 'AbortError') {
        console.error('Error fetching report metadata:', err);
      }
    } finally {
      if (!signal?.aborted) {
        setIsLoadingStatus(false);
      }
    }
  };

  useEffect(() => {
    if (contextWeeklySummaries.length > 0 && savedWeeklySummaries.length === 0) {
      setSavedWeeklySummaries(contextWeeklySummaries);
    }
  }, [contextWeeklySummaries, savedWeeklySummaries.length]);

  const fetchStorageStatus = async () => {
    setIsLoadingStatus(true);
    try {
      const res = await apiFetch('/api/reports/storage-status');
      if (res.ok) {
        const data = await res.json();
        setStorageStatus(data.storageStatus);
      }
    } catch (err) {
      console.error('Error fetching storage status:', err);
    } finally {
      setIsLoadingStatus(false);
    }
  };

  useEffect(() => {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    fetchReportMetadata(controller?.signal);
    return () => {
      if (controller) controller.abort();
    };
  }, []);

  // ── Date Navigation Helpers ─────────────────────────────────────────────────
  const handlePrevDay = () => {
    const cur = new Date(selectedDate + 'T00:00:00+05:30');
    cur.setDate(cur.getDate() - 1);
    setSelectedDate(getISTDateString(cur));
  };

  const handleNextDay = () => {
    const cur = new Date(selectedDate + 'T00:00:00+05:30');
    cur.setDate(cur.getDate() + 1);
    setSelectedDate(getISTDateString(cur));
  };

  // ── Daily Report Calculations for Selected Date (merges live + archived without duplicates)
  const combinedHistoricalMovements = useMemo(
    () => reconstructArchivedMovements(savedWeeklySummaries, movements),
    [savedWeeklySummaries, movements]
  );

  const dailyReport = useMemo(() => {
    return calculateDailyReport(combinedHistoricalMovements, selectedDate, tripTiers);
  }, [combinedHistoricalMovements, selectedDate, tripTiers]);

  // Matching vehicles for clicked trip category in Date-Wise Report History
  const selectedTierVehicles = useMemo(() => {
    if (!selectedTripTier || !dailyReport?.vehicleWiseRows) return [];
    if (selectedTripTier === 'OVERFLOW') {
      const configuredTierSet = new Set(tripTiers.map(t => t.tier));
      return dailyReport.vehicleWiseRows.filter(v => !configuredTierSet.has(v.total_trips));
    }
    return dailyReport.vehicleWiseRows.filter(v => v.total_trips === selectedTripTier);
  }, [selectedTripTier, dailyReport]);

  // ── Weekly Report Calculations (Monday–Saturday operational week + historical archives) ────
  const activeWeeklyReport = useMemo(() => {
    if (selectedWeekId === 'current') {
      return calculateWeeklyReport(combinedHistoricalMovements);
    }
    const found = savedWeeklySummaries.find(w => w.week_id === selectedWeekId);
    if (found) {
      return {
        weekStart: found.week_start,
        weekEnd: found.week_end,
        displayStart: found.display_start,
        displayEnd: found.display_end,
        totalUniqueVehicles: found.total_unique_vehicles,
        totalTrips: found.total_trips,
        dailyBreakdown: found.daily_breakdown || [],
        tripCategories: found.trip_categories || { trips1: 0, trips2: 0, trips3: 0, trips4: 0, trips5Plus: 0 },
        vehicleSummaries: (found.vehicle_summaries || []).map(v => ({
          ...v,
          day_counts: v.day_counts || {}
        }))
      };
    }
    return calculateWeeklyReport(combinedHistoricalMovements);
  }, [selectedWeekId, savedWeeklySummaries, combinedHistoricalMovements]);

  // ── PDF Download Handlers ────────────────────────────────────────────────────
  const handleDownloadDailyPDF = async () => {
    try {
      setIsExportingPDF(true);
      await generateDailyReportPDF(dailyReport);
    } catch (err) {
      console.error('Error generating daily PDF:', err);
      alert('Failed to generate Daily PDF: ' + err.message);
    } finally {
      setIsExportingPDF(false);
    }
  };

  const handleDownloadWeeklyPDF = async () => {
    try {
      setIsExportingPDF(true);
      await generateWeeklyReportPDF(activeWeeklyReport);
    } catch (err) {
      console.error('Error generating weekly PDF:', err);
      alert('Failed to generate Weekly PDF: ' + err.message);
    } finally {
      setIsExportingPDF(false);
    }
  };

  // ── Manual Maintenance Trigger ──────────────────────────────────────────────
  const handleRunMaintenance = async () => {
    if (!confirm('Generate and verify non-destructive weekly summary snapshots now?\n\nZERO DATA LOSS: All existing daily and weekly movement records will remain 100% preserved and untouched.')) {
      return;
    }

    setIsMaintenanceRunning(true);
    setMaintenanceMessage(null);
    try {
      const res = await apiFetch('/api/reports/maintenance', { method: 'POST' });
      const data = await res.json();
      if (data.success && data.result) {
        const { archivedWeeksCount, deletedCount, protectedPendingCount } = data.result;
        setMaintenanceMessage({
          type: 'success',
          text: `Maintenance successful! Archived ${archivedWeeksCount || 0} weeks, safely deleted ${deletedCount || 0} expired records (>7 days). ${protectedPendingCount || 0} pending OUT records protected.`
        });
        fetchReportMetadata();
        if (onRefresh) onRefresh();
      } else {
        setMaintenanceMessage({
          type: 'error',
          text: `Maintenance completed: ${data.result?.message || 'No action needed.'}`
        });
      }
    } catch (err) {
      setMaintenanceMessage({
        type: 'error',
        text: 'Maintenance request failed: ' + err.message
      });
    } finally {
      setIsMaintenanceRunning(false);
    }
  };

  return (
    <div className="space-y-8 animate-fadeIn pb-12">
      
      {/* =========================================================================
          SECTION 1: DASHBOARD SUMMARY CARDS (All 7 Cards Together - Styled to Match Screenshot)
          Arrangement:
          Header: DATES: [ 26 Nov 2026 ]
          Left Column:
            1. Total Trips (Top)
            Directly below: 2. 2+ Trips | 3. Inside Now (2 equal cards)
          Right Column:
            4. IN Entries (Top)
            Directly below: 5. Total Vehicles | 6. OUT Entries (2 equal cards)
          Bottom:
            7. Pending OUT (Full-width spanning both columns)
          ========================================================================= */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 shadow-xs transition-colors space-y-3.5">
        {/* Header: DATES pill matching screenshot */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800/80">
          <div className="flex items-center space-x-2">
            <span className="text-xs font-black tracking-wider uppercase text-slate-500 dark:text-slate-400">
              DATES:
            </span>
            <div className="flex items-center bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-1 shadow-inner">
              <Calendar className="w-3.5 h-3.5 text-blue-500 mr-1.5 shrink-0" />
              <span className="text-xs font-mono font-bold text-slate-800 dark:text-slate-200">
                {formatISTDisplayDate(selectedDate)}
              </span>
            </div>
          </div>

          {/* Quick Date Switcher: Prev, Today, Yesterday, Next */}
          <div className="flex items-center space-x-1.5 overflow-x-auto">
            <button
              type="button"
              onClick={handlePrevDay}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
              title="Previous Day"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setSelectedDate(todayIST)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-semibold transition cursor-pointer ${
                selectedDate === todayIST
                  ? 'bg-blue-600 text-white font-bold shadow-xs'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white border border-slate-200/80 dark:border-slate-700/80'
              }`}
            >
              Today
            </button>
            <button
              type="button"
              onClick={handleNextDay}
              disabled={selectedDate >= todayIST}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition disabled:opacity-40 disabled:cursor-not-allowed"
              title="Next Day"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Cards Grid: 2 Columns for Symmetrical Balance */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 sm:gap-4">
          
          {/* LEFT COLUMN: Trips Metric Section */}
          <div className="flex flex-col space-y-3">
            {/* Card 1: Total Trips */}
            <div className="w-full text-left bg-slate-50/80 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 rounded-2xl p-4 sm:p-5 shadow-xs transition">
              <div className="text-xs sm:text-sm font-bold tracking-wider uppercase text-amber-500 dark:text-amber-400">
                TOTAL TRIPS
              </div>
              <div className="text-3xl sm:text-4xl font-black font-mono text-amber-500 dark:text-amber-400 my-1">
                {dailyReport.totalTrips}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Total movements
              </div>
            </div>

            {/* Directly Below Total Trips: Card 2 (2+ Trips) & Card 3 (Inside Now) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 flex-1">
              {/* Card 2: 2+ Trips */}
              <div className="w-full text-left bg-slate-50/80 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 rounded-2xl p-3.5 sm:p-4 flex flex-col justify-between transition">
                <div className="text-[11px] sm:text-xs font-bold tracking-wider uppercase text-purple-600 dark:text-purple-400">
                  2+ TRIPS
                </div>
                <div className="text-2xl sm:text-3xl font-black font-mono text-purple-600 dark:text-purple-400 my-1">
                  {dailyReport.multiTripVehiclesCount}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Vehicles with 2+ trips
                </div>
              </div>

              {/* Card 3: Inside Now */}
              <div className="w-full text-left bg-slate-50/80 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 rounded-2xl p-3.5 sm:p-4 flex flex-col justify-between transition">
                <div className="text-[11px] sm:text-xs font-bold tracking-wider uppercase text-emerald-600 dark:text-emerald-400">
                  INSIDE NOW
                </div>
                <div className="text-2xl sm:text-3xl font-black font-mono text-emerald-600 dark:text-emerald-400 my-1">
                  {dailyReport.insideNowCount}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Currently inside facility
                </div>
              </div>
            </div>
          </div>

          {/* RIGHT COLUMN: Gate Influx & Fleet Breakdown */}
          <div className="flex flex-col space-y-3">
            {/* Card 4: IN Entries */}
            <div className="w-full text-left bg-slate-50/80 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 rounded-2xl p-4 sm:p-5 shadow-xs transition">
              <div className="text-xs sm:text-sm font-bold tracking-wider uppercase text-emerald-600 dark:text-emerald-400">
                IN ENTRIES
              </div>
              <div className="text-3xl sm:text-4xl font-black font-mono text-emerald-600 dark:text-emerald-400 my-1">
                {dailyReport.totalIn}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Checked IN
              </div>
            </div>

            {/* Directly Below IN Entries: Card 5 (Total Vehicles) & Card 6 (OUT Entries) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 flex-1">
              {/* Card 5: Total Vehicles */}
              <div className="w-full text-left bg-slate-50/80 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 rounded-2xl p-3.5 sm:p-4 flex flex-col justify-between transition">
                <div className="text-[11px] sm:text-xs font-bold tracking-wider uppercase text-slate-700 dark:text-slate-200">
                  TOTAL VEHICLES
                </div>
                <div className="text-2xl sm:text-3xl font-black font-mono text-slate-900 dark:text-white my-1">
                  {dailyReport.totalUniqueVehicles}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Unique tippers
                </div>
              </div>

              {/* Card 6: OUT Entries */}
              <div className="w-full text-left bg-slate-50/80 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 rounded-2xl p-3.5 sm:p-4 flex flex-col justify-between transition">
                <div className="text-[11px] sm:text-xs font-bold tracking-wider uppercase text-sky-600 dark:text-sky-400">
                  OUT ENTRIES
                </div>
                <div className="text-2xl sm:text-3xl font-black font-mono text-sky-600 dark:text-sky-400 my-1">
                  {dailyReport.totalOut}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Completed exit
                </div>
              </div>
            </div>
          </div>

        </div>

        {/* Card 7: PENDING OUT (Full-width spanning both columns, matching user's screenshot) */}
        <div className="w-full text-left bg-slate-50/80 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 rounded-2xl p-4 sm:p-5 shadow-xs transition">
          <div className="text-xs sm:text-sm font-bold tracking-wider uppercase text-rose-500 dark:text-rose-400">
            PENDING OUT
          </div>
          <div className="text-3xl sm:text-4xl font-black font-mono text-rose-500 dark:text-rose-400 my-1">
            {dailyReport.pendingOut}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400">
            Inside facility
          </div>
        </div>
      </section>

      {/* =========================================================================
          SECTION 2: DAILY REPORTS (Positioned Below All Seven Summary Cards)
          ========================================================================= */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 shadow-sm transition-colors">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center space-x-2">
              <span className="p-2 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                <FileText className="w-5 h-5" />
              </span>
              <h2 className="text-lg sm:text-xl font-black text-slate-900 dark:text-white tracking-wide">
                DAILY REPORTS
              </h2>
            </div>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
              Select any date to view trip statistics and download executive A4 landscape audit PDF reports.
            </p>
          </div>

          {/* Date Selector & PDF Download CTA */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-1.5 shadow-inner">
              <Calendar className="w-4 h-4 text-emerald-600 dark:text-emerald-400 mr-2" />
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="bg-transparent text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100 outline-none cursor-pointer"
              />
            </div>

            <button
              onClick={handleDownloadDailyPDF}
              disabled={isExportingPDF}
              className="flex items-center space-x-2 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs sm:text-sm font-bold shadow-md hover:shadow-lg transition-all active:scale-95 disabled:opacity-50"
            >
              <Download className="w-4 h-4" />
              <span>Download Daily Report (PDF)</span>
            </button>
          </div>
        </div>
      </section>

      {/* =========================================================================
          SECTION 2: DATE-WISE REPORT HISTORY & TRIP-WISE VEHICLE COUNT
          ========================================================================= */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 shadow-sm transition-colors">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
          <div>
            <div className="flex items-center space-x-2">
              <span className="p-2 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400">
                <History className="w-5 h-5" />
              </span>
              <h2 className="text-lg sm:text-xl font-black text-slate-900 dark:text-white tracking-wide">
                DATE-WISE REPORT HISTORY
              </h2>
            </div>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
              Explore past daily records, distinct trip distributions, and trip-by-trip audit ledger.
            </p>
          </div>

          {/* Navigation Controls: Prev / Current Display / Next */}
          <div className="flex items-center space-x-2">
            <button
              onClick={handlePrevDay}
              className="flex items-center space-x-1 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 transition"
              title="Previous Day"
            >
              <ChevronLeft className="w-4 h-4" />
              <span className="hidden sm:inline">Prev Day</span>
            </button>

            <span className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 font-mono text-xs font-bold text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700">
              {dailyReport.displayDate}
            </span>

            <button
              onClick={handleNextDay}
              disabled={selectedDate >= todayIST}
              className="flex items-center space-x-1 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 transition disabled:opacity-40 disabled:cursor-not-allowed"
              title="Next Day"
            >
              <span className="hidden sm:inline">Next Day</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Quick Date Pills: Available Historical Dates */}
        {availableDates.length > 0 && (
          <div className="mt-4 flex items-center space-x-2 overflow-x-auto pb-2 scrollbar-none">
            <span className="text-[11px] font-bold text-slate-400 uppercase shrink-0">Available:</span>
            {availableDates.slice(0, 8).map(dStr => (
              <button
                key={dStr}
                onClick={() => setSelectedDate(dStr)}
                className={`px-2.5 py-1 rounded-lg text-xs font-mono font-semibold transition shrink-0 ${
                  selectedDate === dStr
                    ? 'bg-amber-500 text-slate-950 font-bold shadow-xs'
                    : 'bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white border border-slate-200/60 dark:border-slate-700/60'
                }`}
              >
                {formatISTDisplayDate(dStr)}
              </button>
            ))}
          </div>
        )}

        {/* ── Sub-section 2.1: Trip-Wise Vehicle Count Category Table ── */}
        <div className="mt-6">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white flex items-center space-x-2">
              <TrendingUp className="w-4 h-4 text-emerald-500" />
              <span>Trip-Wise Vehicle Count (Distinct Vehicles)</span>
            </h3>
            <span className="text-[11px] text-slate-500 dark:text-slate-400 italic">
              Each vehicle counted only once in its final category
            </span>
          </div>

          {(() => {
            const totalCards = tripTiers.length + (dailyReport.tripCategories.trips8Plus > 0 ? 1 : 0);
            const lgGridCols =
              totalCards <= 1 ? 'lg:grid-cols-1' :
              totalCards === 2 ? 'lg:grid-cols-2' :
              totalCards === 3 ? 'lg:grid-cols-3' :
              totalCards === 4 ? 'lg:grid-cols-4' :
              totalCards === 5 ? 'lg:grid-cols-5' :
              totalCards === 6 ? 'lg:grid-cols-6' :
              totalCards >= 8 ? 'lg:grid-cols-8' :
              'lg:grid-cols-7';
            return (
          <div className={`grid grid-cols-2 sm:grid-cols-4 ${lgGridCols} gap-2.5 sm:gap-3`}>
            {tripTiers.map(tier => {
              const count = dailyReport.tripCategories.tierCounts?.[tier.tier] ?? (
                tier.tier === 1 ? dailyReport.tripCategories.trips1 :
                tier.tier === 2 ? dailyReport.tripCategories.trips2 :
                tier.tier === 3 ? dailyReport.tripCategories.trips3 :
                tier.tier === 4 ? dailyReport.tripCategories.trips4 :
                tier.tier === 5 ? dailyReport.tripCategories.trips5 :
                tier.tier === 6 ? dailyReport.tripCategories.trips6 :
                tier.tier === 7 ? dailyReport.tripCategories.trips7 : 0
              );
              const colorCfg = getTripColorConfig(tier.tier);
              const isSelected = selectedTripTier === tier.tier;

              return (
                <button
                  key={tier.tier}
                  type="button"
                  onClick={() => setSelectedTripTier(isSelected ? null : tier.tier)}
                  className={`p-3 rounded-xl border text-center transition-all cursor-pointer ${
                    isSelected
                      ? `${colorCfg.badge} ring-2 ring-offset-1 ring-amber-500 shadow-md scale-[1.03]`
                      : `${colorCfg.card} hover:scale-[1.02] hover:shadow-xs active:scale-95`
                  }`}
                  title={`Click to filter vehicles on ${tier.label}`}
                >
                  <div className="text-[11px] font-bold uppercase tracking-wider">{tier.label}</div>
                  <div className="text-xl sm:text-2xl font-black font-mono mt-1">
                    {count}
                  </div>
                  <div className="text-[10px] opacity-80 mt-0.5">
                    {count === 1 ? '1 vehicle' : `${count} vehicles`}
                  </div>
                </button>
              );
            })}

            {/* Overflow Card if any vehicles exceed configured max tier */}
            {dailyReport.tripCategories.trips8Plus > 0 && (
              <button
                type="button"
                onClick={() => setSelectedTripTier(selectedTripTier === 'OVERFLOW' ? null : 'OVERFLOW')}
                className={`col-span-2 sm:col-span-1 p-3 rounded-xl border text-center transition-all cursor-pointer ${
                  selectedTripTier === 'OVERFLOW'
                    ? 'bg-rose-500 text-white border-rose-600 ring-2 ring-offset-1 ring-rose-400 shadow-md scale-[1.03]'
                    : 'bg-rose-50/50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800/70 text-rose-700 dark:text-rose-300 hover:scale-[1.02] active:scale-95'
                }`}
                title="Click to filter vehicles with extended trips"
              >
                <div className="text-[11px] font-bold uppercase tracking-wider">
                  {(dailyReport.tripCategories.maxTier || 5) + 1}+ Trips
                </div>
                <div className="text-xl sm:text-2xl font-black font-mono mt-1">
                  {dailyReport.tripCategories.trips8Plus}
                </div>
                <div className="text-[10px] opacity-80 mt-0.5">Exceeding tiers</div>
              </button>
            )}
          </div>
            );
          })()}

          {/* Inline Filter Banner & Quick Plate Badges */}
          {selectedTripTier && (
            <div className="mt-3.5 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2.5 animate-fadeIn">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="flex items-center space-x-2.5">
                  <span className="p-1.5 rounded-lg bg-amber-500/10 text-amber-500 border border-amber-500/20">
                    <Truck className="w-4 h-4" />
                  </span>
                  <div>
                    <div className="text-xs font-bold text-slate-900 dark:text-white flex items-center space-x-2">
                      <span>
                        {typeof selectedTripTier === 'number'
                          ? `${selectedTripTier}${getTripOrdinal(selectedTripTier)} Trip Vehicles`
                          : 'Extended Trips Vehicles'} ({selectedTierVehicles.length} {selectedTierVehicles.length === 1 ? 'vehicle' : 'vehicles'})
                      </span>
                      <span className="px-2 py-0.5 rounded-md text-[10px] font-mono font-bold bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-200">
                        {dailyReport.displayDate}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Audit ledger vehicles that completed this exact trip milestone on {dailyReport.displayDate}.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setSelectedTripTier(null)}
                  className="px-2.5 py-1.5 rounded-lg text-xs font-bold text-slate-600 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition self-end sm:self-center"
                >
                  Clear Filter (✕)
                </button>
              </div>

              {/* Quick Vehicle Plate Badges */}
              {selectedTierVehicles.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-200/60 dark:border-slate-700/60">
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mr-1">Vehicles:</span>
                  {selectedTierVehicles.map((v, idx) => (
                    <span
                      key={v.plate_number}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-mono font-bold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 shadow-xs"
                    >
                      <span className="text-[10px] font-sans font-bold text-slate-400 dark:text-slate-500">{idx + 1}.</span>
                      <span>{v.plate_number}</span>
                    </span>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] text-slate-400 italic pt-1 border-t border-slate-200/60 dark:border-slate-700/60">
                  No vehicles recorded on this exact trip milestone on {dailyReport.displayDate}.
                </p>
              )}
            </div>
          )}
        </div>
      </section>

      {/* =========================================================================
          SECTION 3: WEEKLY REPORTS (PDF DOWNLOAD & 7-DAY BREAKDOWN)
          ========================================================================= */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 shadow-sm transition-colors">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 border-b border-slate-100 dark:border-slate-800">
          <div>
            <div className="flex items-center space-x-2">
              <span className="p-2 rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400">
                <FileSpreadsheet className="w-5 h-5" />
              </span>
              <h2 className="text-lg sm:text-xl font-black text-slate-900 dark:text-white tracking-wide">
                WEEKLY REPORTS
              </h2>
            </div>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
              Consolidated 7-day reports, daily trends, weekly trip distribution, and complete vehicle summaries.
            </p>
          </div>

          {/* Week Selector Dropdown & Download Button */}
          <div className="flex flex-wrap items-center gap-3">
            <CustomSelect
              value={selectedWeekId}
              onChange={(e) => setSelectedWeekId(e.target.value)}
              className="bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs sm:text-sm font-semibold text-slate-900 dark:text-white"
            >
              <option value="current">Current Week (Mon - Sun)</option>
              {savedWeeklySummaries.map(w => (
                <option key={w.week_id} value={w.week_id}>
                  {w.display_start || w.week_start} to {w.display_end || w.week_end} ({w.total_trips} trips)
                </option>
              ))}
            </CustomSelect>

            <button
              onClick={handleDownloadWeeklyPDF}
              disabled={isExportingPDF}
              className="flex items-center space-x-2 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs sm:text-sm font-bold shadow-md hover:shadow-lg transition-all active:scale-95 disabled:opacity-50"
            >
              <Download className="w-4 h-4" />
              <span>Download Weekly Report (PDF)</span>
            </button>
          </div>
        </div>

        {/* Weekly Header Metrics */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4 mt-5">
          <div className="bg-slate-50 dark:bg-slate-800/40 border border-slate-200/80 dark:border-slate-700/60 rounded-xl p-3.5">
            <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase">Week Range</div>
            <div className="text-sm font-bold text-slate-900 dark:text-white mt-1">
              {activeWeeklyReport.displayStart} — {activeWeeklyReport.displayEnd}
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">7-Day Audited Period</div>
          </div>

          <div className="bg-slate-50 dark:bg-slate-800/40 border border-slate-200/80 dark:border-slate-700/60 rounded-xl p-3.5">
            <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase">Unique Vehicles</div>
            <div className="text-2xl font-black text-slate-900 dark:text-white mt-1">
              {activeWeeklyReport.totalUniqueVehicles}
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">Distinct lorries active this week</div>
          </div>

          <div className="bg-slate-50 dark:bg-slate-800/40 border border-slate-200/80 dark:border-slate-700/60 rounded-xl p-3.5">
            <div className="text-[11px] font-bold text-amber-600 dark:text-amber-400 uppercase">Total Weekly Trips</div>
            <div className="text-2xl font-black text-amber-600 dark:text-amber-400 mt-1">
              {activeWeeklyReport.totalTrips}
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">Total movements completed</div>
          </div>

          <div className="bg-slate-50 dark:bg-slate-800/40 border border-slate-200/80 dark:border-slate-700/60 rounded-xl p-3.5">
            <div className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 uppercase">Multi-Trip Vehicles</div>
            <div className="text-2xl font-black text-emerald-600 dark:text-emerald-400 mt-1">
              {activeWeeklyReport.vehicleSummaries.filter(v => v.total_trips >= 2).length}
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">Vehicles with 2+ trips this week</div>
          </div>
        </div>

        {/* 7-Day Daily Breakdown Table */}
        <div className="mt-6">
          <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white mb-3 flex items-center space-x-2">
            <Calendar className="w-4 h-4 text-indigo-500" />
            <span>{activeWeeklyReport.dailyBreakdown.length}-Day Operational Breakdown</span>
          </h3>

          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-100 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300 font-bold uppercase tracking-wider text-[11px] border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2.5 px-3">Date (IST)</th>
                  <th className="py-2.5 px-3">Day</th>
                  <th className="py-2.5 px-3 text-center">Unique Vehicles</th>
                  <th className="py-2.5 px-3 text-center">Total Trips</th>
                  <th className="py-2.5 px-3 text-center">IN</th>
                  <th className="py-2.5 px-3 text-center">OUT</th>
                  <th className="py-2.5 px-3 text-center">Pending</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60 bg-white dark:bg-slate-900 font-mono">
                {activeWeeklyReport.dailyBreakdown.map(day => (
                  <tr key={day.date} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-2.5 px-3 font-semibold text-slate-900 dark:text-white">
                      {day.displayDate}
                    </td>
                    <td className="py-2.5 px-3 font-bold text-slate-500 dark:text-slate-400 font-sans">
                      {day.dayName}
                    </td>
                    <td className="py-2.5 px-3 text-center font-bold text-slate-900 dark:text-white">
                      {day.uniqueVehicles}
                    </td>
                    <td className="py-2.5 px-3 text-center font-bold text-amber-600 dark:text-amber-400">
                      {day.totalTrips}
                    </td>
                    <td className="py-2.5 px-3 text-center text-emerald-600 dark:text-emerald-400 font-bold">
                      {day.totalIn}
                    </td>
                    <td className="py-2.5 px-3 text-center text-sky-600 dark:text-sky-400 font-bold">
                      {day.totalOut}
                    </td>
                    <td className={`py-2.5 px-3 text-center font-bold ${day.pendingOut > 0 ? 'text-rose-500' : 'text-slate-400'}`}>
                      {day.pendingOut}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* =========================================================================
          SECTION 4: WEEKLY DATA STORAGE STATUS & AUTOMATIC RETENTION
          ========================================================================= */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 shadow-sm transition-colors">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-100 dark:border-slate-800">
          <div>
            <div className="flex items-center space-x-2">
              <span className="p-2 rounded-xl bg-sky-500/10 text-sky-600 dark:text-sky-400">
                <Database className="w-5 h-5" />
              </span>
              <h2 className="text-lg sm:text-xl font-black text-slate-900 dark:text-white tracking-wide">
                WEEKLY DATA STORAGE STATUS
              </h2>
            </div>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
              Non-destructive weekly summary snapshots (Monday–Saturday) on MongoDB Atlas — all movement records remain preserved.
            </p>
          </div>

          <button
            onClick={handleRunMaintenance}
            disabled={isMaintenanceRunning}
            className="flex items-center space-x-2 px-4 py-2 bg-slate-800 hover:bg-slate-700 dark:bg-slate-700 dark:hover:bg-slate-600 text-white rounded-xl text-xs sm:text-sm font-bold shadow transition active:scale-95 disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${isMaintenanceRunning ? 'animate-spin' : ''}`} />
            <span>{isMaintenanceRunning ? 'Syncing Summaries...' : 'Sync Weekly Summaries'}</span>
          </button>
        </div>

        {/* Maintenance Message Banner */}
        {maintenanceMessage && (
          <div className={`mt-4 p-3 rounded-xl text-xs font-semibold flex items-center space-x-2 ${
            maintenanceMessage.type === 'success'
              ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30'
              : 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/30'
          }`}>
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{maintenanceMessage.text}</span>
          </div>
        )}

        {/* Storage Metrics Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4 mt-5">
          {/* Metric 1: Total Movements in DB */}
          <div className="bg-slate-50 dark:bg-slate-800/40 border border-slate-200/80 dark:border-slate-700/60 rounded-xl p-3.5">
            <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase">Live Records in DB</div>
            <div className="text-2xl font-black text-slate-900 dark:text-white mt-1">
              {storageStatus ? storageStatus.totalMovements : movements.length}
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">Movements in MongoDB</div>
          </div>

          {/* Metric 2: Protected Pending OUT */}
          <div className="bg-slate-50 dark:bg-slate-800/40 border border-emerald-500/30 dark:border-emerald-500/30 rounded-xl p-3.5">
            <div className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 uppercase flex items-center space-x-1">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Protected Pending OUT</span>
            </div>
            <div className="text-2xl font-black text-emerald-600 dark:text-emerald-400 mt-1">
              {storageStatus ? storageStatus.pendingOutCount : 0}
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">NEVER deleted by retention</div>
          </div>

          {/* Metric 3: Permanent Weekly Archives */}
          <div className="bg-slate-50 dark:bg-slate-800/40 border border-slate-200/80 dark:border-slate-700/60 rounded-xl p-3.5">
            <div className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 uppercase">Weekly Summaries</div>
            <div className="text-2xl font-black text-indigo-600 dark:text-indigo-400 mt-1">
              {storageStatus ? storageStatus.archivedWeeksCount : savedWeeklySummaries.length}
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">Preserved permanently</div>
          </div>

          {/* Metric 4: Retention Policy */}
          <div className="bg-slate-50 dark:bg-slate-800/40 border border-slate-200/80 dark:border-slate-700/60 rounded-xl p-3.5">
            <div className="text-[11px] font-bold text-sky-600 dark:text-sky-400 uppercase">Retention Policy</div>
            <div className="text-sm font-black text-sky-600 dark:text-sky-400 mt-1 flex items-center space-x-1">
              <Clock className="w-4 h-4" />
              <span>7-Day Cycle (IST)</span>
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">Auto-archival + cleanup</div>
          </div>
        </div>

        {/* Detailed Safety Rules and System Info Box */}
        <div className="mt-5 p-4 rounded-xl bg-slate-50 dark:bg-slate-800/30 border border-slate-200 dark:border-slate-800 space-y-2 text-xs text-slate-600 dark:text-slate-400">
          <div className="font-bold text-slate-900 dark:text-slate-200 flex items-center space-x-1.5">
            <ShieldCheck className="w-4 h-4 text-emerald-500" />
            <span>Strict Retention & Deletion Safety Rules:</span>
          </div>
          <ul className="list-disc list-inside space-y-1 pl-1">
            <li><strong className="text-slate-800 dark:text-slate-300">Pending OUT Protection:</strong> Any vehicle currently inside the gate is protected indefinitely and is never deleted.</li>
            <li><strong className="text-slate-800 dark:text-slate-300">Summary Before Deletion:</strong> 7-day expired records are only recycled after the corresponding weekly summary report is successfully saved in the cloud database.</li>
            <li><strong className="text-slate-800 dark:text-slate-300">Permanent Historical Access:</strong> Archived weekly reports and summaries remain permanently accessible for admin download anytime.</li>
            <li><strong className="text-slate-800 dark:text-slate-300">Server-Side Scheduled Engine:</strong> Background maintenance executes automatically every hour on the server without relying on browser timers.</li>
          </ul>
        </div>
      </section>

    </div>
  );
};
