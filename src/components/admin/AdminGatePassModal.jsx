// src/components/admin/AdminGatePassModal.jsx
import React from 'react';
import { format } from 'date-fns';
import { TipperTruckIcon } from '../common/TipperTruckIcon';
import { Printer, X, CheckCircle2, Clock, ShieldCheck, QrCode } from 'lucide-react';

export const AdminGatePassModal = ({ movement, onClose }) => {
  if (!movement) return null;

  const inTimeFormatted = movement.entry_time 
    ? format(new Date(movement.entry_time), 'dd MMM yyyy, hh:mm a') 
    : 'Not Recorded';

  const outTimeFormatted = movement.exit_time 
    ? format(new Date(movement.exit_time), 'dd MMM yyyy, hh:mm a') 
    : 'Active Inside Yard (Pending OUT)';

  let durationStr = 'Ongoing';
  if (movement.entry_time) {
    const start = new Date(movement.entry_time).getTime();
    const end = movement.exit_time ? new Date(movement.exit_time).getTime() : Date.now();
    const diffMinutes = Math.floor((end - start) / (1000 * 60));
    const hours = Math.floor(diffMinutes / 60);
    const mins = diffMinutes % 60;
    durationStr = `${hours} hr ${mins} min`;
  }

  const passId = `GP-${(movement.plate_number || 'TRK').replace(/\s+/g, '')}-${new Date(movement.entry_time || Date.now()).getTime().toString().slice(-6)}`;
  const tripNum = movement.trip_number || movement.visit_number || 1;
  const isCompleted = movement.status === 'OUT' || Boolean(movement.exit_time);

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm overflow-y-auto animate-fadeIn">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-lg w-full p-6 shadow-2xl relative text-slate-900 dark:text-white print:p-0 print:border-none print:shadow-none">
        
        {/* Top Control Bar (Hidden on print) */}
        <div className="flex items-center justify-between pb-4 mb-4 border-b border-slate-200 dark:border-slate-800 print:hidden">
          <div className="flex items-center space-x-2">
            <ShieldCheck className="w-5 h-5 text-amber-500" />
            <h3 className="text-sm font-black uppercase tracking-wider">
              Official Gate Pass & Receipt
            </h3>
          </div>
          <div className="flex items-center space-x-2">
            <button
              onClick={handlePrint}
              className="flex items-center space-x-1.5 px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-xl font-black text-xs transition cursor-pointer shadow-sm"
              title="Print Gate Pass"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print Pass</span>
            </button>
            <button
              onClick={onClose}
              className="p-1.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
            >
              <X className="w-4 h-4 text-slate-500" />
            </button>
          </div>
        </div>

        {/* Printable Pass Slip Content */}
        <div className="border-2 border-slate-300 dark:border-slate-700 rounded-2xl p-5 bg-slate-50/50 dark:bg-slate-950/50 space-y-4">
          
          {/* Slip Header */}
          <div className="flex items-center justify-between pb-3 border-b-2 border-dashed border-slate-300 dark:border-slate-700">
            <div className="flex items-center space-x-2.5">
              <div className="w-9 h-9 rounded-xl bg-amber-500 text-slate-950 flex items-center justify-center font-black">
                <TipperTruckIcon className="w-5 h-5" />
              </div>
              <div>
                <h4 className="text-base font-black tracking-tight leading-tight">
                  FLEETGATE
                </h4>
                <p className="text-[10px] font-bold text-slate-500 uppercase tracking-widest">
                  Gate Security Pass
                </p>
              </div>
            </div>

            <div className="text-right">
              <span className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider ${
                isCompleted 
                  ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 border border-emerald-300'
                  : 'bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 border border-amber-300'
              }`}>
                {isCompleted ? '✓ Completed Exit' : '● Inside Facility'}
              </span>
              <div className="text-[10px] font-mono text-slate-400 mt-1">
                {passId}
              </div>
            </div>
          </div>

          {/* Vehicle Plate & Trip Banner */}
          <div className="p-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl flex items-center justify-between">
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Authorized Vehicle
              </div>
              <div className="text-xl font-black font-mono tracking-wider text-slate-900 dark:text-white mt-0.5">
                {movement.plate_number}
              </div>
            </div>
            <div className="text-right">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Daily Trip #
              </div>
              <div className="text-lg font-black font-mono text-amber-600 dark:text-amber-400 mt-0.5">
                Trip #{tripNum}
              </div>
            </div>
          </div>

          {/* Details Table */}
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="p-2.5 rounded-lg bg-slate-100/70 dark:bg-slate-800/40">
              <span className="text-[10px] uppercase font-bold text-slate-400 block">Gate IN Time</span>
              <span className="font-semibold text-slate-800 dark:text-slate-200 mt-0.5 block">{inTimeFormatted}</span>
            </div>

            <div className="p-2.5 rounded-lg bg-slate-100/70 dark:bg-slate-800/40">
              <span className="text-[10px] uppercase font-bold text-slate-400 block">Gate OUT Time</span>
              <span className="font-semibold text-slate-800 dark:text-slate-200 mt-0.5 block">{outTimeFormatted}</span>
            </div>

            <div className="p-2.5 rounded-lg bg-slate-100/70 dark:bg-slate-800/40">
              <span className="text-[10px] uppercase font-bold text-slate-400 block">
                {movement.status === 'OUT' || Boolean(movement.exit_time) ? 'Trip Count Details' : 'Duty Team'}
              </span>
              <span className="font-semibold text-slate-800 dark:text-slate-200 mt-0.5 block">
                {(() => {
                  const isOut = movement.status === 'OUT' || Boolean(movement.exit_time);
                  let t = movement.team_name || movement.team;
                  if (t && t.includes(':')) {
                    t = t.split(':')[0].trim();
                  }
                  if (isOut && (t === 'Team 1' || !t)) {
                    return 'Trip Count Details';
                  }
                  return t || 'Team 1';
                })()}
              </span>
            </div>

            <div className="p-2.5 rounded-lg bg-slate-100/70 dark:bg-slate-800/40">
              <span className="text-[10px] uppercase font-bold text-slate-400 block">Dwell Duration</span>
              <span className="font-semibold text-slate-800 dark:text-slate-200 mt-0.5 block">{durationStr}</span>
            </div>
          </div>

          {/* Remarks */}
          <div className="p-2.5 rounded-lg bg-slate-100/70 dark:bg-slate-800/40 text-xs">
            <span className="text-[10px] uppercase font-bold text-slate-400 block">Remarks / Load Purpose</span>
            <span className="font-medium text-slate-700 dark:text-slate-300 mt-0.5 block">
              {movement.remarks || movement.entry_notes || 'Standard Gate Transit (No special remarks)'}
            </span>
          </div>

          {/* Signatures & Barcode simulation */}
          <div className="pt-3 border-t-2 border-dashed border-slate-300 dark:border-slate-700 flex items-center justify-between text-[10px] text-slate-400">
            <div>
              <div className="font-mono tracking-widest text-[9px] uppercase">
                |||| | ||||| || |||||| | |||| ||
              </div>
              <div className="mt-0.5">Security Checkpoint Auth</div>
            </div>
            <div className="text-right">
              <div className="h-6 border-b border-slate-400 w-28 mb-1" />
              <div>Officer Signature</div>
            </div>
          </div>

        </div>

      </div>
    </div>
  );
};
