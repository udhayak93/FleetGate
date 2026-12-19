import React, { useState, useMemo, useRef, useEffect, memo } from 'react';
import { BarChart3, Calendar, ArrowLeftRight } from 'lucide-react';
import { formatISTDisplayDate, getISTDateString, getISTHour } from '../../utils/reportCalculator';
import { useLorryData } from '../../context/LorryDataContext';
import { AnimatedNumber, useChartReveal } from '../../utils/gsapMotion';

const START_HOUR = 5;  // 5 AM
const END_HOUR = 19;   // 7 PM
const DEFAULT_Y_AXIS_MAX = 40;
const DEFAULT_Y_AXIS_TICKS = [40, 35, 30, 25, 20, 15, 10, 5, 0];

const HOUR_SLOTS = Array.from({ length: END_HOUR - START_HOUR + 1 }, (_, idx) => {
  const h = START_HOUR + idx;
  const shortLabel = h < 12 ? `${h} AM` : h === 12 ? '12 PM' : `${h - 12} PM`;
  const rangeStart = h < 12 ? `${h}:00 AM` : h === 12 ? '12:00 PM' : `${h - 12}:00 PM`;
  const rangeEnd = h < 12 ? `${h}:59 AM` : h === 12 ? '12:59 PM' : `${h - 12}:59 PM`;
  return {
    hour: h,
    shortLabel,
    fullRange: `${rangeStart} – ${rangeEnd}`
  };
});

const HOUR_SLOT_BY_HOUR = new Map(HOUR_SLOTS.map(slot => [slot.hour, slot]));

function getPreviousNonSundayIST(todayIST) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(todayIST || '')) return '';
  const dt = new Date(`${todayIST}T12:00:00+05:30`);
  if (isNaN(dt.getTime())) return '';
  for (let i = 0; i < 7; i++) {
    dt.setUTCDate(dt.getUTCDate() - 1);
    const istDay = new Date(dt.getTime() + 19800000).getUTCDay();
    if (istDay !== 0) {
      return getISTDateString(dt);
    }
  }
  return getISTDateString(dt);
}

function getLastWorkingDayIST(todayIST, movements = []) {
  const calendarPrev = getPreviousNonSundayIST(todayIST);
  if (!todayIST || !Array.isArray(movements) || movements.length === 0) {
    return calendarPrev;
  }
  let latestActivePrev = '';
  for (let i = 0; i < movements.length; i++) {
    const m = movements[i];
    if (!m) continue;
    const rawIn = m.entry_time || m.in_time || m.created_at;
    if (!rawIn) continue;
    const d = m._istDate || getISTDateString(rawIn);
    if (!d || d >= todayIST) continue;
    if (d > latestActivePrev) {
      const checkDt = new Date(`${d}T12:00:00+05:30`);
      const istDow = new Date(checkDt.getTime() + 19800000).getUTCDay();
      if (istDow !== 0) {
        latestActivePrev = d;
      }
    }
  }
  return latestActivePrev || calendarPrev;
}

/**
 * Compute hourly IN-time counts (5 AM to 7 PM IST) for two selected dates in a single O(N) pass.
 * Deduplicates by movement ID / plate+timestamp while counting every valid repeated IN visit once.
 */
export function computeHourlyComparisonData(movements = [], dateA, dateB) {
  const countsA = new Array(24).fill(0);
  const countsB = new Array(24).fill(0);
  let allDayTotalA = 0;
  let allDayTotalB = 0;

  if (Array.isArray(movements) && (dateA || dateB)) {
    const seenIds = new Set();
    const seenKeys = new Set();

    for (let i = 0; i < movements.length; i++) {
      const m = movements[i];
      if (!m) continue;
      const rawIn = m.entry_time || m.in_time || m.created_at;
      if (!rawIn) continue;

      const istDate = m._istDate || getISTDateString(rawIn);
      if (!istDate) continue;

      const matchA = Boolean(dateA && istDate === dateA);
      const matchB = Boolean(dateB && istDate === dateB);
      if (!matchA && !matchB) continue;

      if (m.id) {
        if (seenIds.has(m.id)) continue;
        seenIds.add(m.id);
      } else {
        const ms = typeof m._entryMs === 'number' && m._entryMs > 0 ? m._entryMs : Date.parse(rawIn);
        const plateKey = m.compact_plate || String(m.plate_number || m.vehicle_number || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        const compositeKey = plateKey && !isNaN(ms) ? `${plateKey}:${ms}` : null;
        if (compositeKey) {
          if (seenKeys.has(compositeKey)) continue;
          seenKeys.add(compositeKey);
        }
      }

      if (matchA) allDayTotalA += 1;
      if (matchB) allDayTotalB += 1;

      const hr = typeof m._istHour === 'number' && m._istHour >= 0
        ? m._istHour
        : getISTHour(rawIn);
      if (hr < START_HOUR || hr > END_HOUR) continue;

      if (matchA) countsA[hr] += 1;
      if (matchB) countsB[hr] += 1;
    }
  }

  let totalA = 0;
  let totalB = 0;
  let peakHourA = -1;
  let peakValA = 0;
  let peakHourB = -1;
  let peakValB = 0;

  const hours = HOUR_SLOTS.map((meta) => {
    const a = countsA[meta.hour];
    const b = countsB[meta.hour];
    totalA += a;
    totalB += b;
    if (a > peakValA) {
      peakValA = a;
      peakHourA = meta.hour;
    }
    if (b > peakValB) {
      peakValB = b;
      peakHourB = meta.hour;
    }
    return {
      ...meta,
      countA: a,
      countB: b
    };
  });

  const highestBar = Math.max(peakValA, peakValB);
  const scaleMax = highestBar <= DEFAULT_Y_AXIS_MAX
    ? DEFAULT_Y_AXIS_MAX
    : Math.ceil(highestBar / 10) * 10;
  const yTicks = scaleMax === DEFAULT_Y_AXIS_MAX
    ? DEFAULT_Y_AXIS_TICKS
    : Array.from({ length: 9 }, (_, idx) => Math.round(((8 - idx) / 8) * scaleMax));

  return {
    hours,
    totalA,
    totalB,
    allDayTotalA,
    allDayTotalB,
    scaleMax,
    yTicks,
    peakHourA,
    peakValA,
    peakHourB,
    peakValB
  };
}

export const HourlyLorryComparison = memo(({ movements = [], className = '' }) => {
  const { todayIST, yesterdayIST } = useLorryData();
  const defaultLastWorking = useMemo(
    () => getLastWorkingDayIST(todayIST, movements) || yesterdayIST,
    [todayIST, yesterdayIST, movements]
  );
  const prevDefaultsRef = useRef({ today: todayIST, lastWorking: defaultLastWorking });
  const userEditedARef = useRef(false);
  const userEditedBRef = useRef(false);

  const [dateA, setDateA] = useState(todayIST);
  const [dateB, setDateB] = useState(defaultLastWorking);
  const [hoveredHour, setHoveredHour] = useState(null);

  useEffect(() => {
    const prev = prevDefaultsRef.current;
    if (prev.today !== todayIST || prev.lastWorking !== defaultLastWorking) {
      if (!userEditedARef.current) {
        setDateA(cur => (cur === prev.today ? todayIST : cur));
      }
      if (!userEditedBRef.current) {
        setDateB(cur => (cur === prev.lastWorking ? defaultLastWorking : cur));
      }
      prevDefaultsRef.current = { today: todayIST, lastWorking: defaultLastWorking };
    }
  }, [defaultLastWorking, todayIST]);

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
    userEditedARef.current = true;
    userEditedBRef.current = true;
    setDateA(dateB);
    setDateB(dateA);
  };

  const data = useMemo(() => computeHourlyComparisonData(movements, dateA, dateB), [movements, dateA, dateB]);
  const delta = data.totalA - data.totalB;
  const activeHourInfo = hoveredHour !== null ? data.hours.find(h => h.hour === hoveredHour) || null : null;
  const peakSlotA = data.peakHourA >= 0 ? HOUR_SLOT_BY_HOUR.get(data.peakHourA) : null;
  const peakSlotB = data.peakHourB >= 0 ? HOUR_SLOT_BY_HOUR.get(data.peakHourB) : null;
  const displayDateA = formatISTDisplayDate(dateA);
  const displayDateB = formatISTDisplayDate(dateB);
  const chartPlotRef = useRef(null);
  useChartReveal(chartPlotRef, [dateA, dateB, data.totalA, data.totalB]);

  return (
    <div className={`bg-white dark:bg-[#131C31] border border-slate-200/90 dark:border-[#24324D] rounded-2xl p-5 shadow-xs ${className}`}>
      {/* Header & Date Pickers */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
        <div>
          <h3 className="text-sm font-black uppercase tracking-wider text-slate-900 dark:text-white flex items-center space-x-2">
            <BarChart3 className="w-4 h-4 text-[#F07835]" />
            <span>Hourly Lorry Count Comparison</span>
          </h3>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            Compare actual hourly gate IN entries from 5 AM to 7 PM across two selected dates (IST)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Primary Date Picker (Date A) */}
          <div
            onClick={() => openPicker(dateARef)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') openPicker(dateARef); }}
            className="flex items-center space-x-2 px-3 py-1.5 rounded-xl bg-[#F07835]/10 dark:bg-[#F07835]/15 border border-[#F07835]/30 dark:border-[#F07835]/40 hover:border-[#F07835] transition cursor-pointer"
            title="Select Primary Date (Date A)"
          >
            <span className="w-2.5 h-2.5 rounded-xs bg-[#F07835] shrink-0" />
            <span className="text-[10px] font-black uppercase text-[#C95516] dark:text-[#FF9B62]">Date A:</span>
            <Calendar className="w-3.5 h-3.5 text-[#D15B1B] dark:text-[#FF9B62] shrink-0" />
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
              onChange={(e) => {
                if (e.target.value) {
                  userEditedARef.current = true;
                  setDateA(e.target.value);
                }
              }}
              className="bg-transparent text-xs font-mono font-bold text-slate-900 dark:text-white outline-none cursor-pointer"
            />
          </div>

          <button
            type="button"
            data-gsap-btn
            onClick={handleSwapDates}
            className="p-1.5 rounded-lg border border-slate-200 dark:border-[#24324D] bg-slate-50 dark:bg-[#1B2640] text-slate-500 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:border-[#6555D9] transition cursor-pointer"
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
            className="flex items-center space-x-2 px-3 py-1.5 rounded-xl bg-[#3478E5]/10 dark:bg-[#3478E5]/15 border border-[#3478E5]/30 dark:border-[#3478E5]/40 hover:border-[#3478E5] transition cursor-pointer"
            title="Select Comparison Date (Date B)"
          >
            <span className="w-2.5 h-2.5 rounded-xs bg-[#3478E5] shrink-0" />
            <span className="text-[10px] font-black uppercase text-[#235FC2] dark:text-[#7AB0FF]">Date B:</span>
            <Calendar className="w-3.5 h-3.5 text-[#235FC2] dark:text-[#7AB0FF] shrink-0" />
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
              onChange={(e) => {
                if (e.target.value) {
                  userEditedBRef.current = true;
                  setDateB(e.target.value);
                }
              }}
              className="bg-transparent text-xs font-mono font-bold text-slate-900 dark:text-white outline-none cursor-pointer"
            />
          </div>
        </div>
      </div>

      {/* Legend & Summary KPI Strip */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center space-x-1.5 px-2.5 py-1 rounded-lg bg-[#F07835]/10 border border-[#F07835]/25">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#F07835]" />
            <span className="font-bold text-[#C95516] dark:text-[#FF9B62]">{displayDateA}:</span>
            <span className="font-mono font-black text-slate-900 dark:text-white"><AnimatedNumber value={data.totalA} /> IN</span>
            {data.allDayTotalA > data.totalA && (
              <span className="text-[10px] text-slate-500 dark:text-slate-400">
                (24h: {data.allDayTotalA})
              </span>
            )}
            {peakSlotA && (
              <span className="text-[10px] text-slate-500 dark:text-slate-400">
                (Peak {peakSlotA.shortLabel}: {data.peakValA})
              </span>
            )}
          </div>

          <div className="flex items-center space-x-1.5 px-2.5 py-1 rounded-lg bg-[#3478E5]/10 border border-[#3478E5]/25">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#3478E5]" />
            <span className="font-bold text-[#235FC2] dark:text-[#7AB0FF]">{displayDateB}:</span>
            <span className="font-mono font-black text-slate-900 dark:text-white"><AnimatedNumber value={data.totalB} /> IN</span>
            {data.allDayTotalB > data.totalB && (
              <span className="text-[10px] text-slate-500 dark:text-slate-400">
                (24h: {data.allDayTotalB})
              </span>
            )}
            {peakSlotB && (
              <span className="text-[10px] text-slate-500 dark:text-slate-400">
                (Peak {peakSlotB.shortLabel}: {data.peakValB})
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

      {/* Grouped Bar Chart Canvas (X: 5 AM – 7 PM, Y: 0 – scaleMax) */}
      <div ref={chartPlotRef} className="mt-4 overflow-x-auto pb-1">
        <div className="min-w-[660px] pt-4">
          <div className="flex items-stretch">
            {/* Y-Axis Scale Column */}
            <div className="w-9 pr-2 h-60 relative text-right text-[10px] font-mono font-semibold text-slate-400 dark:text-slate-500 select-none shrink-0">
              {data.yTicks.map((tick) => {
                const topPct = ((data.scaleMax - tick) / data.scaleMax) * 100;
                return (
                  <span
                    key={tick}
                    className="absolute right-2 -translate-y-1/2 leading-none"
                    style={{ top: `${topPct}%` }}
                  >
                    {tick}
                  </span>
                );
              })}
            </div>

            {/* Plot Area + Exact Interval Gridlines */}
            <div className="flex-1 flex flex-col">
              <div className="relative h-60 border-b border-l border-slate-200 dark:border-slate-700/80 flex items-end justify-between gap-1.5 px-2">
                {/* Horizontal Dashed Gridlines */}
                {data.yTicks.filter(t => t > 0).map((tick) => {
                  const topPct = ((data.scaleMax - tick) / data.scaleMax) * 100;
                  return (
                    <div
                      key={tick}
                      className="absolute inset-x-0 border-t border-dashed border-slate-200/80 dark:border-slate-800 pointer-events-none"
                      style={{ top: `${topPct}%` }}
                    />
                  );
                })}

                {data.hours.map((slot) => {
                  const pctA = Math.min(100, (slot.countA / data.scaleMax) * 100);
                  const pctB = Math.min(100, (slot.countB / data.scaleMax) * 100);
                  const isHovered = hoveredHour === slot.hour;

                  return (
                    <div
                      key={slot.hour}
                      data-hour={slot.hour}
                      onMouseEnter={() => setHoveredHour(slot.hour)}
                      onMouseLeave={() => setHoveredHour(null)}
                      onClick={() => setHoveredHour(isHovered ? null : slot.hour)}
                      className={`relative z-10 flex-1 h-full flex items-end justify-center gap-[3px] px-0.5 rounded-t-md transition-colors cursor-pointer ${
                        isHovered ? 'bg-slate-100/80 dark:bg-[#1B2640]/80' : ''
                      }`}
                      title={`${slot.fullRange}\n${displayDateA}: ${slot.countA} IN\n${displayDateB}: ${slot.countB} IN`}
                    >
                      {/* Bar A */}
                      <div className="flex-1 h-full flex flex-col justify-end items-center min-w-[6px] max-w-[14px]">
                        {slot.countA > 0 && (
                          <span className="text-[9px] font-mono font-black text-[#D15B1B] dark:text-[#FF9B62] leading-none mb-0.5">
                            {slot.countA}
                          </span>
                        )}
                        <div
                          data-gsap-bar
                          className={`w-full rounded-t-sm transition-colors duration-300 ${
                            slot.countA > 0 ? 'bg-[#F07835]' : 'bg-slate-200/70 dark:bg-[#24324D]/70'
                          }`}
                          style={{ height: slot.countA > 0 ? `${Math.max(pctA, 1.5)}%` : '2px' }}
                        />
                      </div>

                      {/* Bar B */}
                      <div className="flex-1 h-full flex flex-col justify-end items-center min-w-[6px] max-w-[14px]">
                        {slot.countB > 0 && (
                          <span className="text-[9px] font-mono font-black text-[#235FC2] dark:text-[#7AB0FF] leading-none mb-0.5">
                            {slot.countB}
                          </span>
                        )}
                        <div
                          data-gsap-bar
                          className={`w-full rounded-t-sm transition-colors duration-300 ${
                            slot.countB > 0 ? 'bg-[#3478E5]' : 'bg-slate-200/70 dark:bg-[#24324D]/70'
                          }`}
                          style={{ height: slot.countB > 0 ? `${Math.max(pctB, 1.5)}%` : '2px' }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* X-Axis Hour Labels (5 AM to 7 PM) */}
              <div className="flex items-center justify-between gap-1.5 px-2 pt-2">
                {data.hours.map((slot) => {
                  const isHovered = hoveredHour === slot.hour;
                  return (
                    <button
                      key={slot.hour}
                      type="button"
                      onClick={() => setHoveredHour(isHovered ? null : slot.hour)}
                      className={`flex-1 text-center text-[10px] font-mono font-bold whitespace-nowrap cursor-pointer ${
                        isHovered
                          ? 'text-slate-900 dark:text-white'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {slot.shortLabel}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
});
