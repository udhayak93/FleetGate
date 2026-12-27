// lib/movementEntryGuard.js
// Shared same-day global active-IN/OUT validation, Asia/Kolkata daily fresh start,
// unique-index mode detection, and atomic concurrency lock guard across all sites.

const inProcessPlateLocks = new Map();

function defaultNormalizeVehicle(v) {
  return String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').trim();
}

export function isPermitFreeSite(loc) {
  const norm = String(loc || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  return norm === 'UNIQUE' || norm === 'SITEUNIQUE';
}

export async function isPermitAccessEnabled(db) {
  if (!db || typeof db.collection !== 'function') return true;
  try {
    const settingsCol = db.collection('settings');
    if (!settingsCol || typeof settingsCol.findOne !== 'function') return true;
    const doc = await settingsCol.findOne({ key: 'permit_access_control' });
    if (!doc || doc.enabled === undefined) return true;
    return Boolean(doc.enabled);
  } catch {
    return true;
  }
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

/**
 * Safely establish the global same-day IST active-IN partial unique index
 * { compact_plate: 1, entry_ist_date: 1 } (where is_active_inside === true)
 * and ONLY drop the non-dated legacy { compact_plate, location } unique index
 * after confirming zero active records are missing required keys and the new
 * unique index is active in MongoDB. Zero document deletes or mutations.
 */
export async function ensureDailyGlobalMovementIndexes(movementsCol) {
  if (!movementsCol || typeof movementsCol.createIndex !== 'function') {
    return { mode: 'none', hasActiveUniqueIndex: false, hasMissingKeys: true, indexesSummary: [] };
  }

  const activeMissingKeysDoc = await movementsCol
    .findOne(
      {
        is_active_inside: true,
        $or: [{ compact_plate: { $exists: false } }, { entry_ist_date: { $exists: false } }]
      },
      { projection: { _id: 1 } }
    )
    .catch(() => ({ _id: 'check_failed' }));

  let dailyCreatedOrPresent = false;
  if (!activeMissingKeysDoc) {
    dailyCreatedOrPresent = await movementsCol
      .createIndex(
        { compact_plate: 1, entry_ist_date: 1 },
        {
          name: 'uniq_active_inside_global_daily_ist',
          unique: true,
          partialFilterExpression: { is_active_inside: true }
        }
      )
      .then(() => true)
      .catch(() => false);
  }

  let indexes =
    typeof movementsCol.indexes === 'function'
      ? await movementsCol.indexes().catch(() => [])
      : [];

  const dailyIx = Array.isArray(indexes)
    ? indexes.find(
        ix =>
          ix?.unique &&
          ix?.key?.compact_plate === 1 &&
          ix?.key?.entry_ist_date === 1 &&
          !ix?.key?.location &&
          ix?.partialFilterExpression?.is_active_inside === true
      )
    : null;

  if (dailyCreatedOrPresent && dailyIx) {
    const legacyIndexes = indexes.filter(
      ix =>
        ix?.unique &&
        ix?.key?.compact_plate === 1 &&
        ix?.key?.location === 1 &&
        !ix?.key?.entry_ist_date &&
        ix?.name
    );
    for (const lx of legacyIndexes) {
      await movementsCol.dropIndex(lx.name).catch(() => {});
    }
    if (legacyIndexes.length > 0 && typeof movementsCol.indexes === 'function') {
      indexes = await movementsCol.indexes().catch(() => indexes);
    }
  }

  const ixInfo = detectMovementUniqueIndexMode(indexes);
  const indexesSummary = (Array.isArray(indexes) ? indexes : []).map(ix => ({
    name: ix.name,
    key: ix.key,
    unique: Boolean(ix.unique),
    ...(ix.partialFilterExpression ? { partialFilterExpression: ix.partialFilterExpression } : {})
  }));

  return {
    mode: ixInfo.mode,
    hasActiveUniqueIndex: Boolean(ixInfo.hasGlobalDailyIstUnique && !activeMissingKeysDoc),
    hasMissingKeys: Boolean(activeMissingKeysDoc),
    indexesSummary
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
    error: `Vehicle ${plateDisplay} is already INSIDE ${existingSite} today (${entryDateDisplay} at ${entryTime} IST). Please record OUT at ${existingSite} before entering another site.`
  };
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
  requestDeviceId = null,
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
  if (authUser?.role === 'user') {
    return {
      statusCode: 403,
      payload: {
        success: false,
        code: 'READ_ONLY_USER',
        error: 'Forbidden: Read-only User accounts cannot record vehicle entries.'
      }
    };
  }
  if (authUser?.role === 'permit') {
    return {
      statusCode: 403,
      payload: {
        success: false,
        code: 'PERMIT_VERIFY_ONLY',
        error: 'Forbidden: Permit Team accounts can only perform Permit / Team Verification.'
      }
    };
  }
  if (authUser?.is_temporary_admin) {
    return {
      statusCode: 403,
      payload: {
        success: false,
        code: 'TEMP_ADMIN_DELETE_ONLY',
        error: 'Forbidden: Temporary Admin access is restricted to deleting vehicle movements only.'
      }
    };
  }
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

  // Fast idempotency + pre-lock global active-IN check across all sites
  const [existingOpPre, openSameDayPre] = await Promise.all([
    clientOpId ? movementsCol.findOne({ client_op_id: clientOpId }) : Promise.resolve(null),
    findActiveInsideMovement(movementsCol, rawPlate, null, targetISTDate)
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

  const lockKey = `in:${compactPlate}`;
  return withInProcessPlateLock(lockKey, async () => {
    const lockOwnerId = randomUUID();
    const lockRes = await acquireDistributedDailyLock(db, lockKey, lockOwnerId, location);

    if (!lockRes.acquired) {
      // Another instance/request won the atomic lock; wait briefly for its insert to commit so we can cite the exact site/time
      for (let attempt = 0; attempt < 3; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 45));
        const winnerActive = await findActiveInsideMovement(movementsCol, rawPlate, null, targetISTDate);
        if (winnerActive) {
          return {
            statusCode: 409,
            payload: buildAlreadyInsideErrorPayload(rawPlate, winnerActive, targetISTDate, normalizeLocation, serializeDoc)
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
      const [existingOp, openSameDay] = await Promise.all([
        clientOpId ? movementsCol.findOne({ client_op_id: clientOpId }) : Promise.resolve(null),
        findActiveInsideMovement(movementsCol, rawPlate, null, targetISTDate)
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

      const dayStartUtc = new Date(`${targetISTDate}T00:00:00.000+05:30`);
      const dayEndUtc = !isNaN(dayStartUtc.getTime()) ? new Date(dayStartUtc.getTime() + 86400000) : null;
      const dailyDateScopeFilter = dayEndUtc
        ? {
            $or: [
              { entry_ist_date: targetISTDate },
              { entry_time: { $gte: dayStartUtc, $lt: dayEndUtc } }
            ]
          }
        : { entry_ist_date: targetISTDate };
      const crossSiteTripFilter = {
        $and: [
          { $or: [{ compact_plate: compactPlate }, { vehicle_number: compactPlate }] },
          dailyDateScopeFilter
        ]
      };

      // Single projection read computes BOTH global daily trip number and daily permit verification status
      // (Daily Permit Verification Reset at 00:00 IST across Sites A-E: Trip 1 requires verification, Trip 2+ skips;
      // Site UNIQUE is always permit-free and never satisfies Site A-E verification).
      const todayVehicleDocs = await movementsCol
        .find(crossSiteTripFilter, {
          projection: {
            _id: 0,
            id: 1,
            location: 1,
            is_deleted: 1,
            permit_status: 1,
            permit_verified: 1,
            requires_permit_verification: 1
          }
        })
        .toArray()
        .catch(() => null);

      const existingTodayCount = Array.isArray(todayVehicleDocs) ? todayVehicleDocs.length : 0;
      const crossSiteTripNumber = existingTodayCount + 1;
      const permitFreeLocation = isPermitFreeSite(location);
      const hasVerifiedPermitToday = Array.isArray(todayVehicleDocs)
        ? todayVehicleDocs.some(
            (d) =>
              d &&
              d.is_deleted !== true &&
              !isPermitFreeSite(d.location) &&
              (d.permit_status === 'VERIFIED' || (d.permit_verified === true && d.requires_permit_verification !== false))
          )
        : false;
      const isPermitRequiredForEntry = permitFreeLocation ? false : !hasVerifiedPermitToday;

      const nowServer = new Date();
      const movement = {
        id: randomUUID(),
        ...(clientOpId ? { client_op_id: clientOpId } : {}),
        compact_plate: compactPlate,
        vehicle_number: compactPlate,
        plate_number: rawPlate.trim(),
        location,
        entry_ist_date: targetISTDate,
        trip_number: crossSiteTripNumber,
        visit_number: crossSiteTripNumber,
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
        created_by_staff_mode: authUser?.staff_mode || null,
        created_device_id: requestDeviceId || null,
        staff_name: authUser?.name || body?.staff_name || body?.staffName || body?.created_by || 'Gate Staff',
        created_by: authUser?.name || body?.staff_name || body?.staffName || body?.created_by || 'Gate Staff',
        remarks: (body?.remarks || body?.entryNotes || body?.entry_notes || '').trim(),
        team_id: body?.team_id || body?.teamId || '',
        team_name: (body?.team_name || body?.teamName || body?.team || (location === 'Site B' ? 'Team 2' : (location === 'Site C' ? 'Team 3' : (location === 'Site D' ? 'Team 4' : 'Team 1')))).trim(),
        team: (body?.team || body?.team_name || body?.teamName || (location === 'Site B' ? 'Team 2' : (location === 'Site C' ? 'Team 3' : (location === 'Site D' ? 'Team 4' : 'Team 1')))).trim(),
        entry_gate: body?.entryGate || location,
        exit_gate: null,
        requires_permit_verification: isPermitRequiredForEntry,
        permit_status: isPermitRequiredForEntry ? 'PENDING' : 'NOT_REQUIRED',
        permit_verified: permitFreeLocation ? false : Boolean(hasVerifiedPermitToday),
        ...(isPermitRequiredForEntry
          ? {}
          : { permit_skip_reason: permitFreeLocation ? 'SITE_UNIQUE_PERMIT_FREE' : 'SUBSEQUENT_TRIP_VERIFIED_TODAY' }),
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
          const openCheck = await findActiveInsideMovement(movementsCol, rawPlate, null, targetISTDate);
          if (openCheck) {
            return {
              statusCode: 409,
              payload: buildAlreadyInsideErrorPayload(rawPlate, openCheck, targetISTDate, normalizeLocation, serializeDoc)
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

      // Post-insert global concurrency guard across ALL sites (same IST day)
      const concurrentActive = await movementsCol
        .find({
          $and: [
            buildActiveInsideDateFilter(targetISTDate),
            { $or: [{ compact_plate: compactPlate }, { vehicle_number: compactPlate }] }
          ]
        })
        .sort({ created_at: 1, _id: 1 })
        .toArray();
      const validActive = concurrentActive.filter(isMovementActiveInside);
      if (validActive.length > 1 && validActive[0].id !== movement.id) {
        await movementsCol.deleteOne({ id: movement.id });
        return {
          statusCode: 409,
          payload: buildAlreadyInsideErrorPayload(rawPlate, validActive[0], targetISTDate, normalizeLocation, serializeDoc)
        };
      }

      return { statusCode: 201, payload: { success: true, movement: serializeDoc(movement) } };
    } finally {
      if (lockRes.dbLockUsed) {
        await releaseDistributedDailyLock(lockRes.locksCol, lockKey, lockOwnerId);
      }
    }
  });
}

export async function executeGlobalVehicleOut({
  movementsCol,
  authUser,
  body,
  requestDeviceId = null,
  normalizeLocation,
  isLocationAllowedForUser,
  activeInsideFilter,
  serializeDoc
}) {
  if (!authUser || !authUser.id) {
    return { statusCode: 401, payload: { success: false, error: 'Authentication required to record exit.' } };
  }
  if (authUser.role === 'user') {
    return {
      statusCode: 403,
      payload: {
        success: false,
        code: 'READ_ONLY_USER',
        error: 'Forbidden: Read-only User accounts cannot record vehicle exits.'
      }
    };
  }
  if (authUser.role === 'permit') {
    return {
      statusCode: 403,
      payload: {
        success: false,
        code: 'PERMIT_VERIFY_ONLY',
        error: 'Forbidden: Permit Team accounts cannot record vehicle OUT.'
      }
    };
  }
  if (authUser.is_temporary_admin) {
    return {
      statusCode: 403,
      payload: {
        success: false,
        code: 'TEMP_ADMIN_DELETE_ONLY',
        error: 'Forbidden: Temporary Admin access is restricted to deleting vehicle movements only.'
      }
    };
  }
  if (authUser.role === 'staff' && authUser.staff_mode === 'in') {
    return {
      statusCode: 403,
      payload: {
        success: false,
        code: 'STAFF_IN_NO_OUT',
        error: 'Forbidden: IN Staff login has Read-Only access to records and cannot perform Vehicle OUT.'
      }
    };
  }

  const movementId = body?.movementId || body?.movement_id || body?.id;
  if (!movementId) {
    return { statusCode: 400, payload: { success: false, error: 'movementId required' } };
  }

  const clientOpId = typeof body?.client_op_id === 'string' && body.client_op_id.trim()
    ? body.client_op_id.trim()
    : (typeof body?.clientOperationId === 'string' && body.clientOperationId.trim() ? body.clientOperationId.trim() : null);

  const existingBeforeOut = await movementsCol.findOne({ id: movementId });
  if (!existingBeforeOut) {
    return { statusCode: 404, payload: { success: false, error: 'Movement not found' } };
  }

  if (clientOpId && existingBeforeOut.exit_op_id === clientOpId) {
    return { statusCode: 200, payload: { success: true, movement: serializeDoc(existingBeforeOut), idempotent: true } };
  }

  // OUT Staff can perform OUT for both other staff's IN entries and vehicles registered through their own IN entry,
  // while IN Staff (staff_mode === 'in') remains strictly blocked from all OUT operations above.
  const activeSite = normalizeLocation(existingBeforeOut.location);
  if (!isLocationAllowedForUser(authUser, activeSite, normalizeLocation)) {
    return {
      statusCode: 403,
      payload: { success: false, error: `Forbidden: not authorized to check out vehicles at ${activeSite}.` }
    };
  }

  // Strict same-site OUT: reject missing, ambiguous, or mismatched site (no Admin/multi-site bypass)
  const rawSiteCandidates = [
    body?.location,
    body?.site,
    body?.outSite,
    body?.out_site,
    body?.exitSite,
    body?.exit_site
  ]
    .filter(v => v !== undefined && v !== null && String(v).trim() !== '')
    .map(v => String(v).trim());

  const gateRaw = body?.exitGate ?? body?.exit_gate;
  if (gateRaw && typeof gateRaw === 'string' && /^(site[\s_-]*[a-z0-9]+)$/i.test(gateRaw.trim())) {
    rawSiteCandidates.push(gateRaw.trim());
  }

  const plateDisplay = existingBeforeOut.plate_number || existingBeforeOut.compact_plate || 'Vehicle';

  if (rawSiteCandidates.length === 0) {
    return {
      statusCode: 400,
      payload: {
        success: false,
        code: 'MISSING_OUT_SITE',
        existingSite: activeSite,
        error: `Valid site location is required to record OUT. Please record OUT at ${activeSite}.`
      }
    };
  }

  const normalizedCandidates = Array.from(new Set(rawSiteCandidates.map(s => (s.toUpperCase() === 'ALL' ? 'ALL' : normalizeLocation(s)))));
  if (normalizedCandidates.includes('ALL') || normalizedCandidates.length > 1) {
    return {
      statusCode: 400,
      payload: {
        success: false,
        code: 'AMBIGUOUS_OUT_SITE',
        existingSite: activeSite,
        error: `Ambiguous OUT site: an exact active site is required. Please record OUT at ${activeSite}.`
      }
    };
  }

  const requestedOutSite = normalizedCandidates[0];
  if (!requestedOutSite || requestedOutSite !== activeSite) {
    return {
      statusCode: 409,
      payload: {
        success: false,
        code: 'WRONG_SITE_OUT',
        existingSite: activeSite,
        requestedSite: requestedOutSite,
        error: `Wrong site: ${plateDisplay} is currently INSIDE ${activeSite}. Please record OUT at ${activeSite}.`
      }
    };
  }

  // Enforce Permit Verification only when required (First Trip).
  // Trip 2+ across all sites (A-E) has requires_permit_verification: false / permit_status: 'NOT_REQUIRED',
  // and pre-upgrade legacy records without these fields are grandfathered.
  const outPermitStatus = String(existingBeforeOut.permit_status || '').toUpperCase();
  const requiresPermitVerify =
    existingBeforeOut.requires_permit_verification !== false &&
    outPermitStatus !== 'NOT_REQUIRED' &&
    outPermitStatus !== 'SKIPPED' &&
    (Boolean(existingBeforeOut.requires_permit_verification) || outPermitStatus === 'PENDING');
  const isPermitVerified =
    outPermitStatus === 'VERIFIED' ||
    existingBeforeOut.permit_verified === true;
  if (requiresPermitVerify && !isPermitVerified && authUser.role !== 'admin') {
    return {
      statusCode: 403,
      payload: {
        success: false,
        code: 'PERMIT_VERIFICATION_REQUIRED',
        error: `Permit / Team Verification must be completed for ${plateDisplay} before recording OUT.`
      }
    };
  }

  const rawExit = body?.exitTime || body?.exit_time || body?.out_time;
  const parsedExit = rawExit ? new Date(rawExit) : new Date();
  const exitDate = isNaN(parsedExit.getTime()) ? new Date() : parsedExit;
  const updateData = {
    exit_time: exitDate,
    out_time: exitDate,
    exit_gate: gateRaw || activeSite || 'Main Gate',
    out_staff_name: authUser?.name || body?.staff_name || body?.staffName || body?.created_by || 'Gate Staff',
    status: 'exited',
    is_active_inside: false,
    updated_at: new Date(),
  };
  if (clientOpId) updateData.exit_op_id = clientOpId;
  if (body?.remarks) {
    updateData.exit_remarks = body.remarks;
  }

  const updatedRes = await movementsCol.findOneAndUpdate(
    { id: movementId, ...activeInsideFilter },
    { $set: updateData },
    { returnDocument: 'after' }
  );
  const updated = updatedRes && typeof updatedRes === 'object' && 'value' in updatedRes
    ? updatedRes.value
    : updatedRes;

  if (!updated) {
    const existing = await movementsCol.findOne({ id: movementId });
    if (!existing) return { statusCode: 404, payload: { success: false, error: 'Movement not found' } };
    if (clientOpId && existing.exit_op_id === clientOpId) {
      return { statusCode: 200, payload: { success: true, movement: serializeDoc(existing), idempotent: true } };
    }
    return { statusCode: 409, payload: { success: false, error: 'Already exited' } };
  }

  return { statusCode: 200, payload: { success: true, movement: serializeDoc(updated) } };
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
  const open = await findActiveInsideMovement(movementsCol, rawPlate, lookupLocation, dateParam);

  const existingSite = open ? normalizeLocation(open.location) : null;
  const entryRaw = open ? (open.entry_time || open.in_time || open.created_at) : null;
  const entryDate = open ? (open.entry_ist_date || getISTDateStr(entryRaw) || dateParam) : null;
  const entryDateDisplay = entryRaw ? formatISTDateDisplay(entryRaw) : null;
  const entryTime = entryRaw ? formatISTTimeDisplay(entryRaw) : null;

  return {
    statusCode: 200,
    payload: {
      success: true,
      location,
      scope: scopeParam === 'site' ? 'site' : 'global',
      date: dateParam,
      isInside: Boolean(open),
      existingSite,
      entryDate,
      entryDateDisplay,
      entryTime,
      activeMovement: open ? serializeDoc(open) : null
    }
  };
}

export async function executeAdminMovementUpdate({
  db = null,
  movementsCol,
  id,
  authUser,
  body,
  normalizeVehicle,
  normalizeLocation,
  isLocationAllowedForUser,
  isMovementActiveInside,
  findActiveInsideMovement,
  serializeDoc,
  randomUUID = () => globalThis.crypto?.randomUUID?.() || `id_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
}) {
  if (authUser?.is_temporary_admin) {
    return {
      statusCode: 403,
      payload: {
        success: false,
        code: 'TEMP_ADMIN_DELETE_ONLY',
        error: 'Forbidden: Temporary Admin access is restricted to deleting vehicle movements only.'
      }
    };
  }
  const existing = await movementsCol.findOne({ id });
  if (!existing) {
    return { statusCode: 404, payload: { success: false, error: 'Not found' } };
  }
  const existingLoc = normalizeLocation(existing.location);
  if (!isLocationAllowedForUser(authUser, existingLoc, normalizeLocation)) {
    return {
      statusCode: 403,
      payload: { success: false, error: `Forbidden: not authorized to update movements at ${existingLoc}.` }
    };
  }

  const nowUpdate = new Date();
  const updateData = { updated_at: nowUpdate };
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

  let siteChanged = false;
  let nextLocation = existingLoc;
  if (body.location !== undefined) {
    nextLocation = normalizeLocation(body.location);
    if (!isLocationAllowedForUser(authUser, nextLocation, normalizeLocation)) {
      return {
        statusCode: 403,
        payload: { success: false, error: `Forbidden: not authorized to assign movements to ${nextLocation}.` }
      };
    }
    if (nextLocation !== existingLoc) {
      siteChanged = true;
      updateData.location = nextLocation;
      if (isPermitFreeSite(nextLocation)) {
        updateData.requires_permit_verification = false;
        updateData.permit_status = 'NOT_REQUIRED';
        updateData.permit_verified = false;
        updateData.permit_skip_reason = 'SITE_UNIQUE_PERMIT_FREE';
      } else if (isPermitFreeSite(existingLoc) && String(existing.permit_status || '').toUpperCase() === 'NOT_REQUIRED') {
        const entryRaw = existing.entry_time || existing.in_time || existing.created_at;
        const entryIST = existing.entry_ist_date || getISTDateStr(entryRaw || nowUpdate);
        const targetCompact = updateData.compact_plate || existing.compact_plate || normalizeVehicle(existing.plate_number || existing.vehicle_number);
        const verifiedAtAtoEToday = await movementsCol
          .findOne(
            {
              id: { $ne: id },
              is_deleted: { $ne: true },
              entry_ist_date: entryIST,
              $or: [{ compact_plate: targetCompact }, { vehicle_number: targetCompact }],
              $or: [
                { permit_status: 'VERIFIED' },
                { permit_verified: true, requires_permit_verification: { $ne: false } }
              ]
            },
            { projection: { _id: 0, id: 1, location: 1 } }
          )
          .catch(() => null);
        const hasVerifiedSiteAtoE = Boolean(verifiedAtAtoEToday && !isPermitFreeSite(verifiedAtAtoEToday.location));
        if (hasVerifiedSiteAtoE) {
          updateData.requires_permit_verification = false;
          updateData.permit_status = 'NOT_REQUIRED';
          updateData.permit_verified = true;
          updateData.permit_skip_reason = 'SUBSEQUENT_TRIP_VERIFIED_TODAY';
        } else if (isMovementActiveInside(existing) || Number(existing.trip_number || existing.visit_number || 1) === 1) {
          updateData.requires_permit_verification = true;
          updateData.permit_status = 'PENDING';
          updateData.permit_verified = false;
          updateData.permit_skip_reason = null;
        }
      }
    }
  }

  const rawIn = body.in_time !== undefined ? body.in_time : body.entry_time;
  if (rawIn !== undefined && rawIn !== null && String(rawIn).trim() !== '') {
    const parsedIn = new Date(rawIn);
    if (isNaN(parsedIn.getTime())) {
      return { statusCode: 400, payload: { success: false, error: 'Invalid IN date/time format.' } };
    }
    const existingInMs = existing.entry_time ? new Date(existing.entry_time).getTime() : NaN;
    if (isNaN(existingInMs) || parsedIn.getTime() !== existingInMs) {
      updateData.entry_time = parsedIn;
      updateData.in_time = parsedIn;
      updateData.entry_ist_date = getISTDateStr(parsedIn);
    }
  }

  const rawOut = body.out_time !== undefined ? body.out_time : body.exit_time;
  if (rawOut !== undefined && rawOut !== null && String(rawOut).trim() !== '') {
    const parsedOut = new Date(rawOut);
    if (isNaN(parsedOut.getTime())) {
      return { statusCode: 400, payload: { success: false, error: 'Invalid OUT date/time format.' } };
    }
    const existingOutMs = existing.exit_time ? new Date(existing.exit_time).getTime() : NaN;
    if (isNaN(existingOutMs) || parsedOut.getTime() !== existingOutMs) {
      updateData.exit_time = parsedOut;
      updateData.out_time = parsedOut;
      updateData.status = 'exited';
      updateData.is_active_inside = false;
    }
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
  const siteHistoryEntry = siteChanged
    ? {
        id: randomUUID(),
        action: 'ADMIN_SITE_CHANGED',
        old_location: existingLoc,
        new_location: nextLocation,
        editor_id: authUser.id,
        editor_name: authUser.name || authUser.full_name || 'Admin',
        editor_email: (authUser.email || '').toLowerCase(),
        edited_at: nowUpdate.toISOString()
      }
    : null;
  try {
    const updateOp = {
      $set: updateData,
      ...(siteHistoryEntry ? { $push: { site_edit_history: siteHistoryEntry } } : {})
    };
    const updatedRes = await movementsCol.findOneAndUpdate(
      { id },
      updateOp,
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
  if (siteChanged && db?.collection) {
    const auditCol = db.collection('audit_logs');
    auditCol
      ?.insertOne?.({
        id: randomUUID(),
        timestamp: nowUpdate,
        actor: `${authUser.name || authUser.full_name || 'Admin'} (${authUser.email || 'admin'})`,
        actor_email: (authUser.email || '').toLowerCase(),
        staff_id: authUser.id,
        action: 'ADMIN_SITE_CHANGED',
        target: updated.plate_number || existing.plate_number || id,
        movement_id: id,
        location: nextLocation,
        old_location: existingLoc,
        new_location: nextLocation,
        details: `Admin updated destination Site on Movement ${id} from ${existingLoc} -> ${nextLocation}. Original timestamps preserved.`,
        severity: 'info'
      })
      ?.catch?.(() => {});
  }
  return { statusCode: 200, payload: { success: true, movement: serializeDoc(updated) } };
}

const STAFF_LIMITED_EDIT_ALLOWED_KEYS = new Set([
  'location',
  'site',
  'plate_number',
  'plateNumber',
  'vehicle_number',
  'vehicleNumber',
  'entry_time',
  'in_time',
  'exit_time',
  'out_time',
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
  if (authUser.role === 'user') {
    return {
      statusCode: 403,
      payload: {
        success: false,
        code: 'READ_ONLY_USER',
        error: 'Forbidden: Read-only User accounts cannot edit movement records.'
      }
    };
  }
  if (authUser.role === 'permit') {
    return {
      statusCode: 403,
      payload: {
        success: false,
        code: 'PERMIT_VERIFY_ONLY',
        error: 'Forbidden: Permit Team accounts must use Permit Verification.'
      }
    };
  }
  if (authUser.is_temporary_admin) {
    return {
      statusCode: 403,
      payload: {
        success: false,
        code: 'TEMP_ADMIN_DELETE_ONLY',
        error: 'Forbidden: Temporary Admin access is restricted to deleting vehicle movements only.'
      }
    };
  }
  if (authUser.role === 'staff' && authUser.staff_mode === 'in') {
    return {
      statusCode: 403,
      payload: {
        success: false,
        code: 'STAFF_IN_READ_ONLY',
        error: 'Forbidden: IN Staff login has Read-Only access to existing records and cannot edit movements.'
      }
    };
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
        error: `Forbidden: Staff Limited Edit only permits Site, Vehicle Number, and IN/OUT Time. Unauthorized field(s): ${unauthorizedKeys.join(', ')}`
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

  const existingEntryRaw = existingPre.entry_time || existingPre.in_time || existingPre.created_at;
  const existingEntryMs = existingEntryRaw ? new Date(existingEntryRaw).getTime() : NaN;
  const rawEntryInput = payload.entry_time !== undefined ? payload.entry_time : payload.in_time;
  const hasEntryTimeInput = rawEntryInput !== undefined && rawEntryInput !== null && String(rawEntryInput).trim() !== '';
  let nextEntryDateObj = !isNaN(existingEntryMs) ? new Date(existingEntryMs) : null;
  if (hasEntryTimeInput) {
    const parsed = new Date(rawEntryInput);
    if (isNaN(parsed.getTime())) {
      return { statusCode: 400, payload: { success: false, error: 'Invalid IN time format.' } };
    }
    nextEntryDateObj = parsed;
  }

  const existingExitRaw = existingPre.exit_time || existingPre.out_time || null;
  const existingExitMs = existingExitRaw ? new Date(existingExitRaw).getTime() : NaN;
  const rawExitInput = payload.exit_time !== undefined ? payload.exit_time : payload.out_time;
  const hasExitTimeInput = rawExitInput !== undefined && rawExitInput !== null && String(rawExitInput).trim() !== '';
  let nextExitDateObj = !isNaN(existingExitMs) ? new Date(existingExitMs) : null;
  if (hasExitTimeInput) {
    if (!existingExitRaw || isMovementActiveInside(existingPre)) {
      return { statusCode: 400, payload: { success: false, error: 'Cannot edit OUT time while vehicle is still Inside Yard. Use OUT first.' } };
    }
    const parsedExit = new Date(rawExitInput);
    if (isNaN(parsedExit.getTime())) {
      return { statusCode: 400, payload: { success: false, error: 'Invalid OUT time format.' } };
    }
    nextExitDateObj = parsedExit;
  }

  if (nextEntryDateObj && nextExitDateObj && nextExitDateObj.getTime() < nextEntryDateObj.getTime()) {
    return { statusCode: 400, payload: { success: false, error: 'OUT time cannot be earlier than IN time.' } };
  }

  const entryTimeChanged = Boolean(
    hasEntryTimeInput && nextEntryDateObj && (isNaN(existingEntryMs) || nextEntryDateObj.getTime() !== existingEntryMs)
  );
  const exitTimeChanged = Boolean(
    hasExitTimeInput && nextExitDateObj && (isNaN(existingExitMs) || nextExitDateObj.getTime() !== existingExitMs)
  );

  const locationChanged = nextLocation !== existingLocation;
  const plateChanged = nextCompactPlate !== existingCompactPlate;
  if (!locationChanged && !plateChanged && !entryTimeChanged && !exitTimeChanged) {
    return {
      statusCode: 400,
      payload: { success: false, error: 'No changes detected to Site, Vehicle Number, or IN/OUT Time.' }
    };
  }

  const expectedRawUpdatedAt = payload.expected_updated_at !== undefined ? payload.expected_updated_at : payload.updated_at;
  const expectedUpdatedMs = expectedRawUpdatedAt ? Date.parse(expectedRawUpdatedAt) : NaN;

  const preISTDate = existingPre.entry_ist_date || getISTDateStr(existingEntryRaw || new Date()) || '';
  const lockKey = `in:${nextCompactPlate}:${preISTDate}`;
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
      const curEntryRaw = existing.entry_time || existing.in_time || existing.created_at;
      const curEntryMs = curEntryRaw ? new Date(curEntryRaw).getTime() : NaN;
      const curExitRaw = existing.exit_time || existing.out_time || null;
      const curExitMs = curExitRaw ? new Date(curExitRaw).getTime() : NaN;
      const actualEntryChanged = Boolean(
        hasEntryTimeInput && nextEntryDateObj && (isNaN(curEntryMs) || nextEntryDateObj.getTime() !== curEntryMs)
      );
      const actualExitChanged = Boolean(
        hasExitTimeInput && nextExitDateObj && !isMovementActiveInside(existing) && (isNaN(curExitMs) || nextExitDateObj.getTime() !== curExitMs)
      );
      if (!actualLocationChanged && !actualPlateChanged && !actualEntryChanged && !actualExitChanged) {
        return { statusCode: 400, payload: { success: false, error: 'No changes detected to Site, Vehicle Number, or IN/OUT Time.' } };
      }

      const entryRaw = curEntryRaw;
      const entryDate = actualEntryChanged ? nextEntryDateObj : (entryRaw ? new Date(entryRaw) : new Date());
      const entryISTDate = getISTDateStr(entryDate) || existing.entry_ist_date;

      if (isMovementActiveInside(existing)) {
        const activeConflict = await findActiveInsideMovement(movementsCol, nextCompactPlate, null, entryISTDate);
        if (activeConflict && activeConflict.id !== cleanId) {
          return {
            statusCode: 409,
            payload: buildAlreadyInsideErrorPayload(nextDisplayPlate, activeConflict, entryISTDate, normalizeLocation, serializeDoc)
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

      if (actualEntryChanged) {
        updateData.entry_time = nextEntryDateObj;
        updateData.in_time = nextEntryDateObj;
        updateData.entry_ist_date = getISTDateStr(nextEntryDateObj);
        rollbackData.entry_time = existing.entry_time;
        if ('in_time' in existing) rollbackData.in_time = existing.in_time;
        rollbackData.entry_ist_date = existing.entry_ist_date;
        changes.push({
          field: 'entry_time',
          previous_value: curEntryRaw ? `${formatISTDateDisplay(curEntryRaw)}, ${formatISTTimeDisplay(curEntryRaw)} IST` : '-',
          new_value: `${formatISTDateDisplay(nextEntryDateObj)}, ${formatISTTimeDisplay(nextEntryDateObj)} IST`
        });
      }

      if (actualExitChanged) {
        updateData.exit_time = nextExitDateObj;
        updateData.out_time = nextExitDateObj;
        rollbackData.exit_time = existing.exit_time;
        if ('out_time' in existing) rollbackData.out_time = existing.out_time;
        changes.push({
          field: 'exit_time',
          previous_value: curExitRaw ? `${formatISTDateDisplay(curExitRaw)}, ${formatISTTimeDisplay(curExitRaw)} IST` : '-',
          new_value: `${formatISTDateDisplay(nextExitDateObj)}, ${formatISTTimeDisplay(nextExitDateObj)} IST`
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

      if (actualPlateChanged && nextCompactPlate !== currentCompact) {
        await recomputeDailyTripNumbersForPlates(movementsCol, [currentCompact, nextCompactPlate], entryISTDate);
        await syncMovementPlateInWeeklySummaries(db, cleanId, nextDisplayPlate, nextCompactPlate);
      }

      const refreshedStaffUpdated = (actualPlateChanged ? await movementsCol.findOne({ id: cleanId }) : null) || updated;
      return {
        statusCode: 200,
        payload: {
          success: true,
          movement: serializeDoc(refreshedStaffUpdated),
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

/**
 * Synchronize corrected plate number into any matching archived weekly_summaries records
 * without creating duplicates or altering timestamps/counts.
 */
export async function syncMovementPlateInWeeklySummaries(db, movementId, nextDisplayPlate, nextCompactPlate) {
  if (!db || !movementId || !nextCompactPlate) return;
  try {
    const weeklyCol = db.collection('weekly_summaries');
    const matchingWeeks = await weeklyCol
      .find({ 'vehicle_summaries.records.id': movementId })
      .toArray();
    if (!Array.isArray(matchingWeeks) || matchingWeeks.length === 0) return;

    for (const week of matchingWeeks) {
      if (!Array.isArray(week.vehicle_summaries)) continue;
      let changed = false;
      const flatRecords = [];
      for (const vs of week.vehicle_summaries) {
        for (const r of (vs.records || [])) {
          if (r && r.id === movementId) {
            changed = true;
            flatRecords.push({
              ...r,
              plate_number: nextDisplayPlate,
              vehicle_number: nextCompactPlate,
              compact_plate: nextCompactPlate
            });
          } else if (r) {
            flatRecords.push(r);
          }
        }
      }
      if (!changed) continue;

      // Rebuild vehicle_summaries grouping cleanly by compact plate without changing movement IDs or timestamps
      const byPlate = new Map();
      for (const rec of flatRecords) {
        const raw = rec.plate_number || rec.vehicle_number || rec.compact_plate || '';
        const compact = String(rec.compact_plate || raw).toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (!compact) continue;
        let bucket = byPlate.get(compact);
        if (!bucket) {
          bucket = {
            compact,
            plate_number: rec.plate_number || formatCanonicalVehiclePlate(compact) || raw,
            totalTrips: 0,
            day_counts: {},
            records: []
          };
          byPlate.set(compact, bucket);
        }
        bucket.totalTrips += 1;
        const dStr = getISTDateStr(rec.entry_time || rec.in_time || rec.created_at);
        if (dStr) {
          bucket.day_counts[dStr] = (bucket.day_counts[dStr] || 0) + 1;
        }
        bucket.records.push(rec);
      }

      const nextVehicleSummaries = Array.from(byPlate.values()).sort((a, b) => b.totalTrips - a.totalTrips);
      await weeklyCol.updateOne(
        { _id: week._id },
        {
          $set: {
            vehicle_summaries: nextVehicleSummaries,
            total_unique_vehicles: nextVehicleSummaries.length,
            updated_at: new Date()
          }
        }
      );
    }
  } catch (_) {}
}

/**
 * Recompute trip_number / visit_number on a specific operational IST day for affected compact plates
 * after a vehicle number correction, preserving original Movement IDs and timestamps.
 */
async function recomputeDailyTripNumbersForPlates(movementsCol, compactPlates = [], entryISTDate) {
  if (!movementsCol || !entryISTDate) return;
  const uniquePlates = Array.from(new Set(compactPlates.map(p => String(p || '').trim()).filter(Boolean)));
  if (uniquePlates.length === 0) return;

  const dayStartUtc = new Date(`${entryISTDate}T00:00:00.000+05:30`);
  const dayEndUtc = !isNaN(dayStartUtc.getTime()) ? new Date(dayStartUtc.getTime() + 86400000) : null;

  for (const plate of uniquePlates) {
    const filter = dayEndUtc
      ? {
          $and: [
            { $or: [{ compact_plate: plate }, { vehicle_number: plate }] },
            {
              $or: [
                { entry_ist_date: entryISTDate },
                { entry_time: { $gte: dayStartUtc, $lt: dayEndUtc } }
              ]
            }
          ]
        }
      : { entry_ist_date: entryISTDate, $or: [{ compact_plate: plate }, { vehicle_number: plate }] };

    const docs = await movementsCol
      .find(filter, { projection: { _id: 1, id: 1, entry_time: 1, in_time: 1, created_at: 1, trip_number: 1, visit_number: 1 } })
      .sort({ entry_time: 1, created_at: 1, _id: 1 })
      .toArray();

    for (let i = 0; i < docs.length; i++) {
      const seq = i + 1;
      if (docs[i].trip_number !== seq || docs[i].visit_number !== seq) {
        await movementsCol.updateOne(
          { _id: docs[i]._id },
          { $set: { trip_number: seq, visit_number: seq } }
        ).catch(() => {});
      }
    }
  }
}

/**
 * Permit / Team Verification + Atomic Vehicle Number Synchronization.
 * Updates the SAME Movement ID (covering both IN and associated OUT fields on the document),
 * preserves original IN/OUT timestamps and Site, logs complete audit trail, and prevents
 * concurrent clobbering or duplicate IN creation.
 */
export async function executePermitVerification({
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
  if (authUser.is_temporary_admin) {
    return {
      statusCode: 403,
      payload: {
        success: false,
        code: 'TEMP_ADMIN_DELETE_ONLY',
        error: 'Forbidden: Temporary Admin access is restricted to deleting vehicle movements only.'
      }
    };
  }
  const canVerifyPermit =
    authUser.role === 'permit' ||
    (authUser.role === 'admin' && !authUser.is_temporary_admin);
  if (!canVerifyPermit) {
    return {
      statusCode: 403,
      payload: {
        success: false,
        code: 'PERMIT_VERIFICATION_FORBIDDEN',
        error: 'Forbidden: Only authorized Permit Team accounts can perform Permit / Team Verification.'
      }
    };
  }

  if (authUser.role === 'permit') {
    const permitEnabled = await isPermitAccessEnabled(db);
    if (!permitEnabled) {
      return {
        statusCode: 403,
        payload: {
          success: false,
          code: 'PERMIT_ACCESS_DISABLED',
          error: 'Permit Team verification access is currently disabled by an Administrator.'
        }
      };
    }
  }

  const cleanId = String(id || '').trim();
  if (!cleanId) {
    return { statusCode: 400, payload: { success: false, error: 'Movement id is required.' } };
  }

  const existingPre = await movementsCol.findOne({ id: cleanId });
  if (!existingPre) {
    return { statusCode: 404, payload: { success: false, error: 'Movement record not found.' } };
  }

  const existingLocation = normalizeLocation(existingPre.location);
  if (!isLocationAllowedForUser(authUser, existingLocation, normalizeLocation)) {
    return {
      statusCode: 403,
      payload: { success: false, error: `Forbidden: not authorized to verify movements at ${existingLocation}.` }
    };
  }

  const payload = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  const rawDestLoc = payload.location ?? payload.site ?? payload.destination_site ?? payload.destinationSite;
  const hasDestLocInput = rawDestLoc !== undefined && rawDestLoc !== null && String(rawDestLoc).trim() !== '';
  const nextLocation = hasDestLocInput ? normalizeLocation(rawDestLoc) : existingLocation;
  if (hasDestLocInput && !isLocationAllowedForUser(authUser, nextLocation, normalizeLocation)) {
    return {
      statusCode: 403,
      payload: { success: false, error: `Forbidden: not authorized to assign destination Site ${nextLocation}.` }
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
  const existingCompact = existingPre.compact_plate || normalizeVehicle(existingRawPlate);
  const nextCompact = hasPlateInput ? normalizeVehicle(rawPlateInput) : existingCompact;
  if (!nextCompact || nextCompact.length <= 2) {
    return { statusCode: 400, payload: { success: false, error: 'Valid vehicle number is required.' } };
  }

  let nextDisplayPlate = existingRawPlate;
  if (hasPlateInput) {
    const formatted = formatCanonicalVehiclePlate(nextCompact);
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

  const rawTeamInput = payload.team_name ?? payload.teamName ?? payload.team;
  const hasTeamInput = rawTeamInput !== undefined && rawTeamInput !== null && String(rawTeamInput).trim() !== '';
  const nextTeamName = hasTeamInput
    ? (/^\d+$/.test(String(rawTeamInput).trim()) ? `Team ${String(rawTeamInput).trim()}` : String(rawTeamInput).trim())
    : (existingPre.team_name || existingPre.team || 'Team 1');

  const expectedRawUpdatedAt = payload.expected_updated_at !== undefined ? payload.expected_updated_at : payload.updated_at;
  const expectedUpdatedMs = expectedRawUpdatedAt ? Date.parse(expectedRawUpdatedAt) : NaN;

  const entryRawPre = existingPre.entry_time || existingPre.in_time || existingPre.created_at;
  const preISTDate = existingPre.entry_ist_date || getISTDateStr(entryRawPre || new Date()) || '';
  const lockKey = `permit:${cleanId}:${nextCompact}:${preISTDate}`;

  return withInProcessPlateLock(lockKey, async () => {
    const lockOwnerId = randomUUID();
    const lockRes = await acquireDistributedDailyLock(db, lockKey, lockOwnerId, existingLocation);
    if (!lockRes.acquired) {
      return {
        statusCode: 409,
        payload: {
          success: false,
          code: 'CONCURRENT_EDIT_CONFLICT',
          error: `Concurrent verification in progress for ${nextDisplayPlate}. Please retry in a moment.`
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
              error: 'This movement was updated concurrently by another user. Please refresh and try again.'
            }
          };
        }
      }

      const currentRawPlate = existing.plate_number || existing.vehicle_number || '';
      const currentCompact = existing.compact_plate || normalizeVehicle(currentRawPlate);
      const actualPlateChanged = nextCompact !== currentCompact || nextDisplayPlate !== currentRawPlate;
      const currentTeamName = existing.team_name || existing.team || 'Team 1';
      const actualTeamChanged = hasTeamInput && nextTeamName !== currentTeamName;
      const currentLocationNorm = normalizeLocation(existing.location);
      const actualLocationChanged = nextLocation !== currentLocationNorm;
      const targetIsUnique = isPermitFreeSite(nextLocation);

      if (existing.is_deleted) {
        return {
          statusCode: 404,
          payload: {
            success: false,
            code: 'MOVEMENT_DELETED',
            error: 'Cannot verify a deleted movement record.'
          }
        };
      }

      const existingPermitStatus = String(existing.permit_status || '').toUpperCase();
      if (
        !targetIsUnique &&
        !actualLocationChanged &&
        (existing.requires_permit_verification === false || existingPermitStatus === 'NOT_REQUIRED' || existingPermitStatus === 'SKIPPED')
      ) {
        return {
          statusCode: 409,
          payload: {
            success: false,
            code: 'PERMIT_NOT_REQUIRED',
            error: 'Permit Verification is only required on a vehicle’s first trip at Sites A–E and is skipped from Trip 2 onwards.'
          }
        };
      }

      const permitNotes = payload.permit_notes !== undefined
        ? String(payload.permit_notes || '').trim()
        : (existing.permit_notes || '');
      const alreadyVerified =
        String(existing.permit_status || '').toUpperCase() === 'VERIFIED' ||
        existing.permit_verified === true;

      if (alreadyVerified && !actualPlateChanged && !actualTeamChanged && !actualLocationChanged && permitNotes === String(existing.permit_notes || '').trim()) {
        return {
          statusCode: 409,
          payload: {
            success: false,
            code: 'ALREADY_PERMIT_VERIFIED',
            error: 'This movement is already Permit Verified. Duplicate verification is not allowed.'
          }
        };
      }

      const curEntryRaw = existing.entry_time || existing.in_time || existing.created_at;
      const entryISTDate = existing.entry_ist_date || getISTDateStr(curEntryRaw || new Date());

      if (actualPlateChanged && nextCompact !== currentCompact && isMovementActiveInside(existing)) {
        const activeConflict = await findActiveInsideMovement(movementsCol, nextCompact, null, entryISTDate);
        if (activeConflict && activeConflict.id !== cleanId) {
          return {
            statusCode: 409,
            payload: buildAlreadyInsideErrorPayload(nextDisplayPlate, activeConflict, entryISTDate, normalizeLocation, serializeDoc)
          };
        }
      }

      const nowVerify = new Date();
      const actorEmail = (authUser.email || '').toLowerCase();
      const actorName = authUser.name || authUser.full_name || 'Permit Team';
      const actorLabel = actorEmail ? `${actorName} (${actorEmail})` : actorName;

      const updateData = targetIsUnique
        ? {
            location: 'UNIQUE',
            requires_permit_verification: false,
            permit_status: 'NOT_REQUIRED',
            permit_verified: false,
            permit_revoked: false,
            permit_skip_reason: 'SITE_UNIQUE_PERMIT_FREE',
            permit_notes: permitNotes,
            updated_at: nowVerify
          }
        : {
            location: nextLocation,
            requires_permit_verification: true,
            permit_status: 'VERIFIED',
            permit_verified: true,
            permit_revoked: false,
            permit_verified_at: nowVerify,
            permit_verified_by: actorName,
            permit_verified_by_id: authUser.id,
            permit_verified_by_email: actorEmail,
            permit_verified_by_role: authUser.role,
            ...(existing.permit_original_verified_at ? {} : { permit_original_verified_at: nowVerify, permit_original_verified_by: actorName }),
            permit_skip_reason: null,
            permit_notes: permitNotes,
            updated_at: nowVerify
          };

      const rollbackData = {
        location: existing.location ?? currentLocationNorm,
        requires_permit_verification: existing.requires_permit_verification !== undefined ? existing.requires_permit_verification : true,
        permit_status: existing.permit_status ?? 'PENDING',
        permit_verified: Boolean(existing.permit_verified),
        permit_revoked: Boolean(existing.permit_revoked),
        permit_verified_at: existing.permit_verified_at ?? null,
        permit_verified_by: existing.permit_verified_by ?? null,
        permit_verified_by_id: existing.permit_verified_by_id ?? null,
        permit_verified_by_email: existing.permit_verified_by_email ?? null,
        permit_verified_by_role: existing.permit_verified_by_role ?? null,
        permit_skip_reason: existing.permit_skip_reason ?? null,
        permit_notes: existing.permit_notes ?? '',
        updated_at: existing.updated_at || nowVerify
      };

      if (actualPlateChanged) {
        updateData.plate_number = nextDisplayPlate;
        updateData.compact_plate = nextCompact;
        updateData.vehicle_number = nextCompact;
        updateData.last_plate_corrected_at = nowVerify;
        updateData.last_plate_corrected_by = actorLabel;
        rollbackData.plate_number = existing.plate_number;
        rollbackData.compact_plate = existing.compact_plate;
        rollbackData.vehicle_number = existing.vehicle_number;
      }

      if (hasTeamInput) {
        updateData.team_name = nextTeamName;
        updateData.team = nextTeamName;
        if (payload.team_id !== undefined) updateData.team_id = payload.team_id || '';
        rollbackData.team_name = existing.team_name;
        rollbackData.team = existing.team;
        if (payload.team_id !== undefined) rollbackData.team_id = existing.team_id ?? '';
      }

      const historyEntry = {
        id: randomUUID(),
        action: targetIsUnique
          ? 'PERMIT_SITE_ROUTED_TO_UNIQUE'
          : (actualPlateChanged ? 'PERMIT_PLATE_CORRECTED_AND_VERIFIED' : 'PERMIT_VERIFIED'),
        old_plate: currentRawPlate,
        new_plate: nextDisplayPlate,
        old_compact: currentCompact,
        new_compact: nextCompact,
        old_team: currentTeamName,
        new_team: nextTeamName,
        old_location: currentLocationNorm,
        new_location: nextLocation,
        editor_id: authUser.id,
        editor_name: actorName,
        editor_email: actorEmail,
        editor_role: authUser.role,
        edited_at: nowVerify.toISOString(),
        notes: permitNotes
      };

      const atomicFilter = { id: cleanId };
      if (existing.updated_at) {
        atomicFilter.updated_at = existing.updated_at;
      }

      let updated = null;
      try {
        const updateOp = {
          $set: updateData,
          $push: {
            permit_history: historyEntry,
            ...(actualPlateChanged ? { plate_edit_history: historyEntry } : {}),
            ...(actualLocationChanged ? { site_edit_history: historyEntry } : {})
          }
        };
        const updatedRes = await movementsCol.findOneAndUpdate(
          atomicFilter,
          updateOp,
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
              error: `Cannot update to ${nextDisplayPlate}: another active entry conflicts on ${entryISTDate}.`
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
            error: 'This movement record was modified concurrently. Please refresh and retry.'
          }
        };
      }

      const istTimestampDisplay = `${formatISTDateDisplay(nowVerify)}, ${formatISTTimeDisplay(nowVerify)} IST`;
      const changes = [];
      if (actualPlateChanged) {
        changes.push({ field: 'vehicle_number', previous_value: currentRawPlate, new_value: nextDisplayPlate });
      }
      if (actualTeamChanged) {
        changes.push({ field: 'team', previous_value: currentTeamName, new_value: nextTeamName });
      }
      if (actualLocationChanged) {
        changes.push({ field: 'location', previous_value: currentLocationNorm, new_value: nextLocation });
      }
      changes.push({
        field: 'permit_status',
        previous_value: existing.permit_status || 'PENDING',
        new_value: targetIsUnique ? 'NOT_REQUIRED' : 'VERIFIED'
      });

      const auditDoc = {
        id: randomUUID(),
        timestamp: nowVerify,
        timestamp_ist: istTimestampDisplay,
        actor: actorLabel,
        actor_email: actorEmail,
        staff_id: authUser.id,
        action: targetIsUnique
          ? 'PERMIT_SITE_ROUTED_TO_UNIQUE'
          : (actualPlateChanged ? 'PERMIT_VEHICLE_CORRECTED' : 'PERMIT_VERIFIED'),
        target: nextDisplayPlate,
        movement_id: cleanId,
        location: nextLocation,
        old_location: currentLocationNorm,
        new_location: nextLocation,
        old_plate: currentRawPlate,
        new_plate: nextDisplayPlate,
        original_entry_time: existing.entry_time ? new Date(existing.entry_time).toISOString() : null,
        original_exit_time: existing.exit_time ? new Date(existing.exit_time).toISOString() : null,
        changes,
        details: `Permit Verification by ${actorLabel} on Movement ${cleanId} (${nextLocation}): ${changes.map(c => `${c.field} "${c.previous_value}" -> "${c.new_value}"`).join('; ')}`,
        severity: 'info'
      };

      try {
        const auditCol = db?.collection?.('audit_logs');
        if (!auditCol || typeof auditCol.insertOne !== 'function') {
          throw new Error('Audit log storage unavailable');
        }
        await auditCol.insertOne(auditDoc);
      } catch (auditErr) {
        await movementsCol.updateOne({ id: cleanId }, { $set: rollbackData }).catch(() => {});
        return {
          statusCode: 500,
          payload: {
            success: false,
            code: 'AUDIT_LOG_FAILED',
            error: `Audit logging failed (${auditErr.message || 'DB error'}); verification was safely rolled back.`
          }
        };
      }

      if (actualPlateChanged && nextCompact !== currentCompact) {
        await recomputeDailyTripNumbersForPlates(movementsCol, [currentCompact, nextCompact], entryISTDate);
        await syncMovementPlateInWeeklySummaries(db, cleanId, nextDisplayPlate, nextCompact);
      }

      const refreshed = await movementsCol.findOne({ id: cleanId }) || updated;
      return {
        statusCode: 200,
        payload: {
          success: true,
          movement: serializeDoc(refreshed),
          auditLog: {
            ...auditDoc,
            timestamp: nowVerify.toISOString()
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

/**
 * Admin-only Revoke Permit Verification (returns verified Site A-E vehicle to PENDING so Permit Team
 * must verify again before OUT is permitted; preserves full audit and verification history).
 */
export async function executeRevokePermitVerification({
  db,
  movementsCol,
  id,
  authUser,
  body,
  normalizeLocation,
  serializeDoc,
  randomUUID = () => globalThis.crypto?.randomUUID?.() || `rev_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
}) {
  if (!authUser || authUser.role !== 'admin' || authUser.is_temporary_admin) {
    return {
      statusCode: 403,
      payload: {
        success: false,
        code: 'ADMIN_REQUIRED',
        error: 'Forbidden: Only a permanent Administrator can revoke Permit Verification.'
      }
    };
  }

  const cleanId = String(id || '').trim();
  if (!cleanId) {
    return { statusCode: 400, payload: { success: false, error: 'Movement id is required.' } };
  }

  const existing = await movementsCol.findOne({ id: cleanId });
  if (!existing || existing.is_deleted) {
    return { statusCode: 404, payload: { success: false, error: 'Movement record not found.' } };
  }

  const locNorm = normalizeLocation(existing.location);
  if (isPermitFreeSite(locNorm)) {
    return {
      statusCode: 409,
      payload: {
        success: false,
        code: 'SITE_UNIQUE_PERMIT_FREE',
        error: 'UNIQUE uses Priority Authorization and cannot be reverted to Permit Pending.'
      }
    };
  }

  const isCurrentlyVerified =
    String(existing.permit_status || '').toUpperCase() === 'VERIFIED' ||
    existing.permit_verified === true;
  if (!isCurrentlyVerified) {
    return {
      statusCode: 409,
      payload: {
        success: false,
        code: 'NOT_PERMIT_VERIFIED',
        error: 'Only completed Permit Verifications can be revoked.'
      }
    };
  }

  const reason = String(body?.reason ?? body?.revocation_reason ?? '').trim();
  if (!reason) {
    return {
      statusCode: 400,
      payload: {
        success: false,
        code: 'REVOCATION_REASON_REQUIRED',
        error: 'A revocation reason is required before revoking Permit Verification.'
      }
    };
  }

  const nowRevoke = new Date();
  const actorName = authUser.name || authUser.full_name || 'Admin';
  const actorEmail = (authUser.email || '').toLowerCase();
  const actorLabel = actorEmail ? `${actorName} (${actorEmail})` : actorName;
  const origVerifiedBy = existing.permit_original_verified_by || existing.permit_verified_by || 'Permit Team';
  const origVerifiedAt = existing.permit_original_verified_at || existing.permit_verified_at || null;

  const historyEntry = {
    id: randomUUID(),
    action: 'PERMIT_VERIFICATION_REVOKED',
    previous_verified_by: existing.permit_verified_by || origVerifiedBy,
    previous_verified_at: existing.permit_verified_at ? new Date(existing.permit_verified_at).toISOString() : null,
    original_verified_by: origVerifiedBy,
    original_verified_at: origVerifiedAt ? new Date(origVerifiedAt).toISOString() : null,
    revoked_by: actorName,
    revoked_by_email: actorEmail,
    revoked_at: nowRevoke.toISOString(),
    reason,
    location: locNorm
  };

  const updateData = {
    permit_status: 'PENDING',
    permit_verified: false,
    requires_permit_verification: true,
    permit_revoked: true,
    permit_revoked_at: nowRevoke,
    permit_revoked_by: actorName,
    permit_revoked_by_email: actorEmail,
    permit_revoke_reason: reason,
    permit_original_verified_by: origVerifiedBy,
    ...(origVerifiedAt ? { permit_original_verified_at: origVerifiedAt } : {}),
    updated_at: nowRevoke
  };

  const rollbackData = {
    permit_status: existing.permit_status ?? 'VERIFIED',
    permit_verified: Boolean(existing.permit_verified),
    requires_permit_verification: existing.requires_permit_verification !== undefined ? existing.requires_permit_verification : true,
    permit_revoked: Boolean(existing.permit_revoked),
    permit_revoked_at: existing.permit_revoked_at ?? null,
    permit_revoked_by: existing.permit_revoked_by ?? null,
    permit_revoked_by_email: existing.permit_revoked_by_email ?? null,
    permit_revoke_reason: existing.permit_revoke_reason ?? null,
    updated_at: existing.updated_at || nowRevoke
  };

  const updatedRes = await movementsCol.findOneAndUpdate(
    { id: cleanId },
    { $set: updateData, $push: { permit_history: historyEntry } },
    { returnDocument: 'after' }
  );
  const updated = updatedRes?.value ?? updatedRes;
  if (!updated) {
    return { statusCode: 404, payload: { success: false, error: 'Movement record not found.' } };
  }

  const plateDisplay = existing.plate_number || existing.compact_plate || cleanId;
  const auditDoc = {
    id: randomUUID(),
    timestamp: nowRevoke,
    timestamp_ist: `${formatISTDateDisplay(nowRevoke)}, ${formatISTTimeDisplay(nowRevoke)} IST`,
    actor: actorLabel,
    actor_email: actorEmail,
    staff_id: authUser.id,
    action: 'PERMIT_VERIFICATION_REVOKED',
    target: plateDisplay,
    movement_id: cleanId,
    location: locNorm,
    original_verified_by: origVerifiedBy,
    original_verified_at: origVerifiedAt ? new Date(origVerifiedAt).toISOString() : null,
    revocation_reason: reason,
    details: `Admin ${actorLabel} revoked Permit Verification on Movement ${cleanId} (${plateDisplay}, ${locNorm}). Reason: ${reason}. Previously verified by ${origVerifiedBy}.`,
    severity: 'warning'
  };

  try {
    const auditCol = db?.collection?.('audit_logs');
    if (!auditCol || typeof auditCol.insertOne !== 'function') {
      throw new Error('Audit log storage unavailable');
    }
    await auditCol.insertOne(auditDoc);
  } catch (auditErr) {
    await movementsCol.updateOne({ id: cleanId }, { $set: rollbackData }).catch(() => {});
    return {
      statusCode: 500,
      payload: {
        success: false,
        code: 'AUDIT_LOG_FAILED',
        error: `Audit logging failed (${auditErr.message || 'DB error'}); revocation was safely rolled back.`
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
        timestamp: nowRevoke.toISOString()
      }
    }
  };
}

/**
 * Admin / Temp Admin: Move a Permit-Pending vehicle from Sites A–E to Site UNIQUE.
 * - Preserves Movement ID, vehicle number, duty team, remarks, and original IN/OUT timestamps.
 * - Switches location to 'UNIQUE' and transitions permit state to Priority Authorization (no Permit Verification).
 * - Blocks Staff, OUT Staff, Permit Team, and Read-Only User roles cleanly at backend layer.
 */
export async function executeMovePermitPendingToUnique({
  db,
  movementsCol,
  id,
  authUser,
  body,
  normalizeLocation,
  serializeDoc,
  randomUUID
}) {
  if (!authUser || authUser.role !== 'admin') {
    return {
      statusCode: 403,
      payload: {
        success: false,
        code: 'ADMIN_OR_TEMP_ADMIN_REQUIRED',
        error: 'Forbidden: Only Admin or Temp Admin can move a Permit-Pending vehicle to UNIQUE.'
      }
    };
  }

  const cleanId = String(id || '').trim();
  if (!cleanId) {
    return { statusCode: 400, payload: { success: false, error: 'Movement id is required.' } };
  }

  const existing = await movementsCol.findOne({ id: cleanId });
  if (!existing || existing.is_deleted) {
    return { statusCode: 404, payload: { success: false, error: 'Movement record not found.' } };
  }

  const locNorm = normalizeLocation(existing.location);
  if (isPermitFreeSite(locNorm)) {
    return {
      statusCode: 409,
      payload: {
        success: false,
        code: 'ALREADY_UNIQUE',
        error: 'This vehicle movement is already assigned to Site UNIQUE.'
      }
    };
  }

  const pStatus = String(existing.permit_status || '').trim().toUpperCase();
  const isVerified = pStatus === 'VERIFIED' || (existing.permit_verified === true && existing.requires_permit_verification !== false);
  const isNotRequired = existing.requires_permit_verification === false || pStatus === 'NOT_REQUIRED' || pStatus === 'SKIPPED';
  const isPermitPending = !isVerified && !isNotRequired && (Boolean(existing.requires_permit_verification) || pStatus === 'PENDING');

  if (!isPermitPending) {
    return {
      statusCode: 409,
      payload: {
        success: false,
        code: isVerified ? 'ALREADY_PERMIT_VERIFIED' : 'NOT_PERMIT_PENDING',
        error: isVerified
          ? 'Already verified vehicles cannot use Move to UNIQUE.'
          : 'Only Permit Pending vehicles in Sites A–E can be moved to UNIQUE.'
      }
    };
  }

  const reason = String(body?.reason ?? body?.move_reason ?? '').trim();
  if (!reason) {
    return {
      statusCode: 400,
      payload: {
        success: false,
        code: 'MOVE_REASON_REQUIRED',
        error: 'A mandatory reason is required to move a Permit-Pending vehicle to UNIQUE.'
      }
    };
  }

  const nowMove = new Date();
  const isTempAdmin = Boolean(authUser.is_temporary_admin);
  const actorRole = isTempAdmin ? 'temp_admin' : 'admin';
  const actorRoleDisplay = isTempAdmin ? 'Temp Admin' : 'Admin';
  const actorName = authUser.name || authUser.full_name || actorRoleDisplay;
  const actorEmail = (authUser.email || '').toLowerCase();
  const actorLabel = actorEmail ? `${actorName} (${actorEmail})` : actorName;
  const origPermitStatus = existing.permit_status || 'PENDING';
  const origLocation = existing.permit_original_location || locNorm;

  const historyEntry = {
    id: randomUUID(),
    action: 'MOVED_PERMIT_PENDING_TO_UNIQUE',
    original_location: locNorm,
    new_location: 'UNIQUE',
    original_permit_status: origPermitStatus,
    original_requires_permit_verification: Boolean(existing.requires_permit_verification),
    moved_by: actorName,
    moved_by_id: authUser.id || null,
    moved_by_email: actorEmail,
    moved_by_role: actorRole,
    moved_at: nowMove.toISOString(),
    reason
  };

  const updateData = {
    location: 'UNIQUE',
    requires_permit_verification: false,
    permit_status: 'NOT_REQUIRED',
    permit_verified: false,
    permit_revoked: false,
    permit_skip_reason: 'SITE_UNIQUE_PERMIT_FREE',
    moved_from_site: locNorm,
    moved_to_unique_at: nowMove,
    moved_to_unique_by: actorName,
    moved_to_unique_by_id: authUser.id || null,
    moved_to_unique_by_email: actorEmail,
    moved_to_unique_by_role: actorRole,
    moved_to_unique_reason: reason,
    permit_original_location: origLocation,
    permit_original_status: existing.permit_original_status || origPermitStatus,
    updated_at: nowMove
  };

  const rollbackData = {
    location: existing.location ?? locNorm,
    requires_permit_verification: existing.requires_permit_verification !== undefined ? existing.requires_permit_verification : true,
    permit_status: existing.permit_status ?? 'PENDING',
    permit_verified: Boolean(existing.permit_verified),
    permit_revoked: Boolean(existing.permit_revoked),
    permit_skip_reason: existing.permit_skip_reason ?? null,
    moved_from_site: existing.moved_from_site ?? null,
    moved_to_unique_at: existing.moved_to_unique_at ?? null,
    moved_to_unique_by: existing.moved_to_unique_by ?? null,
    moved_to_unique_by_id: existing.moved_to_unique_by_id ?? null,
    moved_to_unique_by_email: existing.moved_to_unique_by_email ?? null,
    moved_to_unique_by_role: existing.moved_to_unique_by_role ?? null,
    moved_to_unique_reason: existing.moved_to_unique_reason ?? null,
    permit_original_location: existing.permit_original_location ?? null,
    permit_original_status: existing.permit_original_status ?? null,
    updated_at: existing.updated_at || nowMove
  };

  const updatedRes = await movementsCol.findOneAndUpdate(
    { id: cleanId },
    { $set: updateData, $push: { permit_history: historyEntry } },
    { returnDocument: 'after' }
  );
  const updated = updatedRes?.value ?? updatedRes;
  if (!updated) {
    return { statusCode: 404, payload: { success: false, error: 'Movement record not found.' } };
  }

  const plateDisplay = existing.plate_number || existing.compact_plate || cleanId;
  const auditDoc = {
    id: randomUUID(),
    timestamp: nowMove,
    timestamp_ist: `${formatISTDateDisplay(nowMove)}, ${formatISTTimeDisplay(nowMove)} IST`,
    actor: actorLabel,
    actor_email: actorEmail,
    actor_role: actorRole,
    staff_id: authUser.id,
    action: 'MOVED_PERMIT_PENDING_TO_UNIQUE',
    target: plateDisplay,
    movement_id: cleanId,
    original_site: locNorm,
    new_site: 'UNIQUE',
    location: 'UNIQUE',
    original_permit_status: origPermitStatus,
    reason,
    details: `${actorRoleDisplay} ${actorLabel} moved Permit-Pending vehicle ${plateDisplay} (Movement ${cleanId}) from ${locNorm} (status: ${origPermitStatus}) to UNIQUE. Reason: ${reason}.`,
    severity: 'warning'
  };

  try {
    const auditCol = db?.collection?.('audit_logs');
    if (!auditCol || typeof auditCol.insertOne !== 'function') {
      throw new Error('Audit log storage unavailable');
    }
    await auditCol.insertOne(auditDoc);
  } catch (auditErr) {
    await movementsCol.updateOne(
      { id: cleanId },
      { $set: rollbackData, $pull: { permit_history: { id: historyEntry.id } } }
    ).catch(() => {});
    return {
      statusCode: 500,
      payload: {
        success: false,
        code: 'AUDIT_LOG_FAILED',
        error: `Audit logging failed (${auditErr.message || 'DB error'}); move to UNIQUE was safely rolled back.`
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
        timestamp: nowMove.toISOString()
      }
    }
  };
}
