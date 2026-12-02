import React, { useState, useMemo, useRef, memo } from 'react';
import { BarChart3, Calendar, ArrowLeftRight } from 'lucide-react';
import { formatISTDisplayDate } from '../../utils/reportCalculator';

const HOURLY_IST_DATE_FMT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
});

const HOURLY_IST_HOUR_FMT = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata',
  hour: '2-digit',
  hour12: false
});

const HOUR_LABELS = Array.from({ length: 24 }, (_, h) => {
  const shortLabel = h === 0 ? '12a' : h < 12 ? `${h}a` : h === 12 ? '12p' : `${h - 12}p`;
  const rangeStart = h === 0 ? '12:00 AM' : h < 12 ? `${h}:00 AM` : h === 12 ? '12:00 PM' : `${h - 12}:00 PM`;
  const rangeEnd = h === 0 ? '12:59 AM' : h < 12 ? `${h}:59 AM` : h === 12 ? '12:59 PM' : `${h - 12}:59 PM`;
  return {
    hour: h,
    shortLabel,
    fullRange: `${rangeStart} – ${rangeEnd}`
  };
});

/**
 * Compute hourly IN-time counts for two selected IST dates in a single O(N) pass.
 */
export function computeHourlyComparisonData(movements = [], dateA, dateB) {
  const countsA = new Array(24).fill(0);
  const countsB = new Array(24).fill(0);

  if (Array.isArray(movements) && (dateA || dateB)) {
    for (let i = 0; i < movements.length; i++) {
      const m = movements[i];
      const rawIn = m?.entry_time || m?.in_time || m?.created_at;
      if (!rawIn) continue;
      const d = new Date(rawIn);
      if (isNaN(d.getTime())) continue;

      const istDate = HOURLY_IST_DATE_FMT.format(d);
      const matchA = Boolean(dateA && istDate === dateA);
      const matchB = Boolean(dateB && istDate === dateB);
      if (!matchA && !matchB) continue;

      const rawHr = parseInt(HOURLY_IST_HOUR_FMT.format(d), 10);
      const hr = Number.isFinite(rawHr) ? rawHr % 24 : 0;
      if (matchA) countsA[hr] += 1;
      if (matchB) countsB[hr] += 1;
    }
  }

  let totalA = 0;
  let totalB = 0;
  let maxCount = 0;
  let peakHourA = -1;
  let peakValA = 0;
  let peakHourB = -1;
  let peakValB = 0;

  const hours = HOUR_LABELS.map((meta, h) => {
    const a = countsA[h];
    const b = countsB[h];
    totalA += a;
    totalB += b;
    if (a > maxCount) maxCount = a;
    if (b > maxCount) maxCount = b;
    if (a > peakValA) {
      peakValA = a;
      peakHourA = h;
    }
    if (b > peakValB) {
      peakValB = b;
      peakHourB = h;
    }
    return {
      ...meta,
      countA: a,
      countB: b
    };
  });

  return {
    hours,
    totalA,
    totalB,
    maxCount,
    scaleMax: Math.max(4, Math.ceil(maxCount / 2) * 2),
    peakHourA,
    peakValA,
    peakHourB,
    peakValB
  };
}

export const HourlyLorryComparison = memo(({ movements = [], className = '' }) => {
  const defaultDates = useMemo(() => {
    const now = new Date();
    const today = HOURLY_IST_DATE_FMT.format(now);
    const yestDate = new Date(now);
    yestDate.setDate(yestDate.getDate() - 1);
    const yesterday = HOURLY_IST_DATE_FMT.format(yestDate);
    return { today, yesterday };
  }, []);

  const [dateA, setDateA] = useState(defaultDates.today);
  const [dateB, setDateB] = useState(defaultDates.yesterday);
  const [hoveredHour, setHoveredHour] = useState(null);

  const dateARef = useRef(null);
  const dateBRef = useRef(null);

  const openPicker = (ref) => {
    const el = ref.current;
    if (!el) return;
    if (typeof el.showPicker === 'function') {
      try {
        el.showPicker();
        return;
      } catch (_) {}
    }
    el.focus();
    el.click();
  };

  const handleSwapDates = () => {
    setDateA(dateB);
    setDateB(dateA);
  };

  const data = useMemo(() => computeHourlyComparisonData(movements, dateA, dateB), [movements, dateA, dateB]);
  const delta = data.totalA - data.totalB;
  const activeHourInfo = hoveredHour !== null ? data.hours[hoveredHour] : null;
  const displayDateA = formatISTDisplayDate(dateA);
  const displayDateB = formatISTDisplayDate(dateB);

  return (
    <div className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs ${className}`}>
      {/* Header & Date Pickers */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
        <div>
          <h3 className="text-sm font-black uppercase tracking-wider text-slate-900 dark:text-white flex items-center space-x-2">
            <BarChart3 className="w-4 h-4 text-emerald-500" />
            <span>Hourly Lorry Count Comparison</span>
          </h3>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            Compare actual hourly gate IN entries across two selected dates (IST)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Primary Date Picker (Date A) */}
          <div
            onClick={() => openPicker(dateARef)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') openPicker(dateARef); }}
            className="flex items-center space-x-2 px-3 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-700/70 hover:border-emerald-500 transition cursor-pointer"
            title="Select Primary Date (Date A)"
          >
            <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500 shrink-0" />
            <span className="text-[10px] font-black uppercase text-emerald-700 dark:text-emerald-300">Date A:</span>
            <Calendar className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <input
              ref={dateARef}
              type="date"
              aria-label="Comparison Date A"
              value={dateA}
              onClick={(e) => {
                e.stopPropagation();
                if (typeof e.currentTarget.showPicker === 'function') {
                  try { e.currentTarget.showPicker(); } catch (_) {}
                }
              }}
              onChange={(e) => e.target.value && setDateA(e.target.value)}
              className="bg-transparent text-xs font-mono font-bold text-slate-900 dark:text-white outline-none cursor-pointer"
            />
          </div>

          <button
            type="button"
            onClick={handleSwapDates}
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-500 hover:text-slate-800 dark:hover:text-white hover:border-slate-400 transition cursor-pointer"
            title="Swap Comparison Dates"
            aria-label="Swap Comparison Dates"
          >
            <ArrowLeftRight className="w-3.5 h-3.5" />
          </button>

          {/* Secondary Date Picker (Date B) */}
          <div
            onClick={() => openPicker(dateBRef)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') openPicker(dateBRef); }}
            className="flex items-center space-x-2 px-3 py-1.5 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-300 dark:border-blue-700/70 hover:border-blue-500 transition cursor-pointer"
            title="Select Comparison Date (Date B)"
          >
            <span className="w-2.5 h-2.5 rounded-xs bg-blue-500 shrink-0" />
            <span className="text-[10px] font-black uppercase text-blue-700 dark:text-blue-300">Date B:</span>
            <Calendar className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
            <input
              ref={dateBRef}
              type="date"
              aria-label="Comparison Date B"
              value={dateB}
              onClick={(e) => {
                e.stopPropagation();
                if (typeof e.currentTarget.showPicker === 'function') {
                  try { e.currentTarget.showPicker(); } catch (_) {}
                }
              }}
              onChange={(e) => e.target.value && setDateB(e.target.value)}
              className="bg-transparent text-xs font-mono font-bold text-slate-900 dark:text-white outline-none cursor-pointer"
            />
          </div>
        </div>
      </div>

      {/* Legend & Summary KPI Strip */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center space-x-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/25">
            <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500" />
            <span className="font-bold text-emerald-700 dark:text-emerald-300">{displayDateA}:</span>
            <span className="font-mono font-black text-slate-900 dark:text-white">{data.totalA} IN</span>
            {data.peakHourA >= 0 && (
              <span className="text-[10px] text-slate-500 dark:text-slate-400">
                (Peak {HOUR_LABELS[data.peakHourA].shortLabel}: {data.peakValA})
              </span>
            )}
          </div>

          <div className="flex items-center space-x-1.5 px-2.5 py-1 rounded-lg bg-blue-500/10 border border-blue-500/25">
            <span className="w-2.5 h-2.5 rounded-xs bg-blue-500" />
            <span className="font-bold text-blue-700 dark:text-blue-300">{displayDateB}:</span>
            <span className="font-mono font-black text-slate-900 dark:text-white">{data.totalB} IN</span>
            {data.peakHourB >= 0 && (
              <span className="text-[10px] text-slate-500 dark:text-slate-400">
                (Peak {HOUR_LABELS[data.peakHourB].shortLabel}: {data.peakValB})
              </span>
            )}
          </div>

          <div className={`px-2.5 py-1 rounded-lg font-mono font-bold text-[11px] border ${
            delta > 0
              ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-300/60 dark:border-emerald-800'
              : delta < 0
              ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-300/60 dark:border-rose-800'
              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-700'
          }`}>
            Diff: {delta > 0 ? `+${delta}` : delta}
          </div>
        </div>

        {/* Active Hover Readout */}
        <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 min-h-[20px] flex items-center">
          {activeHourInfo ? (
            <span className="px-2.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 font-bold">
              {activeHourInfo.fullRange} • A: {activeHourInfo.countA} | B: {activeHourInfo.countB}
            </span>
          ) : (
            <span>Hover or tap an hour bar for details</span>
          )}
        </div>
      </div>

      {/* Grouped Bar Chart Canvas */}
      <div className="mt-4 overflow-x-auto pb-1">
        <div className="min-w-[680px]">
          <div className="relative h-52 flex pt-5">
            {/* Y-Axis Scale & Gridlines */}
            <div className="w-8 pr-2 flex flex-col justify-between text-right text-[10px] font-mono font-semibold text-slate-400 dark:text-slate-500 select-none pb-6">
              <span>{data.scaleMax}</span>
              <span>{Math.round(data.scaleMax / 2)}</span>
              <span>0</span>
            </div>

            <div className="flex-1 relative border-b border-l border-slate-200 dark:border-slate-700/80 pb-6 flex items-end justify-between gap-1 px-1.5">
              {/* Background Horizontal Dashed Gridlines */}
              <div className="absolute inset-x-0 top-0 border-t border-dashed border-slate-200/80 dark:border-slate-800 pointer-events-none" />
              <div className="absolute inset-x-0 top-1/2 -translate-y-3 border-t border-dashed border-slate-200/80 dark:border-slate-800 pointer-events-none" />

              {data.hours.map((slot) => {
                const pctA = data.scaleMax > 0 ? Math.round((slot.countA / data.scaleMax) * 100) : 0;
                const pctB = data.scaleMax > 0 ? Math.round((slot.countB / data.scaleMax) * 100) : 0;
                const isHovered = hoveredHour === slot.hour;

                return (
                  <div
                    key={slot.hour}
                    onMouseEnter={() => setHoveredHour(slot.hour)}
                    onMouseLeave={() => setHoveredHour(null)}
                    onClick={() => setHoveredHour(isHovered ? null : slot.hour)}
                    className={`relative flex-1 h-full flex flex-col justify-end items-center rounded-t-md transition-colors cursor-pointer ${
                      isHovered ? 'bg-slate-100/80 dark:bg-slate-800/60' : ''
                    }`}
                    title={`${slot.fullRange}\n${displayDateA}: ${slot.countA} IN\n${displayDateB}: ${slot.countB} IN`}
                  >
                    {/* Grouped Pair of Bars */}
                    <div className="w-full h-full flex items-end justify-center gap-[2px] px-0.5">
                      {/* Bar A */}
                      <div className="flex-1 h-full flex flex-col justify-end items-center min-w-[5px] max-w-[12px]">
                        {slot.countA > 0 && (
                          <span className="text-[9px] font-mono font-black text-emerald-600 dark:text-emerald-400 leading-none mb-0.5">
                            {slot.countA}
                          </span>
                        )}
                        <div
                          className={`w-full rounded-t-sm transition-all duration-300 ${
                            slot.countA > 0 ? 'bg-emerald-500 dark:bg-emerald-500' : 'bg-slate-200/70 dark:bg-slate-800/80'
                          }`}
                          style={{ height: slot.countA > 0 ? `${Math.max(pctA, 5)}%` : '2px' }}
                        />
                      </div>

                      {/* Bar B */}
                      <div className="flex-1 h-full flex flex-col justify-end items-center min-w-[5px] max-w-[12px]">
                        {slot.countB > 0 && (
                          <span className="text-[9px] font-mono font-black text-blue-600 dark:text-blue-400 leading-none mb-0.5">
                            {slot.countB}
                          </span>
                        )}
                        <div
                          className={`w-full rounded-t-sm transition-all duration-300 ${
                            slot.countB > 0 ? 'bg-blue-500 dark:bg-blue-500' : 'bg-slate-200/70 dark:bg-slate-800/80'
                          }`}
                          style={{ height: slot.countB > 0 ? `${Math.max(pctB, 5)}%` : '2px' }}
                        />
                      </div>
                    </div>

                    {/* X-Axis Hour Label */}
                    <span
                      className={`absolute -bottom-5 text-[9px] font-mono font-bold whitespace-nowrap ${
                        isHovered
                          ? 'text-slate-900 dark:text-white'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {slot.shortLabel}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
});
