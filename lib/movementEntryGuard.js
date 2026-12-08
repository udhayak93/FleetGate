// lib/movementEntryGuard.js
// Shared global same-day active-IN validation, 1-hour cross-site repeat cooldown,
// Asia/Kolkata formatting, unique-index mode detection, and atomic concurrency lock guard
// across Site A / Site B / All Sites.

const inProcessPlateLocks = new Map();
export const RECENT_ENTRY_COOLDOWN_MS = 60 * 60 * 1000; // 1 hour across all sites

function defaultNormalizeVehicle(v) {
  return String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').trim();
}

export function sortTeamsInOrder(teams = []) {
  if (!Array.isArray(teams)) return [];
  const getNum = (t) => {
    const name = typeof t === 'string' ? t : (t?.name || t?.team_name || t?.team || '');
    const id = typeof t === 'string' ? '' : (t?.id || '');
    const m = String(name).match(/\bteam\s*(\d+)\b/i) || String(name).match(/^\s*(\d+)\s*$/) || String(id).match(/^team[-_]?(\d+)$/i) || String(name).match(/(\d+)/);
    return m ? parseInt(m[1], 10) : null;
  };
  return [...teams].sort((a, b) => {
    const na = getNum(a);
    const nb = getNum(b);
    if (na !== null && nb !== null && na !== nb) return na - nb;
    if (na !== null && nb === null) return -1;
    if (na === null && nb !== null) return 1;
    const sa = typeof a === 'string' ? a : String(a?.name || '');
    const sb = typeof b === 'string' ? b : String(b?.name || '');
    return sa.localeCompare(sb, undefined, { numeric: true, sensitivity: 'base' });
  });
}

export function getISTDateStr(dateInput) {
  if (!dateInput) return null;
  const d = new Date(dateInput);
  if (isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(d);
}

export function formatISTDateDisplay(dateInput) {
  if (!dateInput) return '';
  const d = new Date(dateInput);
  if (isNaN(d.getTime())) return String(dateInput);
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  }).format(d);
}

export function formatISTTimeDisplay(dateInput) {
  if (!dateInput) return '';
  const d = new Date(dateInput);
  if (isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  }).format(d).toUpperCase();
}

export function detectMovementUniqueIndexMode(existingIndexes = []) {
  const list = Array.isArray(existingIndexes) ? existingIndexes : [];
  const hasGlobalDailyIstUnique = list.some(
    ix => ix?.unique && ix?.key?.compact_plate === 1 && ix?.key?.entry_ist_date === 1 && !ix?.key?.location
  );
  const hasSiteDailyIstUnique = list.some(
    ix => ix?.unique && ix?.key?.compact_plate === 1 && ix?.key?.location === 1 && ix?.key?.entry_ist_date === 1
  );
  const hasLegacyGlobalUnique = list.some(
    ix => ix?.unique && ix?.key?.compact_plate === 1 && ix?.key?.location === 1 && !ix?.key?.entry_ist_date
  );
  const mode = hasGlobalDailyIstUnique
    ? 'global_daily_ist'
    : (hasSiteDailyIstUnique ? 'site_daily_ist' : (hasLegacyGlobalUnique ? 'legacy_global' : 'none'));
  return {
    mode,
    hasGlobalDailyIstUnique,
    hasSiteDailyIstUnique,
    hasLegacyGlobalUnique
  };
}

export function buildAlreadyInsideErrorPayload(rawPlate, activeDoc, fallbackISTDate, normalizeLocation, serializeDoc) {
  const existingSite = normalizeLocation(activeDoc?.location);
  const entryRaw = activeDoc?.entry_time || activeDoc?.in_time || activeDoc?.created_at;
  const entryDate = activeDoc?.entry_ist_date || getISTDateStr(entryRaw) || fallbackISTDate || getISTDateStr(new Date());
  const entryDateDisplay = formatISTDateDisplay(entryRaw) || entryDate;
  const entryTime = formatISTTimeDisplay(entryRaw) || 'N/A';
  const plateDisplay = activeDoc?.plate_number || String(rawPlate || '').trim();

  return {
    success: false,
    code: 'ALREADY_INSIDE',
    existingSite,
    entryDate,
    entryDateDisplay,
    entryTime,
    activeMovement: activeDoc ? serializeDoc(activeDoc) : null,
    error: `Vehicle Already Inside ${existingSite}. (${plateDisplay} entered on ${entryDateDisplay} at ${entryTime} IST)`
  };
}

export function buildRecentRepeatErrorPayload(rawPlate, recentDoc, referenceDate, normalizeLocation, serializeDoc) {
  const existingSite = normalizeLocation(recentDoc?.location);
  const entryRaw = recentDoc?.entry_time || recentDoc?.in_time || recentDoc?.created_at;
  const entryDate = recentDoc?.entry_ist_date || getISTDateStr(entryRaw) || getISTDateStr(referenceDate);
  const entryDateDisplay = formatISTDateDisplay(entryRaw) || entryDate;
  const entryTime = formatISTTimeDisplay(entryRaw) || 'N/A';
  const plateDisplay = recentDoc?.plate_number || String(rawPlate || '').trim();

  const entryMs = entryRaw ? new Date(entryRaw).getTime() : NaN;
  const refMs = referenceDate instanceof Date ? referenceDate.getTime() : Date.parse(referenceDate);
  const dayEndMs = entryDate ? new Date(`${entryDate}T00:00:00.000+05:30`).getTime() + 86400000 : NaN;
  const capMs = !isNaN(entryMs)
    ? (!isNaN(dayEndMs) ? Math.min(entryMs + RECENT_ENTRY_COOLDOWN_MS, dayEndMs) : entryMs + RECENT_ENTRY_COOLDOWN_MS)
    : NaN;
  const effectiveRefMs = !isNaN(refMs) ? refMs : Date.now();
  const remainingMs = !isNaN(capMs) ? Math.max(60000, capMs - effectiveRefMs) : RECENT_ENTRY_COOLDOWN_MS;
  const remainingMinutes = Math.max(1, Math.ceil(remainingMs / 60000));
  const nextAllowedDate = !isNaN(capMs) ? new Date(capMs) : null;
  const nextAllowedTime = nextAllowedDate ? formatISTTimeDisplay(nextAllowedDate) : '';

  return {
    success: false,
    code: 'RECENT_ENTRY_COOLDOWN',
    cooldownMinutes: 60,
    remainingMinutes,
    nextAllowedTime,
    existingSite,
    entryDate,
    entryDateDisplay,
    entryTime,
    recentMovement: recentDoc ? serializeDoc(recentDoc) : null,
    error: `1-Hour Repeat Blocked: ${plateDisplay} already entered ${existingSite} on ${entryDateDisplay} at ${entryTime} IST. Please wait ${remainingMinutes} min${nextAllowedTime ? ` (until ${nextAllowedTime} IST)` : ''} before entering at any site.`
  };
}

export async function findRecentVehicleMovement(
  col,
  rawPlate,
  referenceDate = new Date(),
  excludeId = null,
  normalizeVehicle = defaultNormalizeVehicle
) {
  const compactPlate = normalizeVehicle(rawPlate);
  if (!compactPlate || compactPlate.length <= 2 || !col) return null;

  const parsedRef = referenceDate instanceof Date ? referenceDate.getTime() : Date.parse(referenceDate);
  const refMs = isNaN(parsedRef) ? Date.now() : parsedRef;
  const targetISTDate = getISTDateStr(new Date(refMs));
  const istDayStartMs = targetISTDate ? new Date(`${targetISTDate}T00:00:00.000+05:30`).getTime() : NaN;
  const istDayEndMs = !isNaN(istDayStartMs) ? istDayStartMs + 86400000 : NaN;

  // Enforce 1-hour repeat cooldown strictly within the same Asia/Kolkata calendar day (resets cleanly at 12:00 AM IST)
  const windowStartMs = !isNaN(istDayStartMs)
    ? Math.max(refMs - RECENT_ENTRY_COOLDOWN_MS, istDayStartMs)
    : refMs - RECENT_ENTRY_COOLDOWN_MS;
  const windowEndMs = !isNaN(istDayEndMs)
    ? Math.min(refMs + RECENT_ENTRY_COOLDOWN_MS, istDayEndMs)
    : refMs + RECENT_ENTRY_COOLDOWN_MS;
  const windowStart = new Date(windowStartMs);
  const windowEnd = new Date(windowEndMs);

  const timeWindowFilter = {
    $or: [
      { entry_time: { $gt: windowStart, $lt: windowEnd } },
      { entry_time: null, in_time: { $gt: windowStart, $lt: windowEnd } },
      { entry_time: { $exists: false }, in_time: { $gt: windowStart, $lt: windowEnd } },
      { entry_time: null, in_time: null, created_at: { $gt: windowStart, $lt: windowEnd } }
    ]
  };

  const getDocEntryMs = (doc) => {
    const raw = doc?.entry_time || doc?.in_time || doc?.created_at;
    if (!raw) return NaN;
    return raw instanceof Date ? raw.getTime() : Date.parse(raw);
  };

  const matchesWithinWindow = (doc) => {
    if (!doc) return false;
    if (excludeId && doc.id === excludeId) return false;
    const ms = getDocEntryMs(doc);
    if (isNaN(ms)) return false;
    const docISTDate = doc.entry_ist_date || getISTDateStr(new Date(ms));
    if (targetISTDate && docISTDate !== targetISTDate) return false;
    return Math.abs(refMs - ms) < RECENT_ENTRY_COOLDOWN_MS;
  };

  const indexedAnd = [
    timeWindowFilter,
    { $or: [{ compact_plate: compactPlate }, { vehicle_number: compactPlate }] }
  ];
  if (excludeId) indexedAnd.push({ id: { $ne: excludeId } });

  const indexedMatches = await col
    .find({ $and: indexedAnd })
    .sort({ entry_time: -1, created_at: -1 })
    .limit(5)
    .toArray();
  const validIndexed = indexedMatches.find(matchesWithinWindow);
  if (validIndexed) return validIndexed;

  // Fallback for legacy records missing compact_plate
  const legacyAnd = [
    timeWindowFilter,
    { compact_plate: { $exists: false } }
  ];
  if (excludeId) legacyAnd.push({ id: { $ne: excludeId } });

  const legacyMatches = await col
    .find({ $and: legacyAnd })
    .sort({ entry_time: -1, created_at: -1 })
    .limit(25)
    .toArray();

  return (
    legacyMatches.find(doc => {
      if (!matchesWithinWindow(doc)) return false;
      return (
        normalizeVehicle(doc.plate_number) === compactPlate ||
        normalizeVehicle(doc.vehicle_number) === compactPlate
      );
    }) || null
  );
}

async function withInProcessPlateLock(lockKey, fn) {
  const previous = inProcessPlateLocks.get(lockKey) || Promise.resolve();
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const chained = previous.then(() => gate, () => gate);
  inProcessPlateLocks.set(lockKey, chained);

  await previous.catch(() => {});
  try {
    return await fn();
  } finally {
    release();
    if (inProcessPlateLocks.get(lockKey) === chained) {
      inProcessPlateLocks.delete(lockKey);
    }
  }
}

async function acquireDistributedDailyLock(db, lockKey, ownerId, location) {
  if (!db || typeof db.collection !== 'function') {
    return { acquired: true, dbLockUsed: false };
  }
  let locksCol;
  try {
    locksCol = db.collection('gate_locks');
  } catch {
    return { acquired: true, dbLockUsed: false };
  }
  if (!locksCol || typeof locksCol.findOneAndUpdate !== 'function') {
    return { acquired: true, dbLockUsed: false };
  }

  const now = new Date();
  const expiresAt = new Date(now.getTime() + 10000);
  try {
    const res = await locksCol.findOneAndUpdate(
      { _id: lockKey, expires_at: { $lte: now } },
      {
        $set: {
          owner_id: ownerId,
          location,
          acquired_at: now,
          expires_at: expiresAt
        }
      },
      { upsert: true, returnDocument: 'after' }
    );
    const lockDoc = res?.value ?? res;
    if (lockDoc && lockDoc.owner_id && lockDoc.owner_id !== ownerId) {
      return { acquired: false, dbLockUsed: true, locksCol };
    }
    return { acquired: true, dbLockUsed: true, locksCol };
  } catch (err) {
    if (err?.code === 11000) {
      return { acquired: false, dbLockUsed: true, locksCol };
    }
    return { acquired: true, dbLockUsed: false };
  }
}

async function releaseDistributedDailyLock(locksCol, lockKey, ownerId) {
  if (!locksCol || typeof locksCol.deleteOne !== 'function') return;
  try {
    await locksCol.deleteOne({ _id: lockKey, owner_id: ownerId });
  } catch (_) {}
}

export async function executeGlobalVehicleIn({
  db,
  movementsCol,
  authUser,
  body,
  normalizeVehicle,
  normalizeLocation,
  isLocationAllowedForUser,
  buildActiveInsideDateFilter,
  findActiveInsideMovement,
  isMovementActiveInside,
  serializeDoc,
  randomUUID
}) {
  const rawPlate = body?.plate_number || body?.plateNumber || body?.vehicleNumber || body?.vehicle_number || '';
  const compactPlate = normalizeVehicle(rawPlate);
  if (!compactPlate || compactPlate.length <= 2) {
    return { statusCode: 400, payload: { success: false, error: 'Vehicle number required' } };
  }

  const location = normalizeLocation(body?.location || body?.site || body?.entryGate);
  if (!isLocationAllowedForUser(authUser, location, normalizeLocation)) {
    return {
      statusCode: 403,
      payload: { success: false, error: `Forbidden: not authorized to record entries at ${location}.` }
    };
  }

  const clientOpId = typeof body?.client_op_id === 'string' && body.client_op_id.trim()
    ? body.client_op_id.trim()
    : (typeof body?.clientOperationId === 'string' && body.clientOperationId.trim() ? body.clientOperationId.trim() : null);

  const rawEntry = body?.entryTime || body?.entry_time || body?.in_time;
  const parsedEntry = rawEntry ? new Date(rawEntry) : new Date();
  const safeEntryDate = isNaN(parsedEntry.getTime()) ? new Date() : parsedEntry;
  const targetISTDate = getISTDateStr(safeEntryDate);

  // Fast idempotency + pre-lock global check across ALL sites (active-IN + 1-hour repeat window)
  const [existingOpPre, openSameDayPre, recentEntryPre] = await Promise.all([
    clientOpId ? movementsCol.findOne({ client_op_id: clientOpId }) : Promise.resolve(null),
    findActiveInsideMovement(movementsCol, rawPlate, null, targetISTDate),
    findRecentVehicleMovement(movementsCol, rawPlate, safeEntryDate, null, normalizeVehicle)
  ]);
  if (existingOpPre) {
    return { statusCode: 200, payload: { success: true, movement: serializeDoc(existingOpPre), idempotent: true } };
  }
  if (openSameDayPre) {
    return {
      statusCode: 409,
      payload: buildAlreadyInsideErrorPayload(rawPlate, openSameDayPre, targetISTDate, normalizeLocation, serializeDoc)
    };
  }
  if (recentEntryPre) {
    return {
      statusCode: 409,
      payload: buildRecentRepeatErrorPayload(rawPlate, recentEntryPre, safeEntryDate, normalizeLocation, serializeDoc)
    };
  }

  const lockKey = `in:${compactPlate}`;
  return withInProcessPlateLock(lockKey, async () => {
    const lockOwnerId = randomUUID();
    const lockRes = await acquireDistributedDailyLock(db, lockKey, lockOwnerId, location);

    if (!lockRes.acquired) {
      // Another instance/request won the atomic lock; wait briefly for its insert to commit so we can cite the exact site/time
      for (let attempt = 0; attempt < 3; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 45));
        const [winnerActive, winnerRecent] = await Promise.all([
          findActiveInsideMovement(movementsCol, rawPlate, null, targetISTDate),
          findRecentVehicleMovement(movementsCol, rawPlate, safeEntryDate, null, normalizeVehicle)
        ]);
        if (winnerActive) {
          return {
            statusCode: 409,
            payload: buildAlreadyInsideErrorPayload(rawPlate, winnerActive, targetISTDate, normalizeLocation, serializeDoc)
          };
        }
        if (winnerRecent) {
          return {
            statusCode: 409,
            payload: buildRecentRepeatErrorPayload(rawPlate, winnerRecent, safeEntryDate, normalizeLocation, serializeDoc)
          };
        }
      }
      return {
        statusCode: 409,
        payload: {
          success: false,
          code: 'CONCURRENT_ENTRY_IN_PROGRESS',
          error: `Concurrent entry rejected: ${rawPlate.trim()} is already being checked IN for ${formatISTDateDisplay(safeEntryDate) || targetISTDate} IST.`
        }
      };
    }

    try {
      const [existingOp, openSameDay, recentEntry] = await Promise.all([
        clientOpId ? movementsCol.findOne({ client_op_id: clientOpId }) : Promise.resolve(null),
        findActiveInsideMovement(movementsCol, rawPlate, null, targetISTDate),
        findRecentVehicleMovement(movementsCol, rawPlate, safeEntryDate, null, normalizeVehicle)
      ]);
      if (existingOp) {
        return { statusCode: 200, payload: { success: true, movement: serializeDoc(existingOp), idempotent: true } };
      }
      if (openSameDay) {
        return {
          statusCode: 409,
          payload: buildAlreadyInsideErrorPayload(rawPlate, openSameDay, targetISTDate, normalizeLocation, serializeDoc)
        };
      }
      if (recentEntry) {
        return {
          statusCode: 409,
          payload: buildRecentRepeatErrorPayload(rawPlate, recentEntry, safeEntryDate, normalizeLocation, serializeDoc)
        };
      }

      const nowServer = new Date();
      const movement = {
        id: randomUUID(),
        ...(clientOpId ? { client_op_id: clientOpId } : {}),
        compact_plate: compactPlate,
        vehicle_number: compactPlate,
        plate_number: rawPlate.trim(),
        location,
        entry_ist_date: targetISTDate,
        entry_time: safeEntryDate,
        exit_time: null,
        out_time: null,
        wheel_type: body?.wheel_type || body?.wheelType || '12 Wheel',
        vehicle_type: body?.vehicle_type || body?.vehicleType || '12 Wheel Tipper',
        driver_name: (body?.driver_name || body?.driverName || '').trim(),
        driver_phone: (body?.driver_phone || body?.driverPhone || '').trim(),
        staff_id: authUser?.id || null,
        created_by_id: authUser?.id || null,
        created_by_email: (authUser?.email || '').toLowerCase() || '',
        staff_name: authUser?.name || body?.staff_name || body?.staffName || body?.created_by || 'Gate Staff',
        created_by: authUser?.name || body?.staff_name || body?.staffName || body?.created_by || 'Gate Staff',
        remarks: (body?.remarks || body?.entryNotes || body?.entry_notes || '').trim(),
        team_id: body?.team_id || body?.teamId || '',
        team_name: (body?.team_name || body?.teamName || body?.team || (location === 'Site B' ? 'Team 2' : 'Team 1')).trim(),
        team: (body?.team || body?.team_name || body?.teamName || (location === 'Site B' ? 'Team 2' : 'Team 1')).trim(),
        entry_gate: body?.entryGate || location,
        exit_gate: null,
        status: 'inside',
        is_active_inside: true,
        created_at: nowServer,
        updated_at: nowServer,
      };

      try {
        await movementsCol.insertOne(movement);
      } catch (insertErr) {
        if (insertErr?.code === 11000) {
          if (clientOpId && (insertErr.keyPattern?.client_op_id || String(insertErr.message).includes('client_op_id'))) {
            const existingOpDup = await movementsCol.findOne({ client_op_id: clientOpId });
            if (existingOpDup) {
              return { statusCode: 200, payload: { success: true, movement: serializeDoc(existingOpDup), idempotent: true } };
            }
          }
          const [openCheck, recentCheck] = await Promise.all([
            findActiveInsideMovement(movementsCol, rawPlate, null, targetISTDate),
            findRecentVehicleMovement(movementsCol, rawPlate, safeEntryDate, null, normalizeVehicle)
          ]);
          if (openCheck) {
            return {
              statusCode: 409,
              payload: buildAlreadyInsideErrorPayload(rawPlate, openCheck, targetISTDate, normalizeLocation, serializeDoc)
            };
          }
          if (recentCheck) {
            return {
              statusCode: 409,
              payload: buildRecentRepeatErrorPayload(rawPlate, recentCheck, safeEntryDate, normalizeLocation, serializeDoc)
            };
          }
          return {
            statusCode: 409,
            payload: {
              success: false,
              code: 'LEGACY_INDEX_BLOCK',
              error: `Entry blocked by legacy MongoDB unique active-IN index because ${rawPlate.trim()} has an unexited previous-day IN at ${location}. Database index migration approval is required to drop the non-dated unique index.`
            }
          };
        }
        throw insertErr;
      }

      // Post-insert global concurrency guard across ALL sites (active-IN + 1-hour repeat window)
      const [concurrentActive, concurrentRecent] = await Promise.all([
        movementsCol
          .find({
            $and: [
              buildActiveInsideDateFilter(targetISTDate),
              { $or: [{ compact_plate: compactPlate }, { vehicle_number: compactPlate }] }
            ]
          })
          .sort({ created_at: 1, _id: 1 })
          .toArray(),
        findRecentVehicleMovement(movementsCol, rawPlate, safeEntryDate, movement.id, normalizeVehicle)
      ]);
      const validActive = concurrentActive.filter(isMovementActiveInside);
      if (validActive.length > 1 && validActive[0].id !== movement.id) {
        await movementsCol.deleteOne({ id: movement.id });
        return {
          statusCode: 409,
          payload: buildAlreadyInsideErrorPayload(rawPlate, validActive[0], targetISTDate, normalizeLocation, serializeDoc)
        };
      }
      if (concurrentRecent) {
        const recentCreated = concurrentRecent.created_at ? new Date(concurrentRecent.created_at).getTime() : 0;
        const myCreated = movement.created_at ? movement.created_at.getTime() : Date.now();
        if (recentCreated <= myCreated) {
          await movementsCol.deleteOne({ id: movement.id });
          return {
            statusCode: 409,
            payload: buildRecentRepeatErrorPayload(rawPlate, concurrentRecent, safeEntryDate, normalizeLocation, serializeDoc)
          };
        }
      }

      return { statusCode: 201, payload: { success: true, movement: serializeDoc(movement) } };
    } finally {
      if (lockRes.dbLockUsed) {
        await releaseDistributedDailyLock(lockRes.locksCol, lockKey, lockOwnerId);
      }
    }
  });
}

export async function executeCheckInside({
  movementsCol,
  authUser,
  searchParams,
  normalizeVehicle = defaultNormalizeVehicle,
  normalizeLocation,
  isLocationAllowedForUser,
  findActiveInsideMovement,
  serializeDoc
}) {
  const rawPlate = searchParams.get('plate') || '';
  const locParam = searchParams.get('location');
  const scopeParam = (searchParams.get('scope') || 'global').toLowerCase();
  const dateParam = searchParams.get('date') || getISTDateStr(new Date());
  const location = locParam ? normalizeLocation(locParam) : 'Site A';

  if (locParam && !isLocationAllowedForUser(authUser, location, normalizeLocation)) {
    return {
      statusCode: 403,
      payload: { success: false, error: `Forbidden: not authorized for ${location}.` }
    };
  }

  const lookupLocation = scopeParam === 'site' ? location : null;
  const nowCheck = new Date();
  const [open, recent] = await Promise.all([
    findActiveInsideMovement(movementsCol, rawPlate, lookupLocation, dateParam),
    findRecentVehicleMovement(movementsCol, rawPlate, nowCheck, null, normalizeVehicle)
  ]);

  const refDoc = open || recent;
  const existingSite = refDoc ? normalizeLocation(refDoc.location) : null;
  const entryRaw = refDoc ? (refDoc.entry_time || refDoc.in_time || refDoc.created_at) : null;
  const entryDate = refDoc ? (refDoc.entry_ist_date || getISTDateStr(entryRaw) || dateParam) : null;
  const entryDateDisplay = entryRaw ? formatISTDateDisplay(entryRaw) : null;
  const entryTime = entryRaw ? formatISTTimeDisplay(entryRaw) : null;

  let isCooldownBlocked = false;
  let remainingMinutes = 0;
  let nextAllowedTime = null;
  if (!open && recent) {
    const recentPayload = buildRecentRepeatErrorPayload(rawPlate, recent, nowCheck, normalizeLocation, serializeDoc);
    isCooldownBlocked = true;
    remainingMinutes = recentPayload.remainingMinutes;
    nextAllowedTime = recentPayload.nextAllowedTime;
  }

  return {
    statusCode: 200,
    payload: {
      success: true,
      location,
      scope: scopeParam === 'site' ? 'site' : 'global',
      date: dateParam,
      isInside: Boolean(open),
      isCooldownBlocked,
      cooldownMinutes: 60,
      remainingMinutes,
      nextAllowedTime,
      existingSite,
      entryDate,
      entryDateDisplay,
      entryTime,
      activeMovement: open ? serializeDoc(open) : null,
      recentMovement: recent ? serializeDoc(recent) : null
    }
  };
}

export async function executeAdminMovementUpdate({
  movementsCol,
  id,
  authUser,
  body,
  normalizeVehicle,
  normalizeLocation,
  isLocationAllowedForUser,
  isMovementActiveInside,
  findActiveInsideMovement,
  serializeDoc
}) {
  const existing = await movementsCol.findOne({ id });
  if (!existing) {
    return { statusCode: 404, payload: { success: false, error: 'Not found' } };
  }
  if (!isLocationAllowedForUser(authUser, existing.location, normalizeLocation)) {
    return {
      statusCode: 403,
      payload: { success: false, error: `Forbidden: not authorized to update movements at ${normalizeLocation(existing.location)}.` }
    };
  }

  const updateData = { updated_at: new Date() };
  if (body.plate_number || body.vehicle_number) {
    const p = body.plate_number || body.vehicle_number;
    updateData.plate_number = p.trim();
    updateData.compact_plate = normalizeVehicle(p);
    updateData.vehicle_number = normalizeVehicle(p);
  }
  if (body.remarks !== undefined) updateData.remarks = String(body.remarks ?? '').trim();
  if (body.team_name !== undefined) {
    updateData.team_name = body.team_name ? body.team_name.trim() : null;
    updateData.team = updateData.team_name;
  }
  if (body.team_id !== undefined) updateData.team_id = body.team_id;
  if (body.location !== undefined) updateData.location = normalizeLocation(body.location);

  const rawIn = body.in_time !== undefined ? body.in_time : body.entry_time;
  if (rawIn !== undefined && rawIn !== null && String(rawIn).trim() !== '') {
    const parsedIn = new Date(rawIn);
    if (isNaN(parsedIn.getTime())) {
      return { statusCode: 400, payload: { success: false, error: 'Invalid IN date/time format.' } };
    }
    updateData.entry_time = parsedIn;
    updateData.in_time = parsedIn;
    updateData.entry_ist_date = getISTDateStr(parsedIn);
  }

  const rawOut = body.out_time !== undefined ? body.out_time : body.exit_time;
  if (rawOut !== undefined && rawOut !== null && String(rawOut).trim() !== '') {
    const parsedOut = new Date(rawOut);
    if (isNaN(parsedOut.getTime())) {
      return { statusCode: 400, payload: { success: false, error: 'Invalid OUT date/time format.' } };
    }
    updateData.exit_time = parsedOut;
    updateData.out_time = parsedOut;
    updateData.status = 'exited';
    updateData.is_active_inside = false;
  }

  const candidateDoc = { ...existing, ...updateData };
  if (isMovementActiveInside(candidateDoc)) {
    const candidatePlate = candidateDoc.plate_number || candidateDoc.vehicle_number || '';
    const candidateDateIST =
      candidateDoc.entry_ist_date ||
      getISTDateStr(candidateDoc.entry_time || candidateDoc.in_time || candidateDoc.created_at);
    const conflict = await findActiveInsideMovement(movementsCol, candidatePlate, null, candidateDateIST);
    if (conflict && conflict.id !== id) {
      return {
        statusCode: 409,
        payload: buildAlreadyInsideErrorPayload(candidatePlate, conflict, candidateDateIST, normalizeLocation, serializeDoc)
      };
    }
  }

  let updated;
  try {
    const updatedRes = await movementsCol.findOneAndUpdate(
      { id },
      { $set: updateData },
      { returnDocument: 'after' }
    );
    updated = updatedRes?.value ?? updatedRes;
  } catch (err) {
    if (err?.code === 11000) {
      return {
        statusCode: 409,
        payload: { success: false, error: 'Cannot update record: duplicate active entry conflict exists for this vehicle.' }
      };
    }
    throw err;
  }

  if (!updated) return { statusCode: 404, payload: { success: false, error: 'Not found' } };
  return { statusCode: 200, payload: { success: true, movement: serializeDoc(updated) } };
}

const STAFF_LIMITED_EDIT_ALLOWED_KEYS = new Set([
  'location',
  'site',
  'plate_number',
  'plateNumber',
  'vehicle_number',
  'vehicleNumber',
  'expected_updated_at',
  'updated_at'
]);

function formatCanonicalVehiclePlate(compactPlate) {
  const m = String(compactPlate || '').match(/^([A-Z]{2})(\d{2})([A-Z]{1,2})(\d{4})$/);
  if (!m) return null;
  return `${m[1]} ${m[2]} ${m[3]} ${m[4]}`;
}

export async function executeStaffLimitedEdit({
  db,
  movementsCol,
  id,
  authUser,
  body,
  normalizeVehicle = defaultNormalizeVehicle,
  normalizeLocation,
  isLocationAllowedForUser,
  isMovementActiveInside,
  findActiveInsideMovement,
  serializeDoc,
  randomUUID
}) {
  if (!authUser || !authUser.id) {
    return { statusCode: 401, payload: { success: false, error: 'Authentication required.' } };
  }

  const cleanId = String(id || '').trim();
  if (!cleanId) {
    return { statusCode: 400, payload: { success: false, error: 'Movement id is required.' } };
  }

  const payload = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  const unauthorizedKeys = Object.keys(payload).filter(k => !STAFF_LIMITED_EDIT_ALLOWED_KEYS.has(k));
  if (unauthorizedKeys.length > 0) {
    return {
      statusCode: 403,
      payload: {
        success: false,
        code: 'UNAUTHORIZED_EDIT_FIELDS',
        error: `Forbidden: Staff Limited Edit only permits Site and Vehicle Number. Unauthorized field(s): ${unauthorizedKeys.join(', ')}`
      }
    };
  }

  const existingPre = await movementsCol.findOne({ id: cleanId });
  if (!existingPre) {
    return { statusCode: 404, payload: { success: false, error: 'Movement record not found.' } };
  }

  // Record ownership verification using authenticated JWT identity (never trust client-supplied staff_id)
  if (authUser.role !== 'admin') {
    const ownerId = existingPre.created_by_id || existingPre.staff_id || null;
    if (!ownerId || ownerId !== authUser.id) {
      return {
        statusCode: 403,
        payload: {
          success: false,
          code: 'OWNERSHIP_REQUIRED',
          error: 'Forbidden: You are only authorized to edit movement records created by your own account.'
        }
      };
    }
  }

  const existingLocation = normalizeLocation(existingPre.location);
  if (!isLocationAllowedForUser(authUser, existingLocation, normalizeLocation)) {
    return {
      statusCode: 403,
      payload: { success: false, error: `Forbidden: not authorized to edit records at ${existingLocation}.` }
    };
  }

  const rawLocInput = payload.location !== undefined ? payload.location : payload.site;
  const hasLocationInput = rawLocInput !== undefined && rawLocInput !== null && String(rawLocInput).trim() !== '';
  const nextLocation = hasLocationInput ? normalizeLocation(rawLocInput) : existingLocation;
  if (hasLocationInput && !isLocationAllowedForUser(authUser, nextLocation, normalizeLocation)) {
    return {
      statusCode: 403,
      payload: { success: false, error: `Forbidden: not authorized for ${nextLocation}.` }
    };
  }

  const rawPlateInput =
    payload.plate_number !== undefined
      ? payload.plate_number
      : (payload.plateNumber !== undefined
          ? payload.plateNumber
          : (payload.vehicle_number !== undefined ? payload.vehicle_number : payload.vehicleNumber));
  const hasPlateInput = rawPlateInput !== undefined && rawPlateInput !== null && String(rawPlateInput).trim() !== '';

  const existingRawPlate = existingPre.plate_number || existingPre.vehicle_number || '';
  const existingCompactPlate = existingPre.compact_plate || normalizeVehicle(existingRawPlate);
  const nextCompactPlate = hasPlateInput ? normalizeVehicle(rawPlateInput) : existingCompactPlate;

  let nextDisplayPlate = existingRawPlate;
  if (hasPlateInput) {
    const formatted = formatCanonicalVehiclePlate(nextCompactPlate);
    if (!formatted) {
      return {
        statusCode: 400,
        payload: {
          success: false,
          error: 'Invalid vehicle number format. Expected [2-letter State] [2 digits] [1-2 letters] [4 digits] (e.g. TN 20 BV 4231).'
        }
      };
    }
    nextDisplayPlate = formatted;
  }

  const locationChanged = nextLocation !== existingLocation;
  const plateChanged = nextCompactPlate !== existingCompactPlate;
  if (!locationChanged && !plateChanged) {
    return {
      statusCode: 400,
      payload: { success: false, error: 'No changes detected to Site or Vehicle Number.' }
    };
  }

  const expectedRawUpdatedAt = payload.expected_updated_at !== undefined ? payload.expected_updated_at : payload.updated_at;
  const expectedUpdatedMs = expectedRawUpdatedAt ? Date.parse(expectedRawUpdatedAt) : NaN;

  const lockKey = `in:${nextCompactPlate}`;
  return withInProcessPlateLock(lockKey, async () => {
    const lockOwnerId = randomUUID();
    const lockRes = await acquireDistributedDailyLock(db, lockKey, lockOwnerId, nextLocation);
    if (!lockRes.acquired) {
      return {
        statusCode: 409,
        payload: {
          success: false,
          code: 'CONCURRENT_EDIT_CONFLICT',
          error: `Concurrent modification in progress for ${nextDisplayPlate}. Please retry in a moment.`
        }
      };
    }

    try {
      const existing = await movementsCol.findOne({ id: cleanId });
      if (!existing) {
        return { statusCode: 404, payload: { success: false, error: 'Movement record not found.' } };
      }

      if (!isNaN(expectedUpdatedMs) && existing.updated_at) {
        const currentUpdatedMs = new Date(existing.updated_at).getTime();
        if (!isNaN(currentUpdatedMs) && currentUpdatedMs !== expectedUpdatedMs) {
          return {
            statusCode: 409,
            payload: {
              success: false,
              code: 'CONCURRENT_EDIT_CONFLICT',
              error: 'This movement record was updated concurrently by someone else. Please refresh and try again.'
            }
          };
        }
      }

      const currentLoc = normalizeLocation(existing.location);
      const currentRawPlate = existing.plate_number || existing.vehicle_number || '';
      const currentCompact = existing.compact_plate || normalizeVehicle(currentRawPlate);
      const actualLocationChanged = nextLocation !== currentLoc;
      const actualPlateChanged = nextCompactPlate !== currentCompact;
      if (!actualLocationChanged && !actualPlateChanged) {
        return { statusCode: 400, payload: { success: false, error: 'No changes detected to Site or Vehicle Number.' } };
      }

      const entryRaw = existing.entry_time || existing.in_time || existing.created_at;
      const entryDate = entryRaw ? new Date(entryRaw) : new Date();
      const entryISTDate = existing.entry_ist_date || getISTDateStr(entryDate);

      if (isMovementActiveInside(existing)) {
        const activeConflict = await findActiveInsideMovement(movementsCol, nextCompactPlate, null, entryISTDate);
        if (activeConflict && activeConflict.id !== cleanId) {
          return {
            statusCode: 409,
            payload: buildAlreadyInsideErrorPayload(nextDisplayPlate, activeConflict, entryISTDate, normalizeLocation, serializeDoc)
          };
        }
      }

      if (actualPlateChanged) {
        const recentConflict = await findRecentVehicleMovement(movementsCol, nextCompactPlate, entryDate, cleanId, normalizeVehicle);
        if (recentConflict) {
          return {
            statusCode: 409,
            payload: buildRecentRepeatErrorPayload(nextDisplayPlate, recentConflict, entryDate, normalizeLocation, serializeDoc)
          };
        }
      }

      const nowEdit = new Date();
      const updateData = { updated_at: nowEdit };
      const rollbackData = { updated_at: existing.updated_at || nowEdit };
      const changes = [];

      if (actualLocationChanged) {
        updateData.location = nextLocation;
        rollbackData.location = existing.location;
        if (!existing.entry_gate || normalizeLocation(existing.entry_gate) === currentLoc) {
          updateData.entry_gate = nextLocation;
          rollbackData.entry_gate = existing.entry_gate ?? null;
        }
        changes.push({
          field: 'location',
          previous_value: currentLoc,
          new_value: nextLocation
        });
      }

      if (actualPlateChanged) {
        updateData.plate_number = nextDisplayPlate;
        updateData.compact_plate = nextCompactPlate;
        updateData.vehicle_number = nextCompactPlate;
        rollbackData.plate_number = existing.plate_number;
        rollbackData.compact_plate = existing.compact_plate;
        rollbackData.vehicle_number = existing.vehicle_number;
        changes.push({
          field: 'vehicle_number',
          previous_value: currentRawPlate,
          new_value: nextDisplayPlate
        });
      }

      const atomicFilter = { id: cleanId };
      if (existing.updated_at) {
        atomicFilter.updated_at = existing.updated_at;
      }

      let updated = null;
      try {
        const updatedRes = await movementsCol.findOneAndUpdate(
          atomicFilter,
          { $set: updateData },
          { returnDocument: 'after' }
        );
        updated = updatedRes?.value ?? updatedRes;
      } catch (err) {
        if (err?.code === 11000) {
          return {
            statusCode: 409,
            payload: {
              success: false,
              code: 'ALREADY_INSIDE',
              error: `Cannot update movement: ${nextDisplayPlate} conflicts with an active entry on ${formatISTDateDisplay(entryDate) || entryISTDate}.`
            }
          };
        }
        throw err;
      }

      if (!updated) {
        return {
          statusCode: 409,
          payload: {
            success: false,
            code: 'CONCURRENT_EDIT_CONFLICT',
            error: 'This movement record was updated concurrently. Please refresh and retry.'
          }
        };
      }

      // Fail-closed immutable audit trail creation (STAFF_LIMITED_EDIT)
      const istTimestampDisplay = `${formatISTDateDisplay(nowEdit)}, ${formatISTTimeDisplay(nowEdit)} IST`;
      const actorEmail = (authUser.email || '').toLowerCase();
      const actorName = authUser.name || authUser.full_name || 'Gate Staff';
      const actorLabel = actorEmail ? `${actorName} (${actorEmail})` : actorName;
      const auditDoc = {
        id: randomUUID(),
        timestamp: nowEdit,
        timestamp_ist: istTimestampDisplay,
        actor: actorLabel,
        actor_email: actorEmail,
        staff_id: authUser.id,
        action: 'STAFF_LIMITED_EDIT',
        target: nextDisplayPlate,
        movement_id: cleanId,
        location: nextLocation,
        changes,
        details: `Staff Limited Edit by ${actorLabel} [${authUser.id}] at ${istTimestampDisplay}: ${changes.map(c => `${c.field} "${c.previous_value}" -> "${c.new_value}"`).join('; ')}`,
        severity: 'info'
      };

      try {
        const auditCol = db?.collection?.('audit_logs');
        if (!auditCol || typeof auditCol.insertOne !== 'function') {
          throw new Error('Audit log storage unavailable');
        }
        const auditInsertRes = await auditCol.insertOne(auditDoc);
        if (auditInsertRes && auditInsertRes.acknowledged === false) {
          throw new Error('Audit log write not acknowledged');
        }
      } catch (auditErr) {
        await movementsCol.updateOne({ id: cleanId }, { $set: rollbackData }).catch(() => {});
        return {
          statusCode: 500,
          payload: {
            success: false,
            code: 'AUDIT_LOG_FAILED',
            error: `Audit logging failed (${auditErr.message || 'DB error'}); edit was safely rolled back.`
          }
        };
      }

      return {
        statusCode: 200,
        payload: {
          success: true,
          movement: serializeDoc(updated),
          auditLog: {
            ...auditDoc,
            timestamp: nowEdit.toISOString()
          }
        }
      };
    } finally {
      if (lockRes.dbLockUsed) {
        await releaseDistributedDailyLock(lockRes.locksCol, lockKey, lockOwnerId);
      }
    }
  });
}
