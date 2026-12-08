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

  const [total, insideRows, today_in, today_out] = await Promise.all([
    movementsCol.countDocuments(locFilter || {}),
    movementsCol.aggregate(insideAggPipeline).toArray(),
    movementsCol.countDocuments(entryRangeCond),
    movementsCol.countDocuments(exitRangeCond)
  ]);

  const insideByDate = new Map();
  for (const row of insideRows || []) {
    if (row?._id) insideByDate.set(row._id, Number(row.count || 0));
  }

  return {
    statusCode: 200,
    payload: {
      success: true,
      stats: {
        total,
        inside: insideByDate.get(targetDateIST) || 0,
        today_inside: insideByDate.get(todayIST) || 0,
        yesterday_inside: insideByDate.get(yesterdayIST) || 0,
        today_in,
        today_out,
        date: targetDateIST,
        today_ist: todayIST,
        yesterday_ist: yesterdayIST,
        location: effectiveLocation,
        timezone: 'Asia/Kolkata'
      }
    }
  };
}
