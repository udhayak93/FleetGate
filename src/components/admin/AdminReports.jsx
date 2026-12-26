// src/components/admin/AdminReports.jsx
import React, { useState, useMemo, useRef } from 'react';
import { TipperTruckIcon } from '../common/TipperTruckIcon';
import { exportMovementsToCSV } from '../../utils/csvExport';
import { generateAdminCustomReportPDF } from '../../utils/adminPdfExport';
import { logAuditEvent } from '../../utils/auditLogger';
import { AnimatedNumber, useDashboardMotion, useTableRowReveal, useViewTransition } from '../../utils/gsapMotion';
import { 
  FileSpreadsheet, 
  Download, 
  Calendar, 
  Clock, 
  ArrowDownLeft, 
  ArrowUpRight, 
  CheckCircle2, 
  AlertTriangle, 
  RotateCcw,
  Printer,
  ChevronLeft,
  ChevronRight
} from 'lucide-react';

import { buildGlobalFirstEntrySiteMap, countGlobalScopedUniqueVehicles, getISTDateString } from '../../utils/reportCalculator';
import { ALL_SITES } from '../../utils/siteTheme';
import { useLorryData } from '../../context/LorryDataContext';
import { TripWiseVehicleReportSection } from '../common/TripWiseVehicleReportSection';

function getReportMovementISTDate(m) {
  if (m?._istDate) return m._istDate;
  const time = m?.entry_time || m?.in_time || m?.created_at;
  return time ? getISTDateString(time) : '';
}

export const AdminReports = ({
  movements = [],
  allHistoricalMovements = null,
  teams = [],
  locationFilter = 'ALL',
  siteLocations: siteLocationsProp = null,
  siteLabel = 'All Sites'
}) => {
  const [rangePreset, setRangePreset] = useState('TODAY');
  const [customStartDate, setCustomStartDate] = useState('');
  const [customEndDate, setCustomEndDate] = useState('');
  const [teamFilter, setTeamFilter] = useState('ALL');

  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 20;

  // Reactive IST Date Strings synced across midnight rollover
  const { todayIST, yesterdayIST, siteLocations: ctxSiteLocations = ALL_SITES } = useLorryData();
  const effectiveSiteLocations = siteLocationsProp || ctxSiteLocations;
  const tripWiseSourceMovements = allHistoricalMovements && allHistoricalMovements.length > 0
    ? allHistoricalMovements
    : movements;

  const getMovementISTDate = getReportMovementISTDate;

  // Filtered movements for reports
  const reportMovements = useMemo(() => {
    let list = movements;

    if (rangePreset === 'TODAY') {
      list = list.filter(m => getMovementISTDate(m) === todayIST);
    } else if (rangePreset === 'YESTERDAY') {
      list = list.filter(m => getMovementISTDate(m) === yesterdayIST);
    } else if (rangePreset === '7_DAYS') {
      const start = getISTDateString(Date.now() - 7 * 86400000);
      list = list.filter(m => {
        const d = getMovementISTDate(m);
        return d >= start && d <= todayIST;
      });
    } else if (rangePreset === '30_DAYS') {
      const start = getISTDateString(Date.now() - 30 * 86400000);
      list = list.filter(m => {
        const d = getMovementISTDate(m);
        return d >= start && d <= todayIST;
      });
    } else if (rangePreset === 'THIS_MONTH') {
      const start = `${todayIST.slice(0, 7)}-01`;
      list = list.filter(m => {
        const d = getMovementISTDate(m);
        return d >= start && d <= todayIST;
      });
    } else if (rangePreset === 'CUSTOM' && customStartDate && customEndDate) {
      list = list.filter(m => {
        const d = getMovementISTDate(m);
        return d >= customStartDate && d <= customEndDate;
      });
    }

    if (teamFilter !== 'ALL') {
      list = list.filter(m => (m.team_name || m.team) === teamFilter);
    }

    return [...list].sort((a, b) => {
      const ta = a.entry_time || a.in_time || '';
      const tb = b.entry_time || b.in_time || '';
      return tb > ta ? 1 : (tb < ta ? -1 : 0);
    });
  }, [movements, rangePreset, customStartDate, customEndDate, teamFilter, todayIST, yesterdayIST]);

  const globalFirstSiteMap = useMemo(
    () => buildGlobalFirstEntrySiteMap(tripWiseSourceMovements),
    [tripWiseSourceMovements]
  );

  // Summary Metrics for this Report
  const reportStats = useMemo(() => {
    const uniquePlates = new Set();
    let inCount = 0;
    let outCount = 0;
    let insideNow = 0;
    let pendingOut = 0;
    let completed = 0;
    const tripsMap = {};

    reportMovements.forEach(m => {
      const p = (m.plate_number || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (p) {
        uniquePlates.add(p);
        tripsMap[p] = (tripsMap[p] || 0) + 1;
      }
      if (m.entry_time) inCount++;
      if (m.exit_time || m.status === 'OUT') outCount++;
      if (m.is_active_inside && m.status === 'IN') {
        pendingOut++;
        if (getMovementISTDate(m) === todayIST) {
          insideNow++;
        }
      }
      if (m.entry_time && (m.exit_time || m.status === 'OUT')) {
        completed++;
      }
    });

    const multiTripCount = Object.values(tripsMap).filter(c => c >= 2).length;
    const uniqueVehicles = countGlobalScopedUniqueVehicles(reportMovements, locationFilter, globalFirstSiteMap);

    return {
      uniqueVehicles,
      totalTrips: reportMovements.length,
      inEntries: inCount,
      outEntries: outCount,
      insideNow,
      pendingOut,
      completedVisits: completed,
      multiTripVehicles: multiTripCount
    };
  }, [reportMovements, locationFilter, globalFirstSiteMap, todayIST]);

  // Overall unique vehicle count across all dates (for PDF header if needed)
  const totalRegisteredAllTime = useMemo(
    () => countGlobalScopedUniqueVehicles(reportMovements, locationFilter, globalFirstSiteMap),
    [reportMovements, locationFilter, globalFirstSiteMap]
  );

  // Date range display string
  const rangeDisplayStr = useMemo(() => {
    if (rangePreset === 'TODAY') return `Today (${todayIST})`;
    if (rangePreset === 'YESTERDAY') return `Yesterday (${yesterdayIST})`;
    if (rangePreset === '7_DAYS') return 'Last 7 Days';
    if (rangePreset === '30_DAYS') return 'Last 30 Days';
    if (rangePreset === 'THIS_MONTH') return 'This Month';
    if (rangePreset === 'ALL') return 'All Historical Dates';
    if (rangePreset === 'CUSTOM') return `${customStartDate || 'Start'} to ${customEndDate || 'End'}`;
    return todayIST;
  }, [rangePreset, todayIST, yesterdayIST, customStartDate, customEndDate]);

  // Export handlers
  const handleExportCSV = () => {
    exportMovementsToCSV(reportMovements, `FleetGate_Report_${rangePreset}`);
    logAuditEvent({
      action: 'REPORT_EXPORTED_CSV',
      target: rangeDisplayStr,
      details: `Admin exported ${reportMovements.length} records to CSV.`
    });
  };

  const handleExportPDF = async () => {
    await generateAdminCustomReportPDF({
      title: `GATE OPERATIONS & VEHICLE MOVEMENT AUDIT REPORT (${siteLabel})`,
      dateRangeStr: `${rangeDisplayStr} · ${siteLabel}`,
      stats: {
        totalRegisteredVehicles: totalRegisteredAllTime,
        ...reportStats
      },
      movements: reportMovements
    });
    logAuditEvent({
      action: 'REPORT_EXPORTED_PDF',
      target: rangeDisplayStr,
      details: `Admin exported ${reportMovements.length} records to PDF.`
    });
  };

  // Pagination
  const totalPages = Math.ceil(reportMovements.length / pageSize) || 1;
  const paginatedMovements = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return reportMovements.slice(start, start + pageSize);
  }, [reportMovements, currentPage, pageSize]);

  const reportsRootRef = useRef(null);
  const previewTableRef = useRef(null);
  const previewTbodyRef = useRef(null);
  useDashboardMotion(reportsRootRef, []);
  useViewTransition(previewTableRef, `${rangePreset}_${teamFilter}_${customStartDate}_${customEndDate}`);
  useTableRowReveal(previewTbodyRef, `${rangePreset}_${teamFilter}_${customStartDate}_${customEndDate}_${currentPage}`);

  return (
    <div ref={reportsRootRef} className="space-y-6">
      
      {/* ── TOP HEADER & ACTIONS ── */}
      <div data-gsap-enter className="bg-white dark:bg-[#131C31] border border-slate-200/90 dark:border-[#24324D] rounded-2xl p-4 sm:p-5 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-black text-slate-900 dark:text-white flex items-center space-x-2">
            <FileSpreadsheet className="w-5 h-5 text-[#6555D9]" />
            <span>Reports, Analytics & Official Export</span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Generate and export certified gate records for audits, billing, and logistics compliance.
          </p>
        </div>

        <div className="flex items-center space-x-2 self-start lg:self-auto">
          <button
            type="button"
            data-gsap-btn
            onClick={handleExportCSV}
            className="flex items-center space-x-1.5 px-3.5 py-2 bg-[#3478E5] hover:bg-[#2968CC] text-white rounded-xl font-bold text-xs shadow-sm transition cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export to Excel / CSV</span>
          </button>

          <button
            type="button"
            data-gsap-btn
            onClick={handleExportPDF}
            className="flex items-center space-x-1.5 px-4 py-2 bg-[#F07835] hover:bg-[#DC6624] text-white rounded-xl font-black text-xs shadow-md shadow-[#F07835]/20 transition cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Generate A4 PDF Report</span>
          </button>
        </div>
      </div>

      {/* ── DATE RANGE & FILTERS TOOLBAR ── */}
      <div className="bg-white dark:bg-[#131C31] border border-slate-200/90 dark:border-[#24324D] rounded-2xl p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[10px] uppercase font-bold text-slate-400 mr-1">Period:</span>
            {[
              { id: 'TODAY', label: 'Today' },
              { id: 'YESTERDAY', label: 'Yesterday' },
              { id: '7_DAYS', label: 'Last 7 Days' },
              { id: '30_DAYS', label: 'Last 30 Days' },
              { id: 'THIS_MONTH', label: 'This Month' },
              { id: 'ALL', label: 'All Dates' }
            ].map(p => (
              <button
                key={p.id}
                type="button"
                onClick={() => { setRangePreset(p.id); setCurrentPage(1); }}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                  rangePreset === p.id
                    ? 'bg-[#6555D9] text-white font-black shadow-sm shadow-[#6555D9]/25'
                    : 'bg-slate-100 dark:bg-[#1B2640] text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-[#24324D]'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {/* Custom Date Range Picker */}
          <div className="flex items-center space-x-2 text-xs">
            <span className="text-[10px] uppercase font-bold text-slate-400">Custom Range:</span>
            <input
              type="date"
              value={customStartDate}
              onChange={(e) => {
                setCustomStartDate(e.target.value);
                setRangePreset('CUSTOM');
                setCurrentPage(1);
              }}
              className="px-2 py-1 rounded-lg border border-slate-200 dark:border-[#24324D] bg-slate-50 dark:bg-[#1B2640] text-slate-800 dark:text-white font-semibold"
            />
            <span className="text-slate-400">to</span>
            <input
              type="date"
              value={customEndDate}
              onChange={(e) => {
                setCustomEndDate(e.target.value);
                setRangePreset('CUSTOM');
                setCurrentPage(1);
              }}
              className="px-2 py-1 rounded-lg border border-slate-200 dark:border-[#24324D] bg-slate-50 dark:bg-[#1B2640] text-slate-800 dark:text-white font-semibold"
            />
          </div>
        </div>
      </div>

      {/* ── REPORT SUMMARY METRICS CARDS ── */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div data-gsap-kpi data-gsap-card className="p-4 rounded-2xl bg-gradient-to-br from-[#6555D9]/10 via-white to-white dark:from-[#6555D9]/18 dark:via-[#131C31] dark:to-[#131C31] border border-[#6555D9]/25 dark:border-[#6555D9]/35 shadow-xs">
          <div className="text-[10px] uppercase font-black text-[#6555D9] dark:text-[#A599FF]">Unique Vehicles</div>
          <div className="text-2xl font-black font-mono text-slate-900 dark:text-white mt-1">
            <AnimatedNumber value={reportStats.uniqueVehicles} />
          </div>
          <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">Distinct lorries in period</div>
        </div>

        <div data-gsap-kpi data-gsap-card className="p-4 rounded-2xl bg-gradient-to-br from-[#3478E5]/10 via-white to-white dark:from-[#3478E5]/18 dark:via-[#131C31] dark:to-[#131C31] border border-[#3478E5]/25 dark:border-[#3478E5]/35 shadow-xs">
          <div className="text-[10px] uppercase font-black text-[#235FC2] dark:text-[#7AB0FF]">Total Trips</div>
          <div className="text-2xl font-black font-mono text-slate-900 dark:text-white mt-1">
            <AnimatedNumber value={reportStats.totalTrips} />
          </div>
          <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">Total gate transits</div>
        </div>

        <div data-gsap-kpi data-gsap-card className="p-4 rounded-2xl bg-gradient-to-br from-[#B44BC2]/10 via-white to-white dark:from-[#B44BC2]/18 dark:via-[#131C31] dark:to-[#131C31] border border-[#B44BC2]/25 dark:border-[#B44BC2]/35 shadow-xs">
          <div className="text-[10px] uppercase font-black text-[#9636A3] dark:text-[#DC84E8]">2+ Trips Vehicles</div>
          <div className="text-2xl font-black font-mono text-slate-900 dark:text-white mt-1">
            <AnimatedNumber value={reportStats.multiTripVehicles} />
          </div>
          <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">High frequency carriers</div>
        </div>

        <div data-gsap-kpi data-gsap-card className="p-4 rounded-2xl bg-gradient-to-br from-[#35A66F]/10 via-white to-white dark:from-[#35A66F]/18 dark:via-[#131C31] dark:to-[#131C31] border border-[#35A66F]/25 dark:border-[#35A66F]/35 shadow-xs">
          <div className="text-[10px] uppercase font-black text-[#227D51] dark:text-[#5EE0A0]">Completed Visits</div>
          <div className="text-2xl font-black font-mono text-slate-900 dark:text-white mt-1">
            <AnimatedNumber value={reportStats.completedVisits} />
          </div>
          <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">Full round-trip closures</div>
        </div>
      </div>

      {/* ── PREVIEW TABLE ── */}
      <div ref={previewTableRef} data-gsap-reveal className="bg-white dark:bg-[#131C31] border border-slate-200/90 dark:border-[#24324D] rounded-2xl overflow-hidden shadow-xs">
        <div className="p-3.5 bg-slate-50 dark:bg-[#0F172A] border-b border-slate-200 dark:border-[#24324D] flex items-center justify-between">
          <h3 className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-300">
            Report Data Preview ({reportMovements.length} Records) — {rangeDisplayStr}
          </h3>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm border-collapse">
            <thead className="bg-gradient-to-r from-[#6555D9] to-[#3478E5] text-white font-bold uppercase text-[11px] tracking-wider">
              <tr>
                <th className="py-3 px-2.5 w-12 text-center">S.No</th>
                <th className="py-3 px-4">Trip</th>
                <th className="py-3 px-4">Vehicle Plate</th>
                <th className="py-3 px-4">Duty Team</th>
                <th className="py-3 px-4">IN Time</th>
                <th className="py-3 px-4">OUT Time</th>
                <th className="py-3 px-4">Duration</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Remarks</th>
              </tr>
            </thead>
            <tbody ref={previewTbodyRef} className="divide-y divide-slate-100 dark:divide-[#24324D]/70 font-medium">
              {paginatedMovements.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-12 text-center text-slate-400 text-xs">
                    No movement records found for this period.
                  </td>
                </tr>
              ) : (
                paginatedMovements.map((mov, idx) => {
                  const serialNumber = reportMovements.length - ((currentPage - 1) * pageSize + idx);
                  const inTimeFormatted = mov.entry_time ? format(new Date(mov.entry_time), 'dd MMM, hh:mm a') : '-';
                  const outTimeFormatted = mov.exit_time ? format(new Date(mov.exit_time), 'dd MMM, hh:mm a') : 'Pending';
                  
                  let duration = '-';
                  if (mov.entry_time) {
                    const s = new Date(mov.entry_time).getTime();
                    const e = mov.exit_time ? new Date(mov.exit_time).getTime() : Date.now();
                    const diffM = Math.floor((e - s) / (1000 * 60));
                    duration = `${Math.floor(diffM / 60)}h ${diffM % 60}m`;
                  }

                  const tripNum = mov.trip_number || mov.visit_number || 1;

                  return (
                    <tr key={mov.id || idx} className="hover:bg-slate-50 dark:hover:bg-[#1B2640]/80 transition">
                      <td className="py-3 px-2.5 text-center font-mono text-xs font-bold text-slate-500 dark:text-slate-400">
                        {serialNumber}
                      </td>
                      <td className="py-3 px-4 font-mono font-bold text-[#6555D9] dark:text-[#A599FF]">
                        #{tripNum}
                      </td>
                      <td className="py-3 px-4 font-mono font-bold text-slate-900 dark:text-white">
                        {mov.plate_number}
                      </td>
                      <td className="py-3 px-4 text-slate-700 dark:text-slate-300">
                        {mov.team_name || mov.team || 'Team 1'}
                      </td>
                      <td className="py-3 px-4 text-[#D15B1B] dark:text-[#FF9B62] font-mono">
                        {inTimeFormatted}
                      </td>
                      <td className="py-3 px-4 text-[#235FC2] dark:text-[#7AB0FF] font-mono">
                        {outTimeFormatted}
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-700 dark:text-slate-300">
                        {duration}
                      </td>
                      <td className="py-3 px-4">
                        {mov.exit_time || mov.status === 'OUT' ? (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-[#35A66F]/15 text-[#227D51] dark:text-[#5EE0A0] border border-[#35A66F]/25">
                            Completed
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-[#12A89A]/15 text-[#0E8378] dark:text-[#4AE0D2] border border-[#12A89A]/25">
                            In Yard
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-slate-500 dark:text-slate-400 max-w-xs truncate">
                        {mov.remarks || mov.entry_notes || '-'}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Bar */}
        <div className="p-3.5 bg-slate-50 dark:bg-[#0F172A] border-t border-slate-200 dark:border-[#24324D] flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
          <div>
            Showing {(currentPage - 1) * pageSize + 1} to {Math.min(currentPage * pageSize, reportMovements.length)} of {reportMovements.length} records
          </div>
          <div className="flex items-center space-x-1">
            <button
              onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
              disabled={currentPage === 1}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-[#24324D] hover:bg-slate-100 dark:hover:bg-[#1B2640] disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="font-mono font-bold px-2.5 py-1 rounded-lg bg-[#6555D9]/15 text-[#6555D9] dark:text-[#A599FF]">
              {currentPage} / {totalPages}
            </span>
            <button
              onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
              disabled={currentPage === totalPages}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-[#24324D] hover:bg-slate-100 dark:hover:bg-[#1B2640] disabled:opacity-40 cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>

      </div>

      {/* ── TRIP-WISE VEHICLE COUNT REPORT & PDF EXPORT ── */}
      <TripWiseVehicleReportSection
        movements={tripWiseSourceMovements}
        todayIST={todayIST}
        yesterdayIST={yesterdayIST}
        siteLocations={effectiveSiteLocations}
        canAccessAllSites={true}
        initialSiteFilter={locationFilter || 'ALL'}
      />

    </div>
  );
};
