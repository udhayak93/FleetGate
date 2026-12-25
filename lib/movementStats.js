// lib/movementStats.js
// Shared MongoDB aggregation & IST-scoped stats helper for /api/stats.
// Enforces Asia/Kolkata operational day boundaries and site-level access control.

export async function executeGetStats({
  movementsCol,
  authUser,
  searchParams,
  normalizeLocation,
  resolveUserAllowedSites,
  buildLocationFilter,
  ACTIVE_INSIDE_DB_FILTER,
  getISTDateStr,
  getISTDayUtcBounds,
  now = new Date()
}) {
  const currentNow = now instanceof Date ? now : new Date(now);
  const todayIST = getISTDateStr(currentNow);
  const todayNoonIstMs = new Date(`${todayIST}T12:00:00+05:30`).getTime();
  const yesterdayIST = getISTDateStr(new Date(todayNoonIstMs - 24 * 60 * 60 * 1000));

  const rawDateParam = searchParams?.get ? searchParams.get('date') : null;
  const targetDateIST = /^\d{4}-\d{2}-\d{2}$/.test(rawDateParam || '') ? rawDateParam : todayIST;

  const userAllowedSites = resolveUserAllowedSites(authUser, normalizeLocation);
  const rawLocParam = searchParams?.get ? searchParams.get('location') : null;
  const locConditions = [];
  let effectiveLocation = 'ALL';

  if (rawLocParam && rawLocParam.toUpperCase() !== 'ALL') {
    const requestedLoc = normalizeLocation(rawLocParam);
    if (userAllowedSites && !userAllowedSites.includes(requestedLoc)) {
      return {
        statusCode: 403,
        payload: { success: false, error: `Forbidden: access restricted to ${userAllowedSites.join(', ')}.` }
      };
    }
    locConditions.push(buildLocationFilter(requestedLoc));
    effectiveLocation = requestedLoc;
  } else if (userAllowedSites) {
    locConditions.push({ $or: userAllowedSites.map(s => buildLocationFilter(s)) });
    effectiveLocation = userAllowedSites.length === 1 ? userAllowedSites[0] : 'ALL';
  }

  const locFilter =
    locConditions.length === 1
      ? locConditions[0]
      : (locConditions.length > 1 ? { $and: locConditions } : null);

  const combineWithLoc = (cond) => (locFilter ? { $and: [cond, locFilter] } : cond);

  const targetBounds = getISTDayUtcBounds(targetDateIST);
  const targetRange = { $gte: targetBounds.startUtc, $lt: targetBounds.endUtc };

  const activeInsideMatch = combineWithLoc(ACTIVE_INSIDE_DB_FILTER);
  const targetDates = Array.from(new Set([todayIST, yesterdayIST, targetDateIST]));

  const insideAggPipeline = [
    { $match: activeInsideMatch },
    {
      $project: {
        _id: 0,
        istDate: {
          $ifNull: [
            {
              $dateToString: {
                format: '%Y-%m-%d',
                date: {
                  $convert: {
                    input: { $ifNull: ['$entry_time', { $ifNull: ['$in_time', '$created_at'] }] },
                    to: 'date',
                    onError: null,
                    onNull: null
                  }
                },
                timezone: 'Asia/Kolkata'
              }
            },
            '$entry_ist_date'
          ]
        }
      }
    },
    { $match: { istDate: { $in: targetDates } } },
    { $group: { _id: '$istDate', count: { $sum: 1 } } }
  ];

  const entryRangeCond = combineWithLoc({
    $or: [
      { entry_time: targetRange },
      { entry_time: null, in_time: targetRange },
      { entry_time: { $exists: false }, in_time: targetRange },
      { entry_time: null, in_time: null, created_at: targetRange }
    ]
  });

  const exitRangeCond = combineWithLoc({
    $or: [
      { exit_time: targetRange },
      { exit_time: null, out_time: targetRange },
      { exit_time: { $exists: false }, out_time: targetRange }
    ]
  });

  const normalizeUpperCompact = (raw) => String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '').trim();
  const uniqueAggPipeline = [
    { $match: { is_deleted: { $ne: true } } },
    {
      $project: {
        _id: 0,
        rawPlate: {
          $ifNull: [
            '$compact_plate',
            {
              $replaceAll: {
                input: {
                  $replaceAll: {
                    input: { $toUpper: { $ifNull: ['$plate_number', { $ifNull: ['$vehicle_number', ''] }] } },
                    find: ' ',
                    replacement: ''
                  }
                },
                find: '-',
                replacement: ''
              }
            }
          ]
        },
        location: { $ifNull: ['$location', 'Site A'] },
        entryDate: {
          $convert: {
            input: { $ifNull: ['$entry_time', { $ifNull: ['$in_time', '$created_at'] }] },
            to: 'date',
            onError: null,
            onNull: null
          }
        },
        hasValidIn: {
          $or: [
            { $ne: [{ $ifNull: ['$entry_time', '$in_time'] }, null] },
            { $and: [{ $eq: [{ $ifNull: ['$exit_time', '$out_time'] }, null] }, { $ne: ['$created_at', null] }] }
          ]
        }
      }
    },
    { $match: { hasValidIn: true, entryDate: { $ne: null }, rawPlate: { $ne: '' } } },
    { $sort: { entryDate: 1, location: 1 } },
    {
      $group: {
        _id: '$rawPlate',
        firstSite: { $first: '$location' },
        firstEntryDate: { $first: '$entryDate' },
        targetSites: {
          $addToSet: {
            $cond: [
              { $and: [{ $gte: ['$entryDate', targetBounds.startUtc] }, { $lt: ['$entryDate', targetBounds.endUtc] }] },
              '$location',
              '$$REMOVE'
            ]
          }
        }
      }
    },
    { $match: { 'targetSites.0': { $exists: true } } }
  ];

  const gen = Number(executeGetStats._gen || 0);
  const allowedKey = Array.isArray(userAllowedSites) && userAllowedSites.length > 0
    ? userAllowedSites.slice().sort().join(',')
    : 'ALL';
  const cacheKey = `${gen}|${effectiveLocation}|${targetDateIST}|${todayIST}|${yesterdayIST}|${allowedKey}`;
  const colCaches = (executeGetStats._colCaches ||= new WeakMap());
  let colCache = colCaches.get(movementsCol);
  if (!colCache) {
    colCache = new Map();
    colCaches.set(movementsCol, colCache);
  }
  const cachedEntry = colCache.get(cacheKey);
  if (cachedEntry && (Date.now() - cachedEntry.ts) < 10000) {
    return { statusCode: 200, payload: cachedEntry.payload };
  }

  const [total, insideRows, today_in, today_out, uniqueVehicleRows] = await Promise.all([
    movementsCol.countDocuments(locFilter || {}),
    movementsCol.aggregate(insideAggPipeline).toArray(),
    movementsCol.countDocuments(entryRangeCond),
    movementsCol.countDocuments(exitRangeCond),
    movementsCol.aggregate(uniqueAggPipeline).toArray().catch(() => [])
  ]);

  // Deduplicate normalized plates & apply Global First-Ever Entry Site rule across Sites A–E
  const globalFirstByCompact = new Map();
  const targetSitesByCompact = new Map();
  for (const row of uniqueVehicleRows || []) {
    const compact = normalizeUpperCompact(row?._id);
    if (!compact) continue;
    const fSite = normalizeLocation(row.firstSite);
    const fMs = row.firstEntryDate ? new Date(row.firstEntryDate).getTime() : NaN;
    const prevFirst = globalFirstByCompact.get(compact);
    if (!prevFirst || (!isNaN(fMs) && (isNaN(prevFirst.entryMs) || fMs < prevFirst.entryMs))) {
      globalFirstByCompact.set(compact, { site: fSite, entryMs: fMs });
    }
    if (!targetSitesByCompact.has(compact)) targetSitesByCompact.set(compact, new Set());
    const tSet = targetSitesByCompact.get(compact);
    for (const s of row.targetSites || []) {
      tSet.add(normalizeLocation(s));
    }
  }

  let unique_vehicles = 0;
  const site_unique_vehicles = {};
  const allowedSet = Array.isArray(userAllowedSites) && userAllowedSites.length > 0 ? new Set(userAllowedSites) : null;

  targetSitesByCompact.forEach((visitedSitesSet, compact) => {
    const matchingVisited = allowedSet
      ? Array.from(visitedSitesSet).filter(s => allowedSet.has(s))
      : Array.from(visitedSitesSet);
    if (matchingVisited.length === 0) return;

    const firstSite = globalFirstByCompact.get(compact)?.site;
    if (effectiveLocation === 'ALL') {
      unique_vehicles += 1;
      if (firstSite && matchingVisited.includes(firstSite)) {
        site_unique_vehicles[firstSite] = (site_unique_vehicles[firstSite] || 0) + 1;
      }
    } else if (matchingVisited.includes(effectiveLocation) && firstSite === effectiveLocation) {
      unique_vehicles += 1;
      site_unique_vehicles[effectiveLocation] = (site_unique_vehicles[effectiveLocation] || 0) + 1;
    }
  });

  const insideByDate = new Map();
  for (const row of insideRows || []) {
    if (row?._id) insideByDate.set(row._id, Number(row.count || 0));
  }

  const payload = {
    success: true,
    stats: {
      total,
      inside: insideByDate.get(targetDateIST) || 0,
      today_inside: insideByDate.get(todayIST) || 0,
      yesterday_inside: insideByDate.get(yesterdayIST) || 0,
      today_in,
      today_out,
      unique_vehicles,
      site_unique_vehicles,
      date: targetDateIST,
      today_ist: todayIST,
      yesterday_ist: yesterdayIST,
      location: effectiveLocation,
      timezone: 'Asia/Kolkata'
    }
  };
  if (colCache.size > 40) colCache.clear();
  colCache.set(cacheKey, { ts: Date.now(), payload });

  return {
    statusCode: 200,
    payload
  };
}

export function invalidateStatsCache() {
  executeGetStats._gen = (Number(executeGetStats._gen || 0) + 1);
}
