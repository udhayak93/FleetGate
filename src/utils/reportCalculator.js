/**
 * FleetGate Report & Analytics Calculation Engine
 * Handles accurate IST (Indian Standard Time) calculations,
 * distinct trip-wise counts, vehicle grouping, and weekly summaries.
 */

const IST_DATE_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
});

const IST_TIME_FORMATTER = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  hour: '2-digit',
  minute: '2-digit',
  hour12: true
});

const IST_DISPLAY_DATE_FORMATTER = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  day: '2-digit',
  month: 'short',
  year: 'numeric'
});

const IST_OFFSET_MS = 19800000; // Fixed UTC+05:30 (no DST)

/**
 * Returns YYYY-MM-DD string in Indian Standard Time (Asia/Kolkata)
 */
export function getISTDateString(dateInput) {
  if (!dateInput) return '';
  const ms = typeof dateInput === 'number'
    ? dateInput
    : (dateInput instanceof Date ? dateInput.getTime() : Date.parse(dateInput));
  if (isNaN(ms)) return '';
  const ist = new Date(ms + IST_OFFSET_MS);
  const y = ist.getUTCFullYear();
  const m = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const d = String(ist.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Returns hour (0-23) in Indian Standard Time (Asia/Kolkata)
 */
export function getISTHour(dateInput) {
  if (!dateInput) return -1;
  const ms = typeof dateInput === 'number'
    ? dateInput
    : (dateInput instanceof Date ? dateInput.getTime() : Date.parse(dateInput));
  if (isNaN(ms)) return -1;
  return new Date(ms + IST_OFFSET_MS).getUTCHours();
}

/**
 * Returns formatted time in IST (e.g. 10:32 AM)
 */
export function formatISTTime(dateInput) {
  if (!dateInput) return '';
  const d = new Date(dateInput);
  if (isNaN(d.getTime())) return '';
  return IST_TIME_FORMATTER.format(d);
}

/**
 * Returns formatted Date & Time in IST (e.g. 22 Nov 2026, 10:32 AM)
 */
export function formatISTDateTime(dateInput) {
  if (!dateInput) return '';
  const d = new Date(dateInput);
  if (isNaN(d.getTime())) return '';
  return `${IST_DISPLAY_DATE_FORMATTER.format(d)}, ${IST_TIME_FORMATTER.format(d)}`;
}

/**
 * Returns display date (e.g. 22 Nov 2026)
 */
export function formatISTDisplayDate(dateInput) {
  if (!dateInput) return '';
  const d = new Date(dateInput);
  if (isNaN(d.getTime())) return String(dateInput);
  return IST_DISPLAY_DATE_FORMATTER.format(d);
}

/**
 * Normalizes vehicle registration number for grouping
 */
export function normalizePlate(plate) {
  return String(plate || '').toUpperCase().replace(/\s+/g, '').trim();
}

/**
 * Calculate complete daily report from movements for a specific date (YYYY-MM-DD in IST)
 */
export function calculateDailyReport(movements, selectedDateStr, customTripTiers = null) {
  if (!selectedDateStr) {
    selectedDateStr = getISTDateString(new Date());
  }

  // 1. Filter movements strictly for the selected date in IST
  const dayMovements = (movements || []).filter(m => {
    const entryDate = getISTDateString(m.entry_time || m.in_time || m.created_at);
    return entryDate === selectedDateStr;
  });

  // 2. Group records by unique normalized vehicle registration number
  const vehicleMap = {}; // compactPlate -> { plate_number, records: [] }

  dayMovements.forEach(m => {
    const rawPlate = m.plate_number || m.vehicle_number || '';
    const compact = normalizePlate(rawPlate);
    if (!compact) return;

    if (!vehicleMap[compact]) {
      vehicleMap[compact] = {
        compact,
        plate_number: rawPlate.trim() || compact,
        records: []
      };
    }
    vehicleMap[compact].records.push(m);
  });

  // 3. Sort each vehicle's movements chronologically & calculate trips
  const vehicleWiseRows = Object.values(vehicleMap).map(v => {
    // Sort chronological by entry_time
    v.records.sort((a, b) => {
      const timeA = new Date(a.entry_time || a.in_time || 0).getTime();
      const timeB = new Date(b.entry_time || b.in_time || 0).getTime();
      return timeA - timeB;
    });

    const totalTrips = v.records.length;

    // Collect remarks
    const remarksList = v.records
      .map(r => r.remarks || r.entry_notes || r.exit_remarks || r.exit_notes || '')
      .filter(Boolean);
    const combinedRemarks = remarksList.length > 0 ? remarksList[0] : '-';

    // Build trip slots for 1st, 2nd, 3rd, 4th, etc.
    const tripSlots = [];
    v.records.forEach((rec, idx) => {
      const inTime = formatISTTime(rec.entry_time || rec.in_time);
      const isExit = rec.exit_time || rec.out_time;
      const outTime = isExit ? formatISTTime(rec.exit_time || rec.out_time) : 'Pending';
      tripSlots.push({
        tripNumber: idx + 1,
        inTime,
        outTime,
        status: isExit ? 'OUT' : 'IN',
        remarks: rec.remarks || rec.entry_notes || ''
      });
    });

    return {
      plate_number: v.plate_number,
      compact: v.compact,
      total_trips: totalTrips,
      remarks: combinedRemarks,
      trips: tripSlots,
      trip1: tripSlots[0] ? `IN: ${tripSlots[0].inTime} | OUT: ${tripSlots[0].outTime}` : '-',
      trip2: tripSlots[1] ? `IN: ${tripSlots[1].inTime} | OUT: ${tripSlots[1].outTime}` : '-',
      trip3: tripSlots[2] ? `IN: ${tripSlots[2].inTime} | OUT: ${tripSlots[2].outTime}` : '-',
      trip4: tripSlots[3] ? `IN: ${tripSlots[3].inTime} | OUT: ${tripSlots[3].outTime}` : '-',
      has5Plus: totalTrips >= 5,
      records: v.records
    };
  });

  // Sort vehicle rows by plate number alphabetically
  vehicleWiseRows.sort((a, b) => a.plate_number.localeCompare(b.plate_number));

  // 4. Calculate STRICT distinct Trip-Wise Vehicle Counts
  // Every vehicle is counted ONLY ONCE in its final trip category
  let trips1 = 0; // exactly 1 trip
  let trips2 = 0; // exactly 2 trips
  let trips3 = 0; // exactly 3 trips
  let trips4 = 0; // exactly 4 trips
  let trips5 = 0; // exactly 5 trips
  let trips6 = 0; // exactly 6 trips
  let trips7 = 0; // exactly 7 trips
  let trips8Plus = 0; // 8 or more trips
  let trips5Plus = 0; // 5 or more trips (backward compatibility)
  const tierCounts = {};

  const activeTiers = Array.isArray(customTripTiers) && customTripTiers.length > 0
    ? customTripTiers.map(t => typeof t === 'number'
        ? { tier: t, label: `${t}${t === 1 ? 'st' : t === 2 ? 'nd' : t === 3 ? 'rd' : 'th'} Trip` }
        : { tier: t.tier || 1, label: t.label || `${t.tier}th Trip` })
    : [
        { tier: 1, label: '1st Trip' },
        { tier: 2, label: '2nd Trip' },
        { tier: 3, label: '3rd Trip' },
        { tier: 4, label: '4th Trip' },
        { tier: 5, label: '5th Trip' }
      ];
  const configuredTierSet = new Set(activeTiers.map(t => t.tier));
  const maxTier = activeTiers.length > 0
    ? Math.max(...activeTiers.map(t => t.tier))
    : 5;

  vehicleWiseRows.forEach(v => {
    const t = v.total_trips;
    tierCounts[t] = (tierCounts[t] || 0) + 1;
    if (t === 1) trips1++;
    else if (t === 2) trips2++;
    else if (t === 3) trips3++;
    else if (t === 4) trips4++;
    else if (t === 5) trips5++;
    else if (t === 6) trips6++;
    else if (t === 7) trips7++;
    
    if (t >= 5) trips5Plus++;
    if (t > 0 && !configuredTierSet.has(t)) trips8Plus++;
  });

  const totalUniqueVehicles = vehicleWiseRows.length;
  const totalTrips = dayMovements.length;

  let totalIn = 0;
  let totalOut = 0;
  let pendingOut = 0;

  dayMovements.forEach(m => {
    totalIn++;
    const hasExited = (m.exit_time || m.out_time) && m.status !== 'inside' && m.status !== 'IN' && !m.is_active_inside;
    if (hasExited) {
      totalOut++;
    } else {
      pendingOut++;
    }
  });

  // Calculate 2+ Trips and Inside Now for the selected date
  const multiTripVehiclesCount = totalUniqueVehicles - trips1;
  const insideNowCount = pendingOut;

  // Build sorted individual lorry records with accurate visit trip numbers
  // Group by plate to find chronological visit index for each record
  const plateVisitsMap = {};
  // Sort day movements by entry time
  const sortedDayMovements = [...dayMovements].sort((a, b) => {
    const timeA = new Date(a.entry_time || a.in_time || 0).getTime();
    const timeB = new Date(b.entry_time || b.in_time || 0).getTime();
    return timeA - timeB;
  });

  const individualRecords = sortedDayMovements.map((m, index) => {
    const rawPlate = m.plate_number || m.vehicle_number || '';
    const compact = normalizePlate(rawPlate);
    plateVisitsMap[compact] = (plateVisitsMap[compact] || 0) + 1;
    const visitTripNumber = m.trip_number || m.visit_number || plateVisitsMap[compact];

    const hasExited = (m.exit_time || m.out_time) && m.status !== 'inside' && m.status !== 'IN' && !m.is_active_inside;
    const statusText = hasExited ? 'Completed' : 'Inside';
    const vehicleType = m.wheel_type || m.vehicle_type || '12 Wheel';
    const inTimeFormatted = formatISTDateTime(m.entry_time || m.in_time || m.created_at);
    const outTimeFormatted = hasExited ? formatISTDateTime(m.exit_time || m.out_time) : 'Pending OUT';
    const locationOrRemarks = m.remarks || m.entry_notes || m.location || m.gate || m.exit_remarks || m.exit_notes || '-';

    return {
      index: index + 1,
      id: m.id,
      plate_number: rawPlate.trim() || compact,
      compact,
      vehicle_type: vehicleType,
      wheel_type: vehicleType,
      trip_number: visitTripNumber,
      trip_label: `Trip ${visitTripNumber}`,
      entry_time: m.entry_time || m.in_time,
      in_time_formatted: inTimeFormatted,
      exit_time: m.exit_time || m.out_time,
      out_time_formatted: outTimeFormatted,
      status: statusText,
      is_inside: !hasExited,
      remarks: locationOrRemarks,
      raw: m
    };
  });

  return {
    date: selectedDateStr,
    displayDate: formatISTDisplayDate(selectedDateStr),
    totalUniqueVehicles,
    totalTrips,
    totalIn,
    totalOut,
    pendingOut,
    multiTripVehiclesCount,
    insideNowCount,
    tripCategories: {
      trips1,
      trips2,
      trips3,
      trips4,
      trips5,
      trips6,
      trips7,
      trips8Plus,
      trips5Plus,
      tierCounts,
      configuredTiers: activeTiers,
      maxTier
    },
    vehicleWiseRows,
    individualRecords,
    rawMovements: dayMovements
  };
}

/**
 * Calculate weekly report from movements for a week range (weekStart to weekEnd YYYY-MM-DD in IST)
 */
export function calculateWeeklyReport(movements, weekStartStr, weekEndStr, customTripTiers = null) {
  // If not provided, calculate current week Monday to Sunday in IST
  if (!weekStartStr || !weekEndStr) {
    const today = new Date();
    const currentIST = getISTDateString(today);
    // Find Monday of current week
    const d = new Date(currentIST);
    const day = d.getDay();
    const diff = d.getDate() - day + (day === 0 ? -6 : 1); // adjust when day is sunday
    const monday = new Date(d.setDate(diff));
    const sunday = new Date(monday);
    sunday.setDate(monday.getDate() + 6);

    weekStartStr = getISTDateString(monday);
    weekEndStr = getISTDateString(sunday);
  }

  // Filter movements within week range in IST
  const weekMovements = (movements || []).filter(m => {
    const dateStr = getISTDateString(m.entry_time || m.in_time || m.created_at);
    return dateStr >= weekStartStr && dateStr <= weekEndStr;
  });

  // Generate 7-day array
  const dailyBreakdown = [];
  const start = new Date(weekStartStr);
  for (let i = 0; i < 7; i++) {
    const cur = new Date(start);
    cur.setDate(start.getDate() + i);
    const dateStr = getISTDateString(cur);
    const dayName = cur.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'Asia/Kolkata' });

    const dayReport = calculateDailyReport(weekMovements, dateStr, customTripTiers);
    dailyBreakdown.push({
      date: dateStr,
      dayName,
      displayDate: dayReport.displayDate,
      uniqueVehicles: dayReport.totalUniqueVehicles,
      totalTrips: dayReport.totalTrips,
      totalIn: dayReport.totalIn,
      totalOut: dayReport.totalOut,
      pendingOut: dayReport.pendingOut,
      tripCategories: dayReport.tripCategories
    });
  }

  // Vehicle-wise weekly breakdown
  const vehicleMap = {};
  weekMovements.forEach(m => {
    const rawPlate = m.plate_number || m.vehicle_number || '';
    const compact = normalizePlate(rawPlate);
    if (!compact) return;

    if (!vehicleMap[compact]) {
      vehicleMap[compact] = {
        compact,
        plate_number: rawPlate.trim() || compact,
        total_trips: 0,
        day_counts: {},
        records: []
      };
    }
    const dStr = getISTDateString(m.entry_time || m.in_time || m.created_at);
    vehicleMap[compact].day_counts[dStr] = (vehicleMap[compact].day_counts[dStr] || 0) + 1;
    vehicleMap[compact].total_trips++;
    vehicleMap[compact].records.push(m);
  });

  const vehicleSummaries = Object.values(vehicleMap).sort((a, b) => b.total_trips - a.total_trips);

  // Overall distinct trip category for the whole week
  let trips1 = 0;
  let trips2 = 0;
  let trips3 = 0;
  let trips4 = 0;
  let trips5 = 0;
  let trips6 = 0;
  let trips7 = 0;
  let trips8Plus = 0;
  let trips5Plus = 0;
  const tierCounts = {};

  vehicleSummaries.forEach(v => {
    const t = v.total_trips;
    tierCounts[t] = (tierCounts[t] || 0) + 1;
    if (t === 1) trips1++;
    else if (t === 2) trips2++;
    else if (t === 3) trips3++;
    else if (t === 4) trips4++;
    else if (t === 5) trips5++;
    else if (t === 6) trips6++;
    else if (t === 7) trips7++;
    
    if (t >= 5) trips5Plus++;
    if (t >= 8) trips8Plus++;
  });

  const totalUniqueVehicles = vehicleSummaries.length;
  const totalTrips = weekMovements.length;

  return {
    weekStart: weekStartStr,
    weekEnd: weekEndStr,
    displayStart: formatISTDisplayDate(weekStartStr),
    displayEnd: formatISTDisplayDate(weekEndStr),
    totalUniqueVehicles,
    totalTrips,
    dailyBreakdown,
    tripCategories: {
      trips1,
      trips2,
      trips3,
      trips4,
      trips5,
      trips6,
      trips7,
      trips8Plus,
      trips5Plus,
      tierCounts,
      maxTier: 7
    },
    vehicleSummaries
  };
}

/**
 * Reconstructs historical movement rows from archived weekly_summaries and merges them
 * non-destructively with live movements, preventing duplicate counting across live/archive
 * boundaries and across overlapping archived week snapshots.
 */
export function reconstructArchivedMovements(weeklySummaries = [], liveMovements = [], locationFilter = null) {
  const normFilter =
    locationFilter && String(locationFilter).toUpperCase() !== 'ALL'
      ? (String(locationFilter).trim().toUpperCase().replace(/[^A-Z0-9]/g, '') === 'SITEB' ? 'Site B' : 'Site A')
      : null;

  const baseLive = normFilter
    ? (liveMovements || []).filter(m => (m.location || 'Site A') === normFilter)
    : (liveMovements || []);

  if (!Array.isArray(weeklySummaries) || weeklySummaries.length === 0) {
    return baseLive;
  }

  const seenIds = new Set();
  const seenCompTimeKeys = new Set();
  const liveCountByAllDates = new Map();

  for (let i = 0; i < (liveMovements || []).length; i++) {
    const m = liveMovements[i];
    if (!m) continue;
    if (m.id) seenIds.add(m.id);
    const compact = normalizePlate(m.compact_plate || m.plate_number || m.vehicle_number || '');
    const rawIn = m.entry_time || m.in_time || m.created_at;
    const ms = rawIn ? (typeof rawIn === 'number' ? rawIn : Date.parse(rawIn)) : NaN;
    if (compact && !isNaN(ms)) {
      seenCompTimeKeys.add(`${compact}:${ms}`);
    }
    const dStr = m._istDate || getISTDateString(rawIn);
    if (dStr) {
      liveCountByAllDates.set(dStr, (liveCountByAllDates.get(dStr) || 0) + 1);
    }
  }

  // Process newest archived snapshots first so edited/re-generated weeks supersede stale legacy snapshots
  const orderedSummaries = [...weeklySummaries].sort((a, b) => {
    const ta = Date.parse(a?.archived_at || a?.generated_at || '') || 0;
    const tb = Date.parse(b?.archived_at || b?.generated_at || '') || 0;
    if (tb !== ta) return tb - ta;
    return String(b?.week_end || '').localeCompare(String(a?.week_end || ''));
  });

  // Compute expected total trips per date from the newest summary covering that date
  const expectedCountByDate = new Map();
  for (let w = 0; w < orderedSummaries.length; w++) {
    const summary = orderedSummaries[w];
    if (Array.isArray(summary?.daily_breakdown) && summary.daily_breakdown.length > 0) {
      for (let i = 0; i < summary.daily_breakdown.length; i++) {
        const d = summary.daily_breakdown[i];
        if (d?.date && !expectedCountByDate.has(d.date)) {
          expectedCountByDate.set(d.date, Number(d.totalTrips || 0));
        }
      }
    } else if (Array.isArray(summary?.vehicle_summaries)) {
      const localCounts = new Map();
      for (let vIdx = 0; vIdx < summary.vehicle_summaries.length; vIdx++) {
        const recs = summary.vehicle_summaries[vIdx]?.records || [];
        for (let rIdx = 0; rIdx < recs.length; rIdx++) {
          const entryRaw = recs[rIdx]?.entry_time || recs[rIdx]?.in_time;
          const dStr = entryRaw ? getISTDateString(entryRaw) : '';
          if (dStr) localCounts.set(dStr, (localCounts.get(dStr) || 0) + 1);
        }
      }
      for (const [dStr, cnt] of localCounts.entries()) {
        if (!expectedCountByDate.has(dStr)) expectedCountByDate.set(dStr, cnt);
      }
    }
  }

  const archivedCountAllDates = new Map();
  const archivedRows = [];

  for (let w = 0; w < orderedSummaries.length; w++) {
    const summary = orderedSummaries[w];
    const vehicles = summary?.vehicle_summaries;
    if (!Array.isArray(vehicles)) continue;

    for (let vIdx = 0; vIdx < vehicles.length; vIdx++) {
      const v = vehicles[vIdx];
      const rawPlate = (v?.plate_number || v?.compact || '').trim();
      const compact = normalizePlate(v?.compact || rawPlate);
      const recs = v?.records;
      if (!Array.isArray(recs)) continue;

      for (let rIdx = 0; rIdx < recs.length; rIdx++) {
        const rec = recs[rIdx];
        if (!rec) continue;
        const entryRaw = rec.entry_time || rec.in_time;
        const ms = entryRaw ? (typeof entryRaw === 'number' ? entryRaw : Date.parse(entryRaw)) : NaN;
        if (isNaN(ms)) continue;

        const dStr = getISTDateString(ms);
        const liveForDate = liveCountByAllDates.get(dStr) || 0;
        const archForDate = archivedCountAllDates.get(dStr) || 0;
        const expectedForDate = expectedCountByDate.get(dStr);
        // If live DB + already-reconstructed rows already fulfill this date's expected count,
        // do not inject stale pre-edit records from an older overlapping weekly archive snapshot.
        if (dStr && expectedForDate !== undefined && (liveForDate + archForDate) >= expectedForDate) {
          continue;
        }

        const key = compact ? `${compact}:${ms}` : null;
        if ((rec.id && seenIds.has(rec.id)) || (key && seenCompTimeKeys.has(key))) {
          continue;
        }
        if (rec.id) seenIds.add(rec.id);
        if (key) seenCompTimeKeys.add(key);
        if (dStr) {
          archivedCountAllDates.set(dStr, archForDate + 1);
        }

        const recLoc = String(rec.location || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '') === 'SITEB'
          ? 'Site B'
          : 'Site A';
        if (normFilter && recLoc !== normFilter) continue;

        const exitRaw = rec.exit_time || rec.out_time || null;
        const hasExited = Boolean(exitRaw) && rec.status !== 'inside' && rec.status !== 'IN' && rec.is_active_inside !== true;
        const hr = getISTHour(ms);

        archivedRows.push({
          id: rec.id || `arch_${compact}_${ms}`,
          plate_number: rec.plate_number || rawPlate || compact,
          vehicle_number: rec.plate_number || rawPlate || compact,
          compact_plate: compact,
          location: recLoc,
          entry_time: new Date(ms).toISOString(),
          in_time: new Date(ms).toISOString(),
          exit_time: exitRaw,
          out_time: exitRaw,
          status: hasExited ? 'OUT' : 'IN',
          is_active_inside: !hasExited,
          team: rec.team || 'Team 1',
          team_name: rec.team_name || rec.team || 'Team 1',
          wheel_type: rec.wheel_type || rec.vehicle_type || '12 Wheel',
          vehicle_type: rec.vehicle_type || rec.wheel_type || '12 Wheel Tipper',
          staff_name: rec.staff_name || 'Gate Staff',
          remarks: rec.remarks || '',
          entry_notes: rec.remarks || '',
          exit_remarks: rec.exit_remarks || '',
          exit_notes: rec.exit_remarks || '',
          _istDate: dStr,
          _istHour: hr,
          is_archived: true
        });
      }
    }
  }

  return archivedRows.length > 0 ? [...baseLive, ...archivedRows] : baseLive;
}
