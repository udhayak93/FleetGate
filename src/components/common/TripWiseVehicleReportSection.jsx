import React, { useState, useMemo, useEffect, useRef } from 'react';
import { Download, Calendar, MapPin, Search, Truck, TrendingUp, ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import { calculateTripWiseVehicleReport, formatISTDisplayDate, getISTDateString } from '../../utils/reportCalculator';
import { generateTripWiseVehiclePDF } from '../../utils/pdfGenerator';
import { AnimatedNumber, useDashboardMotion, useTableRowReveal, useViewTransition } from '../../utils/gsapMotion';
import { ALL_SITES, getSitePillActiveClass } from '../../utils/siteTheme';

/**
 * Reusable Trip-Wise Vehicle Count Report & PDF Download section.
 * - Counts every valid IN entry (including same-day repeat trips & cross-site transits).
 * - Deduplicates combined Site A + Site B records without modifying or touching database rows.
 * - Paginated in memory for zero dashboard lag even across thousands of historical records.
 */
export const TripWiseVehicleReportSection = ({
  movements = [],
  globalMovements = null,
  globalFirstSiteMap = null,
  todayIST = '',
  yesterdayIST = '',
  siteLocations = ALL_SITES,
  allowedSites = null,
  canAccessAllSites = true,
  initialSiteFilter = 'ALL'
}) => {
  const safeToday = todayIST || getISTDateString(new Date());
  const safeYesterday = yesterdayIST || getISTDateString(Date.now() - 86400000);

  const permittedSites = useMemo(() => {
    const base = Array.isArray(siteLocations) && siteLocations.length > 0 ? siteLocations : ALL_SITES;
    if (Array.isArray(allowedSites) && allowedSites.length > 0) {
      const filtered = base.filter(s => allowedSites.includes(s));
      return filtered.length > 0 ? filtered : allowedSites;
    }
    return base;
  }, [siteLocations, allowedSites]);

  const [siteFilter, setSiteFilter] = useState(() => {
    if (initialSiteFilter && initialSiteFilter !== 'ALL' && permittedSites.includes(initialSiteFilter)) {
      return initialSiteFilter;
    }
    return canAccessAllSites ? 'ALL' : (permittedSites[0] || 'Site A');
  });

  useEffect(() => {
    if (initialSiteFilter === 'ALL' && canAccessAllSites) {
      setSiteFilter('ALL');
      setCurrentPage(1);
    } else if (initialSiteFilter && permittedSites.includes(initialSiteFilter)) {
      setSiteFilter(initialSiteFilter);
      setCurrentPage(1);
    }
  }, [initialSiteFilter, canAccessAllSites, permittedSites]);

  useEffect(() => {
    if (siteFilter === 'ALL' && !canAccessAllSites) {
      setSiteFilter(permittedSites[0] || 'Site A');
    } else if (siteFilter !== 'ALL' && !permittedSites.includes(siteFilter)) {
      setSiteFilter(canAccessAllSites ? 'ALL' : (permittedSites[0] || 'Site A'));
    }
  }, [canAccessAllSites, permittedSites, siteFilter]);

  const [rangePreset, setRangePreset] = useState('TODAY'); // TODAY | YESTERDAY | 7_DAYS | 30_DAYS | THIS_MONTH | ALL | CUSTOM
  const [customStartDate, setCustomStartDate] = useState(safeToday);
  const [customEndDate, setCustomEndDate] = useState(safeToday);
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [isExportingPDF, setIsExportingPDF] = useState(false);
  const sectionRef = useRef(null);
  const tableWrapRef = useRef(null);
  const tbodyRef = useRef(null);

  const pageSize = 20;

  const { startDate, endDate, dateRangeLabel } = useMemo(() => {
    if (rangePreset === 'TODAY') {
      return {
        startDate: safeToday,
        endDate: safeToday,
        dateRangeLabel: `Today (${formatISTDisplayDate(safeToday)})`
      };
    }
    if (rangePreset === 'YESTERDAY') {
      return {
        startDate: safeYesterday,
        endDate: safeYesterday,
        dateRangeLabel: `Yesterday (${formatISTDisplayDate(safeYesterday)})`
      };
    }
    if (rangePreset === '7_DAYS') {
      const start = getISTDateString(Date.now() - 6 * 86400000);
      return {
        startDate: start,
        endDate: safeToday,
        dateRangeLabel: `${formatISTDisplayDate(start)} to ${formatISTDisplayDate(safeToday)}`
      };
    }
    if (rangePreset === '30_DAYS') {
      const start = getISTDateString(Date.now() - 29 * 86400000);
      return {
        startDate: start,
        endDate: safeToday,
        dateRangeLabel: `${formatISTDisplayDate(start)} to ${formatISTDisplayDate(safeToday)}`
      };
    }
    if (rangePreset === 'THIS_MONTH') {
      const start = `${safeToday.slice(0, 7)}-01`;
      return {
        startDate: start,
        endDate: safeToday,
        dateRangeLabel: `${formatISTDisplayDate(start)} to ${formatISTDisplayDate(safeToday)}`
      };
    }
    if (rangePreset === 'CUSTOM') {
      const s = customStartDate || '';
      const e = customEndDate || '';
      const [minD, maxD] = s && e && s > e ? [e, s] : [s, e];
      return {
        startDate: minD,
        endDate: maxD,
        dateRangeLabel: minD && maxD
          ? (minD === maxD ? formatISTDisplayDate(minD) : `${formatISTDisplayDate(minD)} to ${formatISTDisplayDate(maxD)}`)
          : (minD ? `From ${formatISTDisplayDate(minD)}` : (maxD ? `Until ${formatISTDisplayDate(maxD)}` : 'All Dates'))
      };
    }
    return {
      startDate: '',
      endDate: '',
      dateRangeLabel: 'All Historical Dates'
    };
  }, [rangePreset, customStartDate, customEndDate, safeToday, safeYesterday]);

  const report = useMemo(() => {
    return calculateTripWiseVehicleReport(movements, {
      startDate,
      endDate,
      siteFilter,
      allowedSites: canAccessAllSites ? null : permittedSites,
      searchQuery,
      globalMovements,
      globalFirstSiteMap
    });
  }, [movements, startDate, endDate, siteFilter, canAccessAllSites, permittedSites, searchQuery, globalMovements, globalFirstSiteMap]);

  const totalPages = Math.max(1, Math.ceil(report.rows.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedRows = useMemo(() => {
    const startIdx = (safePage - 1) * pageSize;
    return report.rows.slice(startIdx, startIdx + pageSize);
  }, [report.rows, safePage, pageSize]);

  const siteLabel = siteFilter === 'ALL' ? 'All Sites' : siteFilter;
  const siteBreakdownEntries = useMemo(
    () => Object.entries(report.siteTotals || {}).sort((a, b) => a[0].localeCompare(b[0])),
    [report.siteTotals]
  );

  useDashboardMotion(sectionRef, []);
  useViewTransition(tableWrapRef, `${siteFilter}_${rangePreset}_${customStartDate}_${customEndDate}`);
  useTableRowReveal(tbodyRef, `${siteFilter}_${rangePreset}_${customStartDate}_${customEndDate}_${safePage}_${searchQuery}`);

  const handleDownloadPDF = async () => {
    if (isExportingPDF) return;
    setIsExportingPDF(true);
    try {
      await generateTripWiseVehiclePDF({
        rows: report.rows,
        totalUniqueVehicles: report.totalUniqueVehicles,
        grandTotalTrips: report.grandTotalTrips,
        siteTotals: report.siteTotals,
        siteLabel,
        dateRangeLabel,
        startDate,
        endDate
      });
    } catch (err) {
      alert(`Failed to generate Trip-Wise PDF: ${err?.message || 'Unknown error'}`);
    } finally {
      setIsExportingPDF(false);
    }
  };

  return (
    <div ref={sectionRef} data-gsap-reveal className="bg-white dark:bg-[#131C31] border border-slate-200/90 dark:border-[#24324D] rounded-2xl p-4 sm:p-5 shadow-xs space-y-4">
      {/* Header & Download PDF Action */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-[#24324D]">
        <div>
          <div className="flex items-center space-x-2">
            <span className="p-2 rounded-xl bg-[#3478E5]/15 text-[#3478E5] dark:text-[#7AB0FF]">
              <TrendingUp className="w-5 h-5" />
            </span>
            <div>
              <h3 className="text-base sm:text-lg font-black text-slate-900 dark:text-white tracking-wide uppercase">
                Trip-Wise Vehicle Count Report
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Every valid gate IN counted as 1 trip · {dateRangeLabel} · {siteLabel}
              </p>
            </div>
          </div>
        </div>

        <button
          type="button"
          data-gsap-btn
          onClick={handleDownloadPDF}
          disabled={isExportingPDF}
          className="inline-flex items-center justify-center space-x-2 px-4 py-2.5 bg-[#F07835] hover:bg-[#DC6624] disabled:opacity-60 text-white rounded-xl text-xs font-black shadow-md shadow-[#F07835]/20 transition cursor-pointer self-start md:self-auto"
        >
          {isExportingPDF ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Generating PDF...</span>
            </>
          ) : (
            <>
              <Download className="w-4 h-4" />
              <span>Download PDF</span>
            </>
          )}
        </button>
      </div>

      {/* Filters: Site A / Site B / All Sites + Date Range + Search */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Site Filter */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[10px] font-bold uppercase text-slate-400 flex items-center space-x-1 mr-0.5">
              <MapPin className="w-3 h-3 text-[#3478E5]" />
              <span>Site:</span>
            </span>
            {canAccessAllSites && (
              <button
                type="button"
                onClick={() => { setSiteFilter('ALL'); setCurrentPage(1); }}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                  siteFilter === 'ALL'
                    ? 'bg-[#AB274F] text-white font-black shadow-xs'
                    : 'bg-slate-100 dark:bg-[#1B2640] text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-[#24324D]'
                }`}
              >
                All Sites
              </button>
            )}
            {permittedSites.map((loc) => (
              <button
                key={loc}
                type="button"
                onClick={() => { setSiteFilter(loc); setCurrentPage(1); }}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                  siteFilter === loc
                    ? `${getSitePillActiveClass(loc)} font-black`
                    : 'bg-slate-100 dark:bg-[#1B2640] text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-[#24324D]'
                }`}
              >
                {loc}
              </button>
            ))}
          </div>

          {/* Search Box */}
          <div className="relative w-full sm:w-80">
            <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => { setSearchQuery(e.target.value); setCurrentPage(1); }}
              placeholder="Search vehicle number..."
              className="w-full min-h-[42px] pl-10 pr-4 py-2 rounded-xl text-sm font-mono bg-slate-50 dark:bg-[#1B2640] border border-slate-200 dark:border-[#24324D] text-slate-900 dark:text-white focus:outline-none focus:border-[#3478E5]"
            />
          </div>
        </div>

        {/* Date Range Presets & Custom Start/End Pickers */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-[#24324D]">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[10px] font-bold uppercase text-slate-400 flex items-center space-x-1 mr-0.5">
              <Calendar className="w-3 h-3 text-[#6555D9]" />
              <span>Date Range:</span>
            </span>
            {[
              { id: 'TODAY', label: 'Today' },
              { id: 'YESTERDAY', label: 'Yesterday' },
              { id: '7_DAYS', label: 'Last 7 Days' },
              { id: '30_DAYS', label: 'Last 30 Days' },
              { id: 'THIS_MONTH', label: 'This Month' },
              { id: 'ALL', label: 'All Dates' }
            ].map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => { setRangePreset(p.id); setCurrentPage(1); }}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                  rangePreset === p.id
                    ? 'bg-[#6555D9] text-white font-black shadow-2xs'
                    : 'bg-slate-100 dark:bg-[#1B2640] text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-[#24324D]'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="flex items-center space-x-1.5 text-xs">
            <input
              type="date"
              aria-label="Trip-Wise Start Date"
              value={customStartDate}
              onChange={(e) => {
                setCustomStartDate(e.target.value);
                setRangePreset('CUSTOM');
                setCurrentPage(1);
              }}
              className="px-2 py-1 rounded-lg border border-slate-200 dark:border-[#24324D] bg-slate-50 dark:bg-[#1B2640] text-xs font-semibold text-slate-800 dark:text-white"
            />
            <span className="text-slate-400 text-[11px]">to</span>
            <input
              type="date"
              aria-label="Trip-Wise End Date"
              value={customEndDate}
              onChange={(e) => {
                setCustomEndDate(e.target.value);
                setRangePreset('CUSTOM');
                setCurrentPage(1);
              }}
              className="px-2 py-1 rounded-lg border border-slate-200 dark:border-[#24324D] bg-slate-50 dark:bg-[#1B2640] text-xs font-semibold text-slate-800 dark:text-white"
            />
          </div>
        </div>
      </div>

      {/* Grand Totals Summary Bar */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div data-gsap-card className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#0F172A] border border-slate-200 dark:border-[#24324D]">
          <div className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Unique Vehicles
          </div>
          <div className="text-2xl font-black font-mono text-[#6555D9] dark:text-[#A599FF] mt-0.5">
            <AnimatedNumber value={report.totalUniqueVehicles} />
          </div>
        </div>

        <div data-gsap-card className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#0F172A] border border-slate-200 dark:border-[#24324D]">
          <div className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Grand Total Trips (IN Entries)
          </div>
          <div className="text-2xl font-black font-mono text-[#235FC2] dark:text-[#7AB0FF] mt-0.5">
            <AnimatedNumber value={report.grandTotalTrips} />
          </div>
        </div>

        <div data-gsap-card className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#0F172A] border border-slate-200 dark:border-[#24324D]">
          <div className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Site Breakdown ({siteLabel})
          </div>
          <div className="text-xs font-bold text-slate-800 dark:text-slate-200 mt-1.5 flex flex-wrap gap-1.5">
            {siteBreakdownEntries.length > 0 ? (
              siteBreakdownEntries.map(([loc, cnt]) => (
                <span
                  key={loc}
                  className="px-2 py-0.5 rounded-md bg-white dark:bg-[#131C31] border border-slate-200 dark:border-[#24324D] font-mono"
                >
                  {loc}: <strong>{cnt}</strong>
                </span>
              ))
            ) : (
              <span className="text-slate-400">No trips recorded</span>
            )}
          </div>
        </div>
      </div>

      {/* Vehicle-Wise Table */}
      <div ref={tableWrapRef} className="border border-slate-200 dark:border-[#24324D] rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm border-collapse">
            <thead className="bg-slate-100 dark:bg-[#0F172A] text-slate-600 dark:text-slate-300 font-black uppercase text-[11px] tracking-wider border-b border-slate-200 dark:border-[#24324D]">
              <tr>
                <th className="py-3 px-3 w-16 text-center">S.No</th>
                <th className="py-3 px-4">Vehicle Number</th>
                <th className="py-3 px-4">Site</th>
                <th className="py-3 px-4 text-right">Total Trip Count</th>
              </tr>
            </thead>
            <tbody ref={tbodyRef} className="divide-y divide-slate-100 dark:divide-[#24324D]/70 font-medium">
              {paginatedRows.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-10 text-center text-slate-400 text-xs">
                    No vehicle trips found for {dateRangeLabel} ({siteLabel}).
                  </td>
                </tr>
              ) : (
                paginatedRows.map((row) => (
                  <tr key={row.compact} className="hover:bg-slate-50 dark:hover:bg-[#1B2640]/70 transition">
                    <td className="py-2.5 px-3 text-center font-mono text-xs font-bold text-slate-500 dark:text-slate-400">
                      {row.sNo}
                    </td>
                    <td className="py-2.5 px-4 font-mono font-black text-slate-900 dark:text-white flex items-center space-x-2">
                      <Truck className="w-3.5 h-3.5 text-[#3478E5] shrink-0" />
                      <span>{row.plateNumber}</span>
                    </td>
                    <td className="py-2.5 px-4 text-xs font-bold text-slate-700 dark:text-slate-300">
                      {row.siteDisplay}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-mono font-black bg-[#3478E5]/12 text-[#235FC2] dark:text-[#7AB0FF] border border-[#3478E5]/30">
                        {row.totalTrips}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            {report.rows.length > 0 && (
              <tfoot className="bg-slate-50 dark:bg-[#0F172A] border-t-2 border-slate-200 dark:border-[#24324D] font-black text-xs sm:text-sm">
                <tr>
                  <td className="py-3 px-3 text-center text-slate-400">-</td>
                  <td className="py-3 px-4 text-slate-900 dark:text-white uppercase tracking-wider">
                    Grand Total ({report.totalUniqueVehicles} Unique Vehicles)
                  </td>
                  <td className="py-3 px-4 text-slate-600 dark:text-slate-300 text-xs">
                    {siteLabel}
                  </td>
                  <td className="py-3 px-4 text-right font-mono text-base text-[#235FC2] dark:text-[#7AB0FF]">
                    {report.grandTotalTrips}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>

        {/* Pagination */}
        {report.rows.length > pageSize && (
          <div className="px-4 py-2.5 bg-slate-50 dark:bg-[#0F172A] border-t border-slate-200 dark:border-[#24324D] flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>
              Showing {(safePage - 1) * pageSize + 1} to {Math.min(safePage * pageSize, report.rows.length)} of {report.rows.length} vehicles
            </span>
            <div className="flex items-center space-x-1">
              <button
                type="button"
                onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                disabled={safePage === 1}
                className="p-1 rounded-lg border border-slate-200 dark:border-[#24324D] disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="px-2 font-mono font-bold">
                {safePage} / {totalPages}
              </span>
              <button
                type="button"
                onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                disabled={safePage === totalPages}
                className="p-1 rounded-lg border border-slate-200 dark:border-[#24324D] disabled:opacity-40 cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
