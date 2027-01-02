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
  return String(plate || '').toUpperCase().replace(/[^A-Z0-9]/g, '').trim();
}

/**
 * Extracts epoch ms of the earliest valid IN timestamp for a movement.
 * Standalone OUT-only records without IN are ignored.
 */
export function extractMovementEntryMs(m) {
  if (!m || m.is_deleted) return NaN;
  const rawIn = m.entry_time || m.in_time || (!m.exit_time && !m.out_time ? m.created_at : null);
  if (!rawIn) return NaN;
  if (typeof m._entryMs === 'number' && !isNaN(m._entryMs) && m._entryMs > 0) return m._entryMs;
  if (rawIn instanceof Date) return isNaN(rawIn.getTime()) ? NaN : rawIn.getTime();
  if (typeof rawIn === 'number') return isNaN(rawIn) ? NaN : rawIn;
  const parsed = Date.parse(rawIn);
  return isNaN(parsed) ? NaN : parsed;
}

/**
 * Builds a global map of normalized vehicle plate -> earliest valid IN entry site across Sites A-E.
 * Always operates on global vehicle history (live + archived across all sites), never site-filtered slices.
 */
export function buildGlobalFirstEntrySiteMap(globalMovements = []) {
  const firstSiteMap = new Map();
  if (!Array.isArray(globalMovements) || globalMovements.length === 0) return firstSiteMap;

  for (let i = 0; i < globalMovements.length; i++) {
    const m = globalMovements[i];
    if (!m || m.is_deleted) continue;

    const entryMs = extractMovementEntryMs(m);
    if (isNaN(entryMs)) continue;

    const rawPlate = m.plate_number || m.vehicle_number || '';
    const compact = m.compact_plate && /^[A-Z0-9]+$/.test(m.compact_plate)
      ? m.compact_plate
      : normalizePlate(rawPlate);
    if (!compact) continue;

    const site = normalizeSiteName(m.location);
    if (site === 'UNIQUE') continue;
    const prev = firstSiteMap.get(compact);
    if (!prev || entryMs < prev.entryMs || (entryMs === prev.entryMs && site.localeCompare(prev.site) < 0)) {
      firstSiteMap.set(compact, { site, entryMs });
    }
  }
  return firstSiteMap;
}

/**
 * Splits distinct unique vehicle counts across Sites A-E vs UNIQUE for a movement subset.
 * - Sites A-E unique count excludes UNIQUE site vehicles.
 * - W/O Unique Vehicle Count equals distinct vehicles visiting UNIQUE only.
 */
export function splitGlobalUniqueVehicleCounts(filteredMovements = [], siteFilter = 'ALL', globalFirstSiteMap = null) {
  const aToEPlates = new Set();
  const uniqueSitePlates = new Set();
  for (let i = 0; i < (filteredMovements || []).length; i++) {
    const m = filteredMovements[i];
    if (!m || m.is_deleted) continue;
    const rawPlate = m.plate_number || m.vehicle_number || '';
    const compact = m.compact_plate && /^[A-Z0-9]+$/.test(m.compact_plate)
      ? m.compact_plate
      : normalizePlate(rawPlate);
    if (!compact) continue;
    const site = normalizeSiteName(m.location);
    if (site === 'UNIQUE') {
      uniqueSitePlates.add(compact);
    } else {
      aToEPlates.add(compact);
    }
  }

  const normalizedFilter = siteFilter && String(siteFilter).toUpperCase() !== 'ALL'
    ? normalizeSiteName(siteFilter)
    : 'ALL';

  const resolvedMap =
    globalFirstSiteMap instanceof Map
      ? globalFirstSiteMap
      : buildGlobalFirstEntrySiteMap(filteredMovements);

  let aToECount = aToEPlates.size;
  if (normalizedFilter !== 'ALL' && normalizedFilter !== 'UNIQUE') {
    aToECount = 0;
    aToEPlates.forEach((compact) => {
      const firstEntry = resolvedMap.get(compact);
      if (firstEntry && firstEntry.site === normalizedFilter) {
        aToECount += 1;
      }
    });
  } else if (normalizedFilter === 'UNIQUE') {
    aToECount = 0;
  }

  const woUniqueCount = (normalizedFilter === 'ALL' || normalizedFilter === 'UNIQUE')
    ? uniqueSitePlates.size
    : 0;

  return {
    aToEUniqueCount: aToECount,
    woUniqueCount,
    scopedUniqueCount: normalizedFilter === 'UNIQUE' ? woUniqueCount : aToECount
  };
}

/**
 * Counts unique valid vehicles independently per site for Today's operational IST date:
 * - Each Site A–E counts distinct normalized valid plates that have completed Permit Verification at that site today.
 *   Vehicles with pending or incomplete Permit Verification are excluded.
 * - All Sites (ALL) equals Site A + Site B + Site C + Site D + Site E (excluding UNIQUE), matching the Permit Verified Vehicle Count.
 * - Site UNIQUE remains completely separate in woUniqueCount (permit-free).
 */
export function countPerSiteUniqueVehicles(movements = [], siteFilter = 'ALL') {
  const sitePlateSets = {
    'Site A': new Set(),
    'Site B': new Set(),
    'Site C': new Set(),
    'Site D': new Set(),
    'Site E': new Set(),
    'UNIQUE': new Set()
  };

  for (let i = 0; i < (movements || []).length; i++) {
    const m = movements[i];
    if (!m || m.is_deleted) continue;
    const rawPlate = m.plate_number || m.vehicle_number || '';
    const compact = m.compact_plate && /^[A-Z0-9]+$/.test(m.compact_plate)
      ? m.compact_plate
      : normalizePlate(rawPlate);
    if (!compact) continue;
    const site = normalizeSiteName(m.location);
    if (site !== 'UNIQUE') {
      const pStatus = String(m.permit_status || '').toUpperCase();
      // Eligible if explicitly VERIFIED, or a legitimate subsequent trip with valid prior Permit Verification (permit_verified === true)
      const isPermitVerified = pStatus === 'VERIFIED' || m.permit_verified === true;
      if (!isPermitVerified) continue;
    }
    if (!sitePlateSets[site]) sitePlateSets[site] = new Set();
    sitePlateSets[site].add(compact);
  }

  const bySite = {};
  let aToESum = 0;
  for (const [site, set] of Object.entries(sitePlateSets)) {
    bySite[site] = set.size;
    if (site !== 'UNIQUE') aToESum += set.size;
  }

  const normalizedFilter = siteFilter && String(siteFilter).toUpperCase() !== 'ALL'
    ? normalizeSiteName(siteFilter)
    : 'ALL';

  const aToEUniqueCount = normalizedFilter === 'ALL'
    ? aToESum
    : (normalizedFilter === 'UNIQUE' ? 0 : (bySite[normalizedFilter] || 0));
  const woUniqueCount = (normalizedFilter === 'ALL' || normalizedFilter === 'UNIQUE')
    ? (bySite['UNIQUE'] || 0)
    : 0;

  return {
    bySite,
    aToEUniqueCount,
    woUniqueCount,
    scopedUniqueCount: normalizedFilter === 'UNIQUE' ? woUniqueCount : aToEUniqueCount
  };
}

/**
 * Counts unique vehicles in a filtered movement subset using global first-ever entry site rules:
 * - All Sites: counts each distinct normalized vehicle once across Sites A-E (excluding UNIQUE).
 * - UNIQUE: counts distinct normalized vehicles visiting UNIQUE.
 * - Specific Site A-E: assigns 1 only to vehicles whose earliest valid IN across Sites A-E was Site X.
 */
export function countGlobalScopedUniqueVehicles(filteredMovements = [], siteFilter = 'ALL', globalFirstSiteMap = null) {
  return splitGlobalUniqueVehicleCounts(filteredMovements, siteFilter, globalFirstSiteMap).scopedUniqueCount;
}

/**
 * Calculate complete daily report from movements for a specific date (YYYY-MM-DD in IST)
 */
function computeVehicleBucketsForSubset(subsetMovements = [], activeTiers = [], configuredTierSet = new Set()) {
  const vehicleMap = {};
  for (let i = 0; i < subsetMovements.length; i++) {
    const m = subsetMovements[i];
    const rawPlate = m.plate_number || m.vehicle_number || '';
    const compact = normalizePlate(rawPlate);
    if (!compact) continue;
    if (!vehicleMap[compact]) {
      vehicleMap[compact] = {
        compact,
        plate_number: rawPlate.trim() || compact,
        records: []
      };
    }
    vehicleMap[compact].records.push(m);
  }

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

  const rows = Object.values(vehicleMap).map(v => {
    v.records.sort((a, b) => {
      const timeA = new Date(a.entry_time || a.in_time || 0).getTime();
      const timeB = new Date(b.entry_time || b.in_time || 0).getTime();
      return timeA - timeB;
    });
    const totalTrips = v.records.length;
    tierCounts[totalTrips] = (tierCounts[totalTrips] || 0) + 1;
    if (totalTrips === 1) trips1++;
    else if (totalTrips === 2) trips2++;
    else if (totalTrips === 3) trips3++;
    else if (totalTrips === 4) trips4++;
    else if (totalTrips === 5) trips5++;
    else if (totalTrips === 6) trips6++;
    else if (totalTrips === 7) trips7++;
    if (totalTrips >= 5) trips5Plus++;
    if (totalTrips > 0 && !configuredTierSet.has(totalTrips)) trips8Plus++;

    const remarksList = v.records
      .map(r => r.remarks || r.entry_notes || r.exit_remarks || r.exit_notes || '')
      .filter(Boolean);
    const combinedRemarks = remarksList.length > 0 ? remarksList[0] : '-';

    const latestRec = v.records[v.records.length - 1] || {};
    const latestExit = latestRec.exit_time || latestRec.out_time;
    const latestExited = Boolean(latestExit && latestRec.status !== 'inside' && latestRec.status !== 'IN' && !latestRec.is_active_inside);
    const latestInRaw = latestRec.entry_time || latestRec.in_time || latestRec.created_at;
    const latestInMs = latestInRaw ? (Date.parse(latestInRaw) || 0) : 0;
    const latestSite = normalizeSiteName(latestRec.location);
    const latestRemarks = (latestRec.remarks || latestRec.entry_notes || latestRec.exit_remarks || latestRec.exit_notes || '').trim() || combinedRemarks;

    const tripSlots = [];
    v.records.forEach((rec, idx) => {
      const inTime = formatISTTime(rec.entry_time || rec.in_time);
      const isExit = rec.exit_time || rec.out_time;
      const outTime = isExit ? formatISTTime(rec.exit_time || rec.out_time) : 'Pending';
      tripSlots.push({
        tripNumber: rec.trip_number || rec.visit_number || (idx + 1),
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
      records: v.records,
      drilldownSummary: {
        key: `${latestSite}::${v.compact}::${totalTrips}`,
        movementId: latestRec.id || '',
        plateNumber: v.plate_number,
        compact: v.compact,
        site: latestSite,
        tripNumber: totalTrips,
        globalTripNumber: Number(latestRec.trip_number || latestRec.visit_number || totalTrips) || totalTrips,
        inDateTime: formatISTDateTime(latestInRaw),
        outDateTime: latestExited ? formatISTDateTime(latestExit) : 'Pending OUT',
        inTimeMs: latestInMs,
        teamName: latestRec.team_name || latestRec.team || 'Team 1',
        remarks: latestRemarks || '-',
        currentStatus: latestExited ? 'Completed' : 'Inside',
        isInside: !latestExited
      }
    };
  });

  rows.sort((a, b) => a.plate_number.localeCompare(b.plate_number));

  return {
    rows,
    trips1,
    trips2,
    trips3,
    trips4,
    trips5,
    trips6,
    trips7,
    trips8Plus,
    trips5Plus,
    tierCounts
  };
}

export function calculateDailyReport(movements, selectedDateStr, customTripTiers = null, options = null) {
  if (!selectedDateStr) {
    selectedDateStr = getISTDateString(new Date());
  }

  // 1. Filter movements strictly for the selected date in IST (deduplicated against live/archive overlap)
  const seenDayIds = new Set();
  const dayMovements = [];
  for (const m of (movements || [])) {
    if (!m || m.is_deleted) continue;
    if (m.id) {
      if (seenDayIds.has(m.id)) continue;
      seenDayIds.add(m.id);
    }
    const entryDate = getISTDateString(m.entry_time || m.in_time || m.created_at);
    if (entryDate === selectedDateStr) {
      dayMovements.push(m);
    }
  }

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

  // Global vehicle-wise row summary (unique plates across filtered dayMovements)
  const globalBuckets = computeVehicleBucketsForSubset(dayMovements, activeTiers, configuredTierSet);
  const vehicleWiseRows = globalBuckets.rows;

  let trips1 = globalBuckets.trips1;
  let trips2 = globalBuckets.trips2;
  let trips3 = globalBuckets.trips3;
  let trips4 = globalBuckets.trips4;
  let trips5 = globalBuckets.trips5;
  let trips6 = globalBuckets.trips6;
  let trips7 = globalBuckets.trips7;
  let trips8Plus = globalBuckets.trips8Plus;
  let trips5Plus = globalBuckets.trips5Plus;
  let tierCounts = globalBuckets.tierCounts;

  const buildDrilldownMap = (rows) => {
    const map = {};
    for (let i = 0; i < (rows || []).length; i++) {
      const r = rows[i];
      const tierKey = Number(r?.total_trips || 0);
      if (!tierKey) continue;
      if (!map[tierKey]) map[tierKey] = [];
      if (r.drilldownSummary) map[tierKey].push(r.drilldownSummary);
    }
    return map;
  };

  let tripDrilldownByTier = buildDrilldownMap(globalBuckets.rows);

  // When aggregating All Sites, sum each site's qualified trip-tier buckets across Sites A–E
  // so Site A (e.g. 69) + Site B (e.g. 88) + C + D + E equals All Sites (e.g. 157).
  const aggregateBySite = Boolean(options?.aggregateBySite);
  if (aggregateBySite) {
    const bySiteMovements = new Map();
    for (let i = 0; i < dayMovements.length; i++) {
      const m = dayMovements[i];
      const siteKey = normalizeSiteName(m.location);
      if (!bySiteMovements.has(siteKey)) bySiteMovements.set(siteKey, []);
      bySiteMovements.get(siteKey).push(m);
    }
    trips1 = 0;
    trips2 = 0;
    trips3 = 0;
    trips4 = 0;
    trips5 = 0;
    trips6 = 0;
    trips7 = 0;
    trips8Plus = 0;
    trips5Plus = 0;
    tierCounts = {};
    tripDrilldownByTier = {};

    bySiteMovements.forEach((siteList, siteKey) => {
      const sRes = computeVehicleBucketsForSubset(siteList, activeTiers, configuredTierSet);
      trips1 += sRes.trips1;
      trips2 += sRes.trips2;
      trips3 += sRes.trips3;
      trips4 += sRes.trips4;
      trips5 += sRes.trips5;
      trips6 += sRes.trips6;
      trips7 += sRes.trips7;
      trips8Plus += sRes.trips8Plus;
      trips5Plus += sRes.trips5Plus;
      Object.entries(sRes.tierCounts).forEach(([k, v]) => {
        tierCounts[k] = (tierCounts[k] || 0) + v;
      });
      for (let i = 0; i < sRes.rows.length; i++) {
        const r = sRes.rows[i];
        const tierKey = Number(r?.total_trips || 0);
        if (!tierKey || !r?.drilldownSummary) continue;
        if (!tripDrilldownByTier[tierKey]) tripDrilldownByTier[tierKey] = [];
        tripDrilldownByTier[tierKey].push({
          ...r.drilldownSummary,
          site: siteKey,
          key: `${siteKey}::${r.compact}::${tierKey}`
        });
      }
    });
  }

  Object.keys(tripDrilldownByTier).forEach((k) => {
    tripDrilldownByTier[k].sort((a, b) => (b.inTimeMs || 0) - (a.inTimeMs || 0));
  });

  const resolvedSiteFilter = options?.siteFilter && String(options.siteFilter).toUpperCase() !== 'ALL'
    ? normalizeSiteName(options.siteFilter)
    : 'ALL';
  const resolvedFirstSiteMap =
    options?.globalFirstSiteMap instanceof Map
      ? options.globalFirstSiteMap
      : (Array.isArray(options?.globalMovements) ? buildGlobalFirstEntrySiteMap(options.globalMovements) : null);

  const totalUniqueVehicles =
    resolvedSiteFilter !== 'ALL' && resolvedFirstSiteMap
      ? countGlobalScopedUniqueVehicles(dayMovements, resolvedSiteFilter, resolvedFirstSiteMap)
      : vehicleWiseRows.length;
  const totalTrips = dayMovements.length;

  let totalIn = 0;
  let totalOut = 0;
  let pendingOut = 0;
  const siteTotals = {};

  dayMovements.forEach(m => {
    totalIn++;
    const loc = normalizeSiteName(m.location);
    siteTotals[loc] = (siteTotals[loc] || 0) + 1;
    const hasExited = (m.exit_time || m.out_time) && m.status !== 'inside' && m.status !== 'IN' && !m.is_active_inside;
    if (hasExited) {
      totalOut++;
    } else {
      pendingOut++;
    }
  });

  // Calculate 2+ Trips and Inside Now for the selected date
  const multiTripVehiclesCount = Math.max(0, vehicleWiseRows.length - trips1);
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
    siteTotals,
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
    tripDrilldownByTier,
    rawMovements: dayMovements
  };
}

/**
 * Returns the exact deduplicated vehicle drill-down list matching a clicked Trip-Wise card count.
 */
export function getDailyReportDrilldownVehicles(dailyReport, selectedTier, maxConfiguredTier = 5) {
  if (!dailyReport || selectedTier === null || selectedTier === undefined) return [];
  const map = dailyReport.tripDrilldownByTier || {};
  let list = [];
  if (selectedTier === 'OVERFLOW') {
    const maxTierNum = Number(maxConfiguredTier || dailyReport?.tripCategories?.maxTier || 5);
    Object.entries(map).forEach(([tierKey, rows]) => {
      if (Number(tierKey) > maxTierNum && Array.isArray(rows)) {
        list.push(...rows);
      }
    });
  } else {
    const targetTier = Number(selectedTier);
    if (!Number.isFinite(targetTier) || targetTier < 1) return [];
    list = Array.isArray(map[targetTier]) ? [...map[targetTier]] : [];
  }

  // Deduplicate defensively by unique key while preserving exact bucket parity
  const seenKeys = new Set();
  const deduped = [];
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (!item) continue;
    const dedupKey = item.key || `${item.site || 'Site A'}::${item.compact || item.plateNumber}`;
    if (seenKeys.has(dedupKey)) continue;
    seenKeys.add(dedupKey);
    deduped.push(item);
  }
  deduped.sort((a, b) => (b.inTimeMs || 0) - (a.inTimeMs || 0));
  return deduped;
}

/**
 * Calculate weekly report from movements for a week range (weekStart to weekEnd YYYY-MM-DD in IST)
 */
export function calculateWeeklyReport(movements, weekStartStr, weekEndStr, customTripTiers = null, options = null) {
  // Default to fixed Monday-to-Saturday (6 days) operational week in Asia/Kolkata (Sunday excluded)
  if (!weekStartStr || !weekEndStr) {
    const currentIST = getISTDateString(new Date());
    const [y, m, d] = currentIST.split('-').map(Number);
    const utcMid = Date.UTC(y, m - 1, d, 12, 0, 0);
    const dow = new Date(utcMid).getUTCDay(); // Sun=0, Mon=1..Sat=6
    const diffToMon = dow === 0 ? -6 : 1 - dow;
    const monMs = utcMid + diffToMon * 86400000;
    const satMs = monMs + 5 * 86400000;
    const fmt = ms => {
      const dt = new Date(ms);
      return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
    };
    weekStartStr = fmt(monMs);
    weekEndStr = fmt(satMs);
  }

  const resolvedSiteFilter = options?.siteFilter && String(options.siteFilter).toUpperCase() !== 'ALL'
    ? normalizeSiteName(options.siteFilter)
    : 'ALL';
  const resolvedFirstSiteMap =
    options?.globalFirstSiteMap instanceof Map
      ? options.globalFirstSiteMap
      : (Array.isArray(options?.globalMovements) ? buildGlobalFirstEntrySiteMap(options.globalMovements) : null);

  // Filter movements within week range in IST
  const weekMovements = (movements || []).filter(m => {
    const dateStr = getISTDateString(m.entry_time || m.in_time || m.created_at);
    return dateStr >= weekStartStr && dateStr <= weekEndStr;
  });

  // Generate exact Monday-to-Saturday (or explicit custom span up to 7 days) array cleanly in IST
  const dailyBreakdown = [];
  const [sy, sm, sd] = weekStartStr.split('-').map(Number);
  const [ey, em, ed] = weekEndStr.split('-').map(Number);
  const startNoonMs = Date.UTC(sy, sm - 1, sd, 12, 0, 0);
  const endNoonMs = Date.UTC(ey, em - 1, ed, 12, 0, 0);
  const spanDays = Math.min(7, Math.max(1, Math.round((endNoonMs - startNoonMs) / 86400000) + 1));

  for (let i = 0; i < spanDays; i++) {
    const curMs = startNoonMs + i * 86400000;
    const cur = new Date(curMs);
    const dateStr = `${cur.getUTCFullYear()}-${String(cur.getUTCMonth() + 1).padStart(2, '0')}-${String(cur.getUTCDate()).padStart(2, '0')}`;
    const dayName = cur.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'Asia/Kolkata' });

    const dayReport = calculateDailyReport(weekMovements, dateStr, customTripTiers, {
      globalFirstSiteMap: resolvedFirstSiteMap,
      siteFilter: resolvedSiteFilter
    });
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

  const totalUniqueVehicles =
    resolvedSiteFilter !== 'ALL' && resolvedFirstSiteMap
      ? countGlobalScopedUniqueVehicles(weekMovements, resolvedSiteFilter, resolvedFirstSiteMap)
      : vehicleSummaries.length;
  const totalTrips = weekMovements.length;
  const siteTotals = {};
  weekMovements.forEach(m => {
    const loc = normalizeSiteName(m.location);
    siteTotals[loc] = (siteTotals[loc] || 0) + 1;
  });

  return {
    weekStart: weekStartStr,
    weekEnd: weekEndStr,
    displayStart: formatISTDisplayDate(weekStartStr),
    displayEnd: formatISTDisplayDate(weekEndStr),
    totalUniqueVehicles,
    totalTrips,
    siteTotals,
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
export function normalizeSiteName(val) {
  const trimmed = String(val || '').trim();
  if (!trimmed) return 'Site A';
  const raw = trimmed.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!raw || raw === 'SITEA' || raw === 'LOCATIONA' || raw === 'LOCA' || raw === '1') return 'Site A';
  if (raw === 'SITEB' || raw === 'LOCATIONB' || raw === 'LOCB' || raw === '2') return 'Site B';
  if (raw === 'SITEC' || raw === 'LOCATIONC' || raw === 'LOCC' || raw === '3') return 'Site C';
  if (raw === 'SITED' || raw === 'LOCATIOND' || raw === 'LOCD' || raw === '4') return 'Site D';
  if (raw === 'SITEE' || raw === 'LOCATIONE' || raw === 'LOCE' || raw === '5') return 'Site E';
  if (raw === 'SITEUNIQUE' || raw === 'UNIQUE' || raw === 'LOCATIONUNIQUE' || raw === 'LOCUNIQUE') return 'UNIQUE';
  return trimmed;
}

export function reconstructArchivedMovements(
  weeklySummaries = [],
  liveMovements = [],
  locationFilter = null,
  allowedSites = null
) {
  const allowedSet =
    Array.isArray(allowedSites) && allowedSites.length > 0
      ? new Set(allowedSites.map(normalizeSiteName))
      : null;

  let normFilter = null;
  if (locationFilter && String(locationFilter).toUpperCase() !== 'ALL') {
    normFilter = normalizeSiteName(locationFilter);
  }

  const matchesSiteScope = (loc) => {
    const site = normalizeSiteName(loc);
    if (allowedSet && !allowedSet.has(site)) return false;
    if (normFilter && site !== normFilter) return false;
    return true;
  };

  const baseLive = (normFilter || allowedSet)
    ? (liveMovements || []).filter(m => matchesSiteScope(m?.location))
    : (liveMovements || []);

  if (!Array.isArray(weeklySummaries) || weeklySummaries.length === 0) {
    return baseLive;
  }

  const seenIds = new Set();
  const seenCompTimeKeys = new Set();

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
  }

  // Process newest archived snapshots first so edited/re-generated weeks supersede stale legacy snapshots
  const orderedSummaries = [...weeklySummaries].sort((a, b) => {
    const ta = Date.parse(a?.archived_at || a?.generated_at || '') || 0;
    const tb = Date.parse(b?.archived_at || b?.generated_at || '') || 0;
    if (tb !== ta) return tb - ta;
    return String(b?.week_end || '').localeCompare(String(a?.week_end || ''));
  });

  const coveredDatesByNewerSnapshots = new Set();
  const archivedRows = [];

  for (let w = 0; w < orderedSummaries.length; w++) {
    const summary = orderedSummaries[w];
    const vehicles = summary?.vehicle_summaries;
    if (!Array.isArray(vehicles)) continue;

    const datesInThisSnapshot = new Set();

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
        // Do not inject stale pre-edit records from older overlapping weekly snapshots
        if (dStr && coveredDatesByNewerSnapshots.has(dStr)) {
          continue;
        }
        if (dStr) datesInThisSnapshot.add(dStr);

        const key = compact ? `${compact}:${ms}` : null;
        if ((rec.id && seenIds.has(rec.id)) || (key && seenCompTimeKeys.has(key))) {
          continue;
        }
        if (rec.id) seenIds.add(rec.id);
        if (key) seenCompTimeKeys.add(key);

        const recLoc = normalizeSiteName(rec.location);
        if (!matchesSiteScope(recLoc)) continue;

        const exitRaw = rec.exit_time || rec.out_time || null;
        const hasExited = Boolean(exitRaw) && rec.status !== 'inside' && rec.status !== 'IN' && rec.is_active_inside !== true;
        const hr = getISTHour(ms);
        const exitMs = exitRaw ? (typeof exitRaw === 'number' ? exitRaw : Date.parse(exitRaw)) : NaN;
        const exitIstDate = !isNaN(exitMs) ? getISTDateString(exitMs) : '';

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
          _entryMs: ms,
          _exitMs: !isNaN(exitMs) ? exitMs : 0,
          _exitIstDate: exitIstDate,
          is_archived: true
        });
      }
    }

    // Also mark any dates listed in daily_breakdown of this snapshot as covered for older snapshots
    if (Array.isArray(summary?.daily_breakdown)) {
      for (let dIdx = 0; dIdx < summary.daily_breakdown.length; dIdx++) {
        const dObj = summary.daily_breakdown[dIdx];
        if (dObj?.date && Number(dObj.totalTrips || 0) > 0) {
          datesInThisSnapshot.add(dObj.date);
        }
      }
    }
    datesInThisSnapshot.forEach(d => coveredDatesByNewerSnapshots.add(d));
  }

  return archivedRows.length > 0 ? [...baseLive, ...archivedRows] : baseLive;
}

/**
 * Compute deduplicated Trip-Wise Vehicle Count across selected date range & sites.
 * - Counts every valid IN entry once (including multiple trips on the same day or across sites).
 * - Deduplicates by movement ID (and fallback composite key) so live/archive/Site A+B never double count.
 * - Never counts OUT as an extra trip.
 */
export function calculateTripWiseVehicleReport(movements = [], options = {}) {
  const {
    startDate = '',
    endDate = '',
    siteFilter = 'ALL',
    allowedSites = null,
    searchQuery = '',
    globalMovements = null,
    globalFirstSiteMap = null
  } = options || {};

  const resolvedFirstSiteMap =
    globalFirstSiteMap instanceof Map
      ? globalFirstSiteMap
      : buildGlobalFirstEntrySiteMap(Array.isArray(globalMovements) ? globalMovements : movements);

  const allowedSet = Array.isArray(allowedSites) && allowedSites.length > 0
    ? new Set(allowedSites.map(s => normalizeSiteName(s)))
    : null;
  const targetSite = siteFilter && String(siteFilter).toUpperCase() !== 'ALL'
    ? normalizeSiteName(siteFilter)
    : 'ALL';
  const cleanSearch = String(searchQuery || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

  const seenIds = new Set();
  const seenFallbackKeys = new Set();
  const byVehicle = new Map();
  const siteTotals = {};
  let grandTotalTrips = 0;

  for (let i = 0; i < (movements || []).length; i++) {
    const m = movements[i];
    if (!m || m.is_deleted) continue;

    // Require valid IN/entry timestamp; never count standalone OUT-only rows
    const rawIn = m.entry_time || m.in_time || (!m.exit_time && !m.out_time ? m.created_at : null);
    if (!rawIn) continue;

    const rawPlate = (m.plate_number || m.vehicle_number || '').trim();
    const compact = m.compact_plate && /^[A-Z0-9]+$/.test(m.compact_plate)
      ? m.compact_plate
      : normalizePlate(rawPlate);
    if (!compact) continue;

    const site = normalizeSiteName(m.location);
    if (allowedSet && !allowedSet.has(site)) continue;
    if (targetSite !== 'ALL' && site !== targetSite) continue;

    const istDate = m._istDate || getISTDateString(rawIn);
    if (!istDate) continue;
    if (startDate && istDate < startDate) continue;
    if (endDate && istDate > endDate) continue;

    if (m.id) {
      if (seenIds.has(m.id)) continue;
      seenIds.add(m.id);
    } else {
      const entryMs = typeof m._entryMs === 'number' && m._entryMs > 0
        ? m._entryMs
        : Date.parse(rawIn);
      const fbKey = `${compact}:${site}:${!isNaN(entryMs) ? entryMs : i}`;
      if (seenFallbackKeys.has(fbKey)) continue;
      seenFallbackKeys.add(fbKey);
    }

    grandTotalTrips += 1;
    siteTotals[site] = (siteTotals[site] || 0) + 1;

    let entry = byVehicle.get(compact);
    const entryMs = typeof m._entryMs === 'number' && m._entryMs > 0 ? m._entryMs : (Date.parse(rawIn) || 0);
    if (!entry) {
      entry = {
        compact,
        plateNumber: rawPlate || compact,
        totalTrips: 0,
        siteCounts: {},
        sitesVisited: new Set(),
        lastSeenMs: entryMs
      };
      byVehicle.set(compact, entry);
    } else if (entryMs >= entry.lastSeenMs && rawPlate) {
      entry.lastSeenMs = entryMs;
      entry.plateNumber = rawPlate;
    }

    entry.totalTrips += 1;
    entry.sitesVisited.add(site);
    entry.siteCounts[site] = (entry.siteCounts[site] || 0) + 1;
  }

  let rows = Array.from(byVehicle.values()).map((item) => {
    const orderedSites = Array.from(item.sitesVisited).sort();
    return {
      compact: item.compact,
      plateNumber: item.plateNumber,
      sites: orderedSites,
      siteDisplay: orderedSites.join(', '),
      siteCounts: item.siteCounts,
      totalTrips: item.totalTrips
    };
  });

  if (cleanSearch) {
    rows = rows.filter(r => r.compact.includes(cleanSearch));
  }

  rows.sort((a, b) => {
    if (b.totalTrips !== a.totalTrips) return b.totalTrips - a.totalTrips;
    return a.plateNumber.localeCompare(b.plateNumber);
  });

  const indexedRows = rows.map((r, idx) => ({
    sNo: idx + 1,
    ...r
  }));

  const filteredTotalTrips = cleanSearch
    ? indexedRows.reduce((acc, r) => acc + r.totalTrips, 0)
    : grandTotalTrips;

  const isGlobalAllSites = targetSite === 'ALL';
  const countMatchingUnique = (list) => {
    if (isGlobalAllSites) {
      return list.filter(item => Array.isArray(item.sites) && item.sites.some(s => s !== 'UNIQUE')).length;
    }
    if (targetSite === 'UNIQUE') {
      return list.length;
    }
    let cnt = 0;
    for (let i = 0; i < list.length; i++) {
      const compact = list[i]?.compact;
      if (!compact) continue;
      if (resolvedFirstSiteMap.get(compact)?.site === targetSite) {
        cnt += 1;
      }
    }
    return cnt;
  };

  return {
    rows: indexedRows,
    totalUniqueVehicles: countMatchingUnique(indexedRows),
    grandTotalTrips: filteredTotalTrips,
    unfilteredUniqueVehicles: isGlobalAllSites
      ? countMatchingUnique(indexedRows)
      : (targetSite === 'UNIQUE'
          ? byVehicle.size
          : Array.from(byVehicle.keys()).filter(c => resolvedFirstSiteMap.get(c)?.site === targetSite).length),
    unfilteredGrandTotalTrips: grandTotalTrips,
    siteTotals,
    siteFilter: targetSite,
    startDate,
    endDate
  };
}
