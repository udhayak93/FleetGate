// src/components/admin/AdminVehicleHistoryDrawer.jsx
import React, { useMemo, useRef } from 'react';
import { format } from 'date-fns';
import { TipperTruckIcon } from '../common/TipperTruckIcon';
import { useModalMotion } from '../../utils/gsapMotion';
import { getSiteInlineBadgeClass } from '../../utils/siteTheme';
import { 
  X, 
  Clock, 
  Calendar, 
  RotateCcw, 
  ArrowDownLeft, 
  ArrowUpRight, 
  FileText,
  Building,
  CheckCircle2,
  AlertTriangle
} from 'lucide-react';

export const AdminVehicleHistoryDrawer = ({ plateNumber, movements = [], onClose, onOpenGatePass }) => {
  const backdropRef = useRef(null);
  const panelRef = useRef(null);
  useModalMotion(backdropRef, panelRef, Boolean(plateNumber));

  if (!plateNumber) return null;

  const cleanTarget = plateNumber.toUpperCase().replace(/\s+/g, '');

  // Filter all visits for this specific vehicle across all records
  const vehicleVisits = useMemo(() => {
    return movements
      .filter(m => (m.plate_number || '').toUpperCase().replace(/\s+/g, '') === cleanTarget)
      .sort((a, b) => new Date(b.entry_time || 0) - new Date(a.entry_time || 0));
  }, [movements, cleanTarget]);

  // Aggregate statistics
  const stats = useMemo(() => {
    const totalVisits = vehicleVisits.length;
    let totalDwellMinutes = 0;
    let completedVisitsCount = 0;
    let currentlyInside = false;

    vehicleVisits.forEach(v => {
      if (v.is_active_inside && v.status === 'IN') {
        currentlyInside = true;
      }
      if (v.entry_time && (v.exit_time || v.status === 'OUT')) {
        const diff = (new Date(v.exit_time).getTime() - new Date(v.entry_time).getTime()) / (1000 * 60);
        if (diff > 0 && diff < 1440) { // filter outliers >24h
          totalDwellMinutes += diff;
          completedVisitsCount++;
        }
      }
    });

    const avgDwellMins = completedVisitsCount > 0 ? Math.round(totalDwellMinutes / completedVisitsCount) : 0;
    const firstSeen = vehicleVisits.length > 0 ? vehicleVisits[vehicleVisits.length - 1].entry_time : null;
    const lastSeen = vehicleVisits.length > 0 ? vehicleVisits[0].entry_time : null;

    return {
      totalVisits,
      avgDwellMins,
      currentlyInside,
      firstSeen,
      lastSeen
    };
  }, [vehicleVisits]);

  return (
    <div ref={backdropRef} className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm overflow-y-auto">
      <div ref={panelRef} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-2xl w-full p-6 shadow-2xl relative max-h-[90vh] flex flex-col">
        
        {/* Drawer Header */}
        <div className="flex items-center justify-between pb-4 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-2xl bg-amber-500/20 text-amber-600 dark:text-amber-400 flex items-center justify-center">
              <TipperTruckIcon className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <h3 className="text-lg font-black font-mono text-slate-900 dark:text-white">
                  {plateNumber}
                </h3>
                {stats.currentlyInside ? (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 border border-emerald-300">
                    ● Inside Yard Now
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700">
                    Outside
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Complete Lifetime Transit Timeline & Performance
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
          >
            <X className="w-4 h-4 text-slate-500" />
          </button>
        </div>

        {/* Vehicle Stats Summary Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 py-4 shrink-0 border-b border-slate-200 dark:border-slate-800">
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800">
            <div className="text-[10px] uppercase font-bold text-slate-400">Total Recorded Visits</div>
            <div className="text-xl font-black font-mono text-slate-900 dark:text-white mt-0.5">{stats.totalVisits}</div>
            <div className="text-[10px] text-slate-500 mt-0.5">All dates</div>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800">
            <div className="text-[10px] uppercase font-bold text-slate-400">Avg Dwell Time</div>
            <div className="text-xl font-black font-mono text-amber-600 dark:text-amber-400 mt-0.5">
              {stats.avgDwellMins > 0 ? `${stats.avgDwellMins}m` : '-'}
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">Turnaround avg</div>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800">
            <div className="text-[10px] uppercase font-bold text-slate-400">First Seen</div>
            <div className="text-xs font-bold text-slate-700 dark:text-slate-300 mt-1 truncate">
              {stats.firstSeen ? format(new Date(stats.firstSeen), 'dd MMM yyyy') : '-'}
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">Registration log</div>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800">
            <div className="text-[10px] uppercase font-bold text-slate-400">Last Seen</div>
            <div className="text-xs font-bold text-slate-700 dark:text-slate-300 mt-1 truncate">
              {stats.lastSeen ? format(new Date(stats.lastSeen), 'dd MMM, hh:mm a') : '-'}
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">Recent activity</div>
          </div>
        </div>

        {/* Timeline Log List */}
        <div className="flex-1 overflow-y-auto py-3 space-y-3">
          <h4 className="text-xs font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Visit History Timeline ({vehicleVisits.length} Records)
          </h4>

          {vehicleVisits.length === 0 ? (
            <div className="py-12 text-center text-slate-400 text-xs">
              No historical movement records found for this vehicle.
            </div>
          ) : (
            vehicleVisits.map((v, index) => {
              const inTime = v.entry_time ? format(new Date(v.entry_time), 'dd MMM yyyy, hh:mm a') : '-';
              const outTime = v.exit_time ? format(new Date(v.exit_time), 'dd MMM yyyy, hh:mm a') : 'Pending Exit';
              const isInside = v.is_active_inside && v.status === 'IN';

              let dwell = '-';
              if (v.entry_time) {
                const s = new Date(v.entry_time).getTime();
                const e = v.exit_time ? new Date(v.exit_time).getTime() : Date.now();
                const diffM = Math.floor((e - s) / (1000 * 60));
                dwell = `${Math.floor(diffM / 60)}h ${diffM % 60}m`;
              }

              return (
                <div 
                  key={v.id || index}
                  className="p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 hover:bg-white dark:hover:bg-slate-800/70 transition flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex items-center space-x-2 flex-wrap gap-y-1">
                      <span className="text-xs font-bold px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 font-mono">
                        Trip #{v.trip_number || v.visit_number || (vehicleVisits.length - index)}
                      </span>
                      <span className={`text-[10px] font-extrabold uppercase px-1.5 py-0.5 rounded border ${getSiteInlineBadgeClass(v.location || 'Site A')}`}>
                        {v.location || 'Site A'}
                      </span>
                      <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                        {v.team_name || v.team || 'Team 1'}
                      </span>
                      {(v.permit_status === 'VERIFIED' || v.permit_verified) && (
                        <span className="text-[10px] font-black uppercase px-1.5 py-0.5 rounded bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                          Permit Verified
                        </span>
                      )}
                      {isInside && (
                        <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 border border-emerald-300 animate-pulse">
                          Active Inside
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-x-4 text-xs text-slate-500 dark:text-slate-400 pt-1">
                      <div>
                        <span className="text-[10px] uppercase font-bold text-slate-400 block">Gate IN</span>
                        <span className="font-semibold text-slate-800 dark:text-slate-200">{inTime}</span>
                      </div>
                      <div>
                        <span className="text-[10px] uppercase font-bold text-slate-400 block">Gate OUT</span>
                        <span className="font-semibold text-slate-800 dark:text-slate-200">{outTime}</span>
                      </div>
                    </div>

                    {v.remarks && (
                      <div className="text-[11px] text-slate-600 dark:text-slate-400 italic pt-1">
                        "{v.remarks}"
                      </div>
                    )}
                  </div>

                  <div className="flex sm:flex-col items-center sm:items-end justify-between sm:justify-center shrink-0 border-t sm:border-t-0 pt-2 sm:pt-0 border-slate-200 dark:border-slate-800 gap-2">
                    <div className="text-right">
                      <span className="text-[10px] uppercase font-bold text-slate-400 block">Dwell</span>
                      <span className="text-xs font-mono font-bold text-slate-900 dark:text-white">{dwell}</span>
                    </div>
                    {onOpenGatePass && (
                      <button
                        type="button"
                        onClick={() => onOpenGatePass(v)}
                        className="px-2.5 py-1 bg-slate-200 hover:bg-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-lg text-xs font-bold transition cursor-pointer"
                      >
                        Gate Pass
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

      </div>
    </div>
  );
};
