import React, { useState, useMemo, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  X,
  Search,
  MapPin,
  Clock,
  CheckCircle2,
  Users,
  Calendar
} from 'lucide-react';
import { TipperTruckIcon } from './TipperTruckIcon';
import { getSiteInlineBadgeClass } from '../../utils/siteTheme';
import {
  getTripColorConfig,
  getTripLabel,
  normalizeVehicleTyping,
  applyCursorSafePlateInput
} from '../../utils/vehicleFormatter';

/**
 * Reusable Trip-Wise Vehicle Count Drill-Down popup modal for Daily Reports & Audit.
 * Displays every unique vehicle record counted in the selected trip category, matching
 * card counts 1:1 while supporting search, status filtering, and one-click return to summary.
 */
export const DailyReportTripDrilldownModal = ({
  isOpen = false,
  onClose,
  tier = null,
  tierLabel = '',
  displayDate = '',
  siteLabel = 'All Sites',
  rows = [],
  onSelectVehicleHistory = null
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL'); // 'ALL' | 'INSIDE' | 'COMPLETED'

  useEffect(() => {
    if (!isOpen) return;
    setSearchQuery('');
    setStatusFilter('ALL');
  }, [isOpen, tier, displayDate, siteLabel]);

  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const counts = useMemo(() => {
    let inside = 0;
    let completed = 0;
    for (let i = 0; i < (rows || []).length; i++) {
      if (rows[i]?.isInside) inside++;
      else completed++;
    }
    return { total: (rows || []).length, inside, completed };
  }, [rows]);

  const filteredRows = useMemo(() => {
    let list = Array.isArray(rows) ? rows : [];
    if (statusFilter === 'INSIDE') {
      list = list.filter(r => r.isInside);
    } else if (statusFilter === 'COMPLETED') {
      list = list.filter(r => !r.isInside);
    }
    const q = searchQuery.trim().toUpperCase();
    if (q) {
      const compactQ = q.replace(/[^A-Z0-9]/g, '');
      list = list.filter(r => {
        const plate = String(r.plateNumber || '').toUpperCase();
        const compact = String(r.compact || plate.replace(/[^A-Z0-9]/g, '')).toUpperCase();
        const team = String(r.teamName || '').toUpperCase();
        const site = String(r.site || '').toUpperCase();
        const remarks = String(r.remarks || '').toUpperCase();
        return (
          plate.includes(q) ||
          (compactQ && compact.includes(compactQ)) ||
          team.includes(q) ||
          site.includes(q) ||
          remarks.includes(q)
        );
      });
    }
    return list;
  }, [rows, statusFilter, searchQuery]);

  if (!isOpen || typeof document === 'undefined') return null;

  const numericTier = tier === 'OVERFLOW' ? 6 : (Number(tier) || 1);
  const colorCfg = getTripColorConfig(numericTier);
  const hex = tier === 'OVERFLOW' ? '#E34B3F' : (colorCfg?.hex || '#6555D9');

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-950/75 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={`${tierLabel} Vehicle Drill-Down`}
    >
      <div className="bg-white dark:bg-[#131C31] border border-slate-200 dark:border-[#24324D] rounded-3xl max-w-6xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl text-slate-900 dark:text-white">
        {/* Top Accent Strip */}
        <div className="h-1.5 w-full shrink-0" style={{ backgroundColor: hex }} />

        {/* Header */}
        <div className="px-4 sm:px-6 py-4 border-b border-slate-200 dark:border-[#24324D] flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50/70 dark:bg-[#0F172A]/80 shrink-0">
          <div className="flex items-start space-x-3">
            <button
              type="button"
              onClick={onClose}
              className="mt-0.5 inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-[#1B2640] border border-slate-200 dark:border-[#24324D] text-slate-700 dark:text-slate-200 hover:border-[#6555D9] text-xs font-bold shadow-2xs transition cursor-pointer shrink-0"
              title="Back to Trip-Wise Vehicle Count summary"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Summary</span>
            </button>

            <div className="min-w-0">
              <div className="flex items-center flex-wrap gap-2">
                <span
                  className="px-2.5 py-0.5 rounded-full text-[11px] font-black uppercase text-white shadow-2xs"
                  style={{ backgroundColor: hex }}
                >
                  {tierLabel}
                </span>
                <h3 className="text-sm sm:text-base font-black text-slate-900 dark:text-white">
                  {counts.total} {counts.total === 1 ? 'Vehicle Record' : 'Vehicle Records'}
                </h3>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5 text-[#28A6C5]" />
                  <span>{displayDate} (IST)</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5 text-[#3478E5]" />
                  <span className="font-semibold text-slate-700 dark:text-slate-200">{siteLabel}</span>
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close drill-down"
            title="Close"
            className="self-end sm:self-center p-2 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-[#1B2640] transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Search & Status Filter Toolbar */}
        <div className="px-4 sm:px-6 py-3 border-b border-slate-200/80 dark:border-[#24324D] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shrink-0">
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: 'ALL', label: `All (${counts.total})` },
              { id: 'INSIDE', label: `Inside (${counts.inside})` },
              { id: 'COMPLETED', label: `Completed (${counts.completed})` }
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                  statusFilter === tab.id
                    ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-950 font-black shadow-2xs'
                    : 'bg-slate-100 dark:bg-[#1B2640] text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-[#24324D]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-80">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => applyCursorSafePlateInput(e, setSearchQuery, normalizeVehicleTyping)}
              placeholder="Search vehicle number (e.g. 4231)..."
              className="w-full min-h-[42px] pl-10 pr-9 py-2 rounded-xl border border-slate-300 dark:border-[#24324D] bg-slate-50 dark:bg-[#0B1120] text-sm font-mono font-bold uppercase text-slate-900 dark:text-white placeholder:normal-case placeholder:font-sans placeholder:font-normal focus:outline-none focus:border-[#6555D9]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                aria-label="Clear search"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Scrollable Drill-Down Content */}
        <div className="flex-1 overflow-y-auto">
          {filteredRows.length === 0 ? (
            <div className="py-12 px-4 text-center text-xs text-slate-500 dark:text-slate-400 space-y-2">
              <TipperTruckIcon className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto" />
              <div className="font-bold text-slate-700 dark:text-slate-300">
                {searchQuery
                  ? `No matching vehicles found for "${searchQuery.trim()}" in ${tierLabel}.`
                  : `No vehicle records found for ${tierLabel} under current filters.`}
              </div>
            </div>
          ) : (
            <>
              {/* Desktop / Tablet Full Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-[#0F172A] text-slate-700 dark:text-slate-300 font-black uppercase text-[10px] tracking-wider border-b border-slate-200 dark:border-[#24324D]">
                    <tr>
                      <th className="py-3 px-3 text-center w-12">S.No</th>
                      <th className="py-3 px-3">Vehicle Number</th>
                      <th className="py-3 px-3">Site</th>
                      <th className="py-3 px-3">Trip Number</th>
                      <th className="py-3 px-3">IN Date &amp; Time</th>
                      <th className="py-3 px-3">OUT Date &amp; Time</th>
                      <th className="py-3 px-3">Duty Team</th>
                      <th className="py-3 px-3">Remarks</th>
                      <th className="py-3 px-3 text-center">Current Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-[#24324D]/70 font-medium">
                    {filteredRows.map((row, idx) => (
                      <tr key={row.key || `${row.plateNumber}_${idx}`} className="hover:bg-slate-50 dark:hover:bg-[#1B2640]/80 transition">
                        <td className="py-3 px-3 text-center font-mono font-bold text-slate-500 dark:text-slate-400">
                          {idx + 1}
                        </td>
                        <td className="py-3 px-3 font-mono font-black text-sm text-slate-900 dark:text-white whitespace-nowrap">
                          {onSelectVehicleHistory ? (
                            <button
                              type="button"
                              onClick={() => onSelectVehicleHistory(row.plateNumber)}
                              className="hover:text-[#6555D9] dark:hover:text-[#A599FF] hover:underline cursor-pointer"
                              title="View full vehicle history"
                            >
                              {row.plateNumber}
                            </button>
                          ) : (
                            row.plateNumber
                          )}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <span className={`inline-block text-[10px] font-sans font-extrabold uppercase px-2 py-0.5 rounded border ${getSiteInlineBadgeClass(row.site)}`}>
                            {row.site}
                          </span>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <span
                              className="px-2 py-0.5 rounded-full text-[10px] font-black text-white"
                              style={{ backgroundColor: hex }}
                            >
                              {getTripLabel(row.tripNumber)}
                            </span>
                            {row.globalTripNumber > row.tripNumber && (
                              <span className="text-[10px] font-mono text-slate-400" title="Global cumulative trip count across sites">
                                (Global #{row.globalTripNumber})
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-3 font-mono font-semibold text-[#D15B1B] dark:text-[#FF9B62] whitespace-nowrap">
                          {row.inDateTime || '-'}
                        </td>
                        <td className="py-3 px-3 font-mono whitespace-nowrap">
                          {row.isInside ? (
                            <span className="text-[#9E720E] dark:text-[#F4CE6A] font-bold">Pending OUT</span>
                          ) : (
                            <span className="text-[#235FC2] dark:text-[#7AB0FF] font-semibold">{row.outDateTime}</span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-slate-700 dark:text-slate-200 whitespace-nowrap font-bold">
                          <span className="inline-flex items-center gap-1">
                            <Users className="w-3 h-3 text-[#3478E5]" />
                            <span>{row.teamName}</span>
                          </span>
                        </td>
                        <td className="py-3 px-3 text-slate-500 dark:text-slate-400 max-w-xs truncate" title={row.remarks}>
                          {row.remarks || '-'}
                        </td>
                        <td className="py-3 px-3 text-center whitespace-nowrap">
                          {row.isInside ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase bg-[#12A89A]/15 text-[#0E8378] dark:text-[#4AE0D2] border border-[#12A89A]/35">
                              <Clock className="w-3 h-3" />
                              <span>Inside</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase bg-[#35A66F]/15 text-[#227D51] dark:text-[#5EE0A0] border border-[#35A66F]/30">
                              <CheckCircle2 className="w-3 h-3" />
                              <span>Completed</span>
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile Card View */}
              <div className="md:hidden divide-y divide-slate-100 dark:divide-[#24324D]/70">
                {filteredRows.map((row, idx) => (
                  <div key={`m_${row.key || idx}`} className="p-4 space-y-2 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center flex-wrap gap-1.5">
                        <span className="font-mono text-[11px] font-bold text-slate-400">#{idx + 1}</span>
                        <span className="font-mono font-black text-sm text-slate-900 dark:text-white">
                          {row.plateNumber}
                        </span>
                        <span className={`text-[10px] font-extrabold uppercase px-1.5 py-0.5 rounded border ${getSiteInlineBadgeClass(row.site)}`}>
                          {row.site}
                        </span>
                        <span
                          className="px-2 py-0.5 rounded-full text-[10px] font-black text-white"
                          style={{ backgroundColor: hex }}
                        >
                          {getTripLabel(row.tripNumber)}
                        </span>
                      </div>
                      {row.isInside ? (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-[#12A89A]/15 text-[#0E8378] dark:text-[#4AE0D2] border border-[#12A89A]/35 shrink-0">
                          Inside
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-[#35A66F]/15 text-[#227D51] dark:text-[#5EE0A0] border border-[#35A66F]/30 shrink-0">
                          Completed
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-1 gap-1 font-mono text-[11px]">
                      <div className="text-[#D15B1B] dark:text-[#FF9B62] font-semibold">
                        IN: {row.inDateTime || '-'}
                      </div>
                      <div className={row.isInside ? 'text-[#9E720E] dark:text-[#F4CE6A] font-bold' : 'text-[#235FC2] dark:text-[#7AB0FF] font-semibold'}>
                        OUT: {row.outDateTime}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="font-bold text-slate-700 dark:text-slate-300">{row.teamName}</span>
                      <span className="truncate max-w-[200px]">{row.remarks || '-'}</span>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-6 py-3 border-t border-slate-200 dark:border-[#24324D] bg-slate-50 dark:bg-[#0F172A] flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
          <div className="font-mono text-slate-500 dark:text-slate-400">
            Showing <strong className="text-slate-900 dark:text-white">{filteredRows.length}</strong> of{' '}
            <strong className="text-slate-900 dark:text-white">{counts.total}</strong> unique{' '}
            {counts.total === 1 ? 'vehicle' : 'vehicles'} ({tierLabel})
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center space-x-1.5 px-4 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-950 font-black text-xs cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Trip Summary</span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
