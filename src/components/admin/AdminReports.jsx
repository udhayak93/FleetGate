// src/components/admin/AdminReports.jsx
import React, { useState, useMemo } from 'react';
import { format, subDays, startOfMonth } from 'date-fns';
import { TipperTruckIcon } from '../common/TipperTruckIcon';
import { exportMovementsToCSV } from '../../utils/csvExport';
import { generateAdminCustomReportPDF } from '../../utils/adminPdfExport';
import { logAuditEvent } from '../../utils/auditLogger';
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

export const AdminReports = ({ movements = [], teams = [] }) => {
  const [rangePreset, setRangePreset] = useState('TODAY');
  const [customStartDate, setCustomStartDate] = useState('');
  const [customEndDate, setCustomEndDate] = useState('');
  const [teamFilter, setTeamFilter] = useState('ALL');

  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 20;

  // IST Date String for Today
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

  // Filtered movements for reports
  const reportMovements = useMemo(() => {
    let list = movements;

    if (rangePreset === 'TODAY') {
      list = list.filter(m => getMovementISTDate(m) === todayIST);
    } else if (rangePreset === 'YESTERDAY') {
      list = list.filter(m => getMovementISTDate(m) === yesterdayIST);
    } else if (rangePreset === '7_DAYS') {
      const start = format(subDays(new Date(), 7), 'yyyy-MM-dd');
      list = list.filter(m => {
        const d = getMovementISTDate(m);
        return d >= start && d <= todayIST;
      });
    } else if (rangePreset === '30_DAYS') {
      const start = format(subDays(new Date(), 30), 'yyyy-MM-dd');
      list = list.filter(m => {
        const d = getMovementISTDate(m);
        return d >= start && d <= todayIST;
      });
    } else if (rangePreset === 'THIS_MONTH') {
      const start = format(startOfMonth(new Date()), 'yyyy-MM-dd');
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

    return [...list].sort((a, b) => new Date(b.entry_time || 0) - new Date(a.entry_time || 0));
  }, [movements, rangePreset, customStartDate, customEndDate, teamFilter, todayIST, yesterdayIST]);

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
      const p = (m.plate_number || '').toUpperCase().replace(/\s+/g, '');
      if (p) {
        uniquePlates.add(p);
        tripsMap[p] = (tripsMap[p] || 0) + 1;
      }
      if (m.entry_time) inCount++;
      if (m.exit_time || m.status === 'OUT') outCount++;
      if (m.is_active_inside && m.status === 'IN') {
        insideNow++;
        pendingOut++;
      }
      if (m.entry_time && (m.exit_time || m.status === 'OUT')) {
        completed++;
      }
    });

    const multiTripCount = Object.values(tripsMap).filter(c => c >= 2).length;

    return {
      uniqueVehicles: uniquePlates.size,
      totalTrips: reportMovements.length,
      inEntries: inCount,
      outEntries: outCount,
      insideNow,
      pendingOut,
      completedVisits: completed,
      multiTripVehicles: multiTripCount
    };
  }, [reportMovements]);

  // Overall unique vehicle count across all dates (for PDF header if needed)
  const totalRegisteredAllTime = useMemo(() => {
    const s = new Set();
    movements.forEach(m => {
      const p = (m.plate_number || '').toUpperCase().replace(/\s+/g, '');
      if (p) s.add(p);
    });
    return s.size;
  }, [movements]);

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

  const handleExportPDF = () => {
    generateAdminCustomReportPDF({
      title: 'GATE OPERATIONS & VEHICLE MOVEMENT AUDIT REPORT',
      dateRangeStr: rangeDisplayStr,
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

  return (
    <div className="space-y-6 animate-fadeIn">
      
      {/* ── TOP HEADER & ACTIONS ── */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-black text-slate-900 dark:text-white flex items-center space-x-2">
            <FileSpreadsheet className="w-5 h-5 text-amber-500" />
            <span>Reports, Analytics & Official Export</span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Generate and export certified gate records for audits, billing, and logistics compliance.
          </p>
        </div>

        <div className="flex items-center space-x-2 self-start lg:self-auto">
          <button
            type="button"
            onClick={handleExportCSV}
            className="flex items-center space-x-1.5 px-3.5 py-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-xl font-bold text-xs border border-slate-200 dark:border-slate-700 transition cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export to Excel / CSV</span>
          </button>

          <button
            type="button"
            onClick={handleExportPDF}
            className="flex items-center space-x-1.5 px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-xl font-black text-xs shadow-md transition cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Generate A4 PDF Report</span>
          </button>
        </div>
      </div>

      {/* ── DATE RANGE & FILTERS TOOLBAR ── */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs space-y-3">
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
                    ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-black shadow-sm'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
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
              className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-semibold"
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
              className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-semibold"
            />
          </div>
        </div>
      </div>

      {/* ── REPORT SUMMARY METRICS CARDS ── */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs">
          <div className="text-[10px] uppercase font-black text-slate-400">Unique Vehicles</div>
          <div className="text-2xl font-black font-mono text-emerald-600 dark:text-emerald-400 mt-1">
            {reportStats.uniqueVehicles}
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">Distinct lorries in period</div>
        </div>

        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs">
          <div className="text-[10px] uppercase font-black text-slate-400">Total Trips</div>
          <div className="text-2xl font-black font-mono text-blue-600 dark:text-blue-400 mt-1">
            {reportStats.totalTrips}
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">Total gate transits</div>
        </div>

        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs">
          <div className="text-[10px] uppercase font-black text-slate-400">2+ Trips Vehicles</div>
          <div className="text-2xl font-black font-mono text-purple-600 dark:text-purple-400 mt-1">
            {reportStats.multiTripVehicles}
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">High frequency carriers</div>
        </div>

        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs">
          <div className="text-[10px] uppercase font-black text-slate-400">Completed Visits</div>
          <div className="text-2xl font-black font-mono text-teal-600 dark:text-teal-400 mt-1">
            {reportStats.completedVisits}
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">Full round-trip closures</div>
        </div>
      </div>

      {/* ── PREVIEW TABLE ── */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-xs">
        <div className="p-3.5 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h3 className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-300">
            Report Data Preview ({reportMovements.length} Records) — {rangeDisplayStr}
          </h3>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm border-collapse">
            <thead className="bg-slate-100/95 dark:bg-slate-950/95 text-slate-600 dark:text-slate-400 font-bold uppercase text-[11px] tracking-wider border-b border-slate-200 dark:border-slate-800">
              <tr>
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
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-medium">
              {paginatedMovements.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-slate-400 text-xs">
                    No movement records found for this period.
                  </td>
                </tr>
              ) : (
                paginatedMovements.map((mov, idx) => {
                  const inTimeFormatted = mov.entry_time ? format(new Date(mov.entry_time), 'dd MMM, hh:mm a') : '-';
                  const outTimeFormatted = mov.exit_time ? format(new Date(mov.exit_time), 'dd MMM, hh:mm a') : 'Pending';
                  
                  let duration = '-';
                  if (mov.entry_time) {
                    const s = new Date(mov.entry_time).getTime();
                    const e = mov.exit_time ? new Date(mov.exit_time).getTime() : Date.now();
                    const diffM = Math.floor((e - s) / (1000 * 60));
                    duration = `${Math.floor(diffM / 60)}h ${diffM % 60}m`;
                  }

                  const tripNum = mov.trip_number || mov.visit_number || ((currentPage - 1) * pageSize + idx + 1);

                  return (
                    <tr key={mov.id || idx} className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition">
                      <td className="py-3 px-4 font-mono font-bold text-slate-700 dark:text-slate-300">
                        #{tripNum}
                      </td>
                      <td className="py-3 px-4 font-mono font-bold text-slate-900 dark:text-white">
                        {mov.plate_number}
                      </td>
                      <td className="py-3 px-4">
                        {(() => {
                          const isOut = mov.exit_time || mov.status === 'OUT';
                          let t = mov.team_name || mov.team;
                          if (t && t.includes(':')) {
                            t = t.split(':')[0].trim();
                          }
                          if (isOut && (t === 'Team 1' || !t)) {
                            return (
                              <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                                Trip Count Details
                              </span>
                            );
                          }
                          return t || 'Team 1';
                        })()}
                      </td>
                      <td className="py-3 px-4 text-slate-600 dark:text-slate-400">
                        {inTimeFormatted}
                      </td>
                      <td className="py-3 px-4 text-slate-600 dark:text-slate-400">
                        {outTimeFormatted}
                      </td>
                      <td className="py-3 px-4 font-mono">
                        {duration}
                      </td>
                      <td className="py-3 px-4">
                        {mov.exit_time || mov.status === 'OUT' ? (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400">
                            Completed
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300">
                            In Yard
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-slate-500 max-w-xs truncate">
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
        <div className="p-3.5 bg-slate-50 dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500">
          <div>
            Showing {(currentPage - 1) * pageSize + 1} to {Math.min(currentPage * pageSize, reportMovements.length)} of {reportMovements.length} records
          </div>
          <div className="flex items-center space-x-1">
            <button
              onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
              disabled={currentPage === 1}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="font-mono font-bold px-2 text-slate-800 dark:text-slate-200">
              {currentPage} / {totalPages}
            </span>
            <button
              onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
              disabled={currentPage === totalPages}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>

      </div>

    </div>
  );
};
