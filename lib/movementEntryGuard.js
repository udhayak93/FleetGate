// lib/movementEntryGuard.js
// Shared same-day global active-IN/OUT validation, Asia/Kolkata daily fresh start,
// unique-index mode detection, and atomic concurrency lock guard across all sites.

const inProcessPlateLocks = new Map();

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
      const crossSiteTripFilter = dayEndUtc
        ? {
            $and: [
              { $or: [{ compact_plate: compactPlate }, { vehicle_number: compactPlate }] },
              {
                $or: [
                  { entry_ist_date: targetISTDate },
                  { entry_time: { $gte: dayStartUtc, $lt: dayEndUtc } }
                ]
              }
            ]
          }
        : { entry_ist_date: targetISTDate, $or: [{ compact_plate: compactPlate }, { vehicle_number: compactPlate }] };
      const existingTodayCount = await movementsCol.countDocuments(crossSiteTripFilter).catch(() => 0);
      const crossSiteTripNumber = (Number(existingTodayCount) || 0) + 1;

      const nowServer = new Date();
      const movementId = randomUUID();
      const ticketNumber = generateTicketNumber({
        location,
        entryIstDate: targetISTDate,
        id: movementId,
        explicitTicket: body?.ticket_number || body?.ticketNumber || body?.ticket_no
      });
      const movement = {
        id: movementId,
        ticket_number: ticketNumber,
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
        staff_name: authUser?.name || body?.staff_name || body?.staffName || body?.created_by || 'Gate Staff',
        created_by: authUser?.name || body?.staff_name || body?.staffName || body?.created_by || 'Gate Staff',
        remarks: (body?.remarks || body?.entryNotes || body?.entry_notes || '').trim(),
        team_id: body?.team_id || body?.teamId || '',
        team_name: (body?.team_name || body?.teamName || body?.team || (location === 'Site B' ? 'Team 2' : (location === 'Site C' ? 'Team 3' : 'Team 1'))).trim(),
        team: (body?.team || body?.team_name || body?.teamName || (location === 'Site B' ? 'Team 2' : (location === 'Site C' ? 'Team 3' : 'Team 1'))).trim(),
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

// ============================================================================
// TICKET GENERATION & FAST QR TICKET LOOKUP (Single Targeted Query, Zero Scan)
// ============================================================================
export function generateTicketNumber({ location, entryIstDate, id, explicitTicket }) {
  const custom = String(explicitTicket || '').trim();
  if (custom) return custom;
  const datePart = String(entryIstDate || getISTDateStr(new Date())).replace(/[^0-9]/g, '').slice(0, 8) || '00000000';
  const locStr = String(location || '').trim().toLowerCase();
  const siteCode = locStr.includes('site b') || locStr === 'b'
    ? 'B'
    : (locStr.includes('site c') || locStr === 'c' ? 'C' : 'A');
  const suffix = String(id || '').replace(/[^a-zA-Z0-9]/g, '').slice(0, 6).toUpperCase() || '000000';
  return `FG-${datePart}-${siteCode}-${suffix}`;
}

export function extractTicketIdentifierFromQr(rawInput) {
  const raw = String(rawInput ?? '').trim();
  if (!raw || raw.length > 512) return { ok: false, error: 'Invalid QR code payload.' };

  let candidate = '';
  let legacyPassPlate = null;
  let legacyPassSuffix = null;

  // 1. JSON payload support: {"ticket_number": "...", "ticket": "...", "id": "..."}
  if (raw.startsWith('{') && raw.endsWith('}')) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        candidate = String(
          parsed.ticket_number ||
          parsed.ticketNumber ||
          parsed.ticket_no ||
          parsed.ticketNo ||
          parsed.ticket ||
          parsed.receipt_no ||
          parsed.receiptNo ||
          parsed.pass_id ||
          parsed.passId ||
          parsed.id ||
          ''
        ).trim();
      }
    } catch {
      return { ok: false, error: 'Unreadable JSON inside QR receipt.' };
    }
  }

  // 2. URL query param or path suffix support (?ticket=... or /ticket/...)
  if (!candidate && /^https?:\/\//i.test(raw)) {
    try {
      const u = new URL(raw);
      candidate = String(
        u.searchParams.get('ticket_number') ||
        u.searchParams.get('ticketNumber') ||
        u.searchParams.get('ticket') ||
        u.searchParams.get('ticketNo') ||
        u.searchParams.get('receipt') ||
        u.searchParams.get('passId') ||
        u.searchParams.get('id') ||
        ''
      ).trim();
      if (!candidate) {
        const segMatch = u.pathname.match(/\/(?:ticket|tickets|pass|movement|receipt)\/([A-Za-z0-9_-]{3,80})/i);
        if (segMatch) candidate = segMatch[1].trim();
      }
      if (!candidate) {
        return { ok: false, error: 'Scanned QR URL does not contain a Ticket Number.' };
      }
    } catch {
      return { ok: false, error: 'Invalid URL in QR code.' };
    }
  }

  // 3. Key-Value multiline thermal receipt text (e.g. "Ticket No: FG-...\nVehicle: ...")
  if (!candidate && (/[\r\n]/.test(raw) || /(?:ticket|receipt|pass)\s*(?:no|number|id)?\s*[:=#-]/i.test(raw))) {
    const lineMatch = raw.match(/(?:ticket(?:\s*(?:no|number|id))?|receipt(?:\s*(?:no|number|id))?|pass\s*id)\s*[:=#]\s*([A-Za-z0-9_./-]{3,80})/i);
    if (lineMatch) {
      candidate = lineMatch[1].trim();
    }
  }

  // 4. Plain single-line token fallback
  if (!candidate && !/[\r\n\s]{2,}/.test(raw)) {
    candidate = raw.trim();
  }

  // Clean trailing punctuation if embedded
  candidate = candidate.replace(/^['"]+|['"]+$/g, '').trim();
  if (!candidate || candidate.length < 3 || !/[A-Za-z0-9]/.test(candidate)) {
    return { ok: false, error: 'No valid Ticket Number found in scanned QR code.' };
  }

  // Legacy FleetGate Gate Pass format: GP-<COMPACT_PLATE>-<6_DIGIT_MS_SUFFIX>
  const gpMatch = candidate.match(/^GP-([A-Z0-9]{4,16})-(\d{6})$/i);
  if (gpMatch) {
    legacyPassPlate = gpMatch[1].toUpperCase();
    legacyPassSuffix = gpMatch[2];
  }

  return { ok: true, ticket: candidate, legacyPassPlate, legacyPassSuffix };
}

export async function executeTicketLookup({
  db,
  movementsCol,
  authUser,
  rawTicket,
  normalizeLocation,
  isLocationAllowedForUser,
  isMovementActiveInside,
  serializeDoc
}) {
  if (!authUser || !authUser.id) {
    return { statusCode: 401, payload: { success: false, error: 'Authentication required to verify tickets.' } };
  }

  const parsed = extractTicketIdentifierFromQr(rawTicket);
  if (!parsed.ok) {
    return {
      statusCode: 400,
      payload: { success: false, code: 'INVALID_QR_FORMAT', error: parsed.error }
    };
  }

  const exact = parsed.ticket;
  const candidates = Array.from(new Set([exact, exact.toUpperCase(), exact.toLowerCase()].filter(Boolean)));
  const ticketMatchOr = [
    { ticket_number: { $in: candidates } },
    { ticket_no: { $in: candidates } },
    { receipt_no: { $in: candidates } },
    { pass_id: { $in: candidates } },
    { id: { $in: candidates } }
  ];

  // 1. Targeted lookup in active/recent movements collection (no full scan)
  let foundDoc = await movementsCol.findOne({
    is_deleted: { $ne: true },
    $or: ticketMatchOr
  });

  // 2. Narrow indexed lookup for legacy Gate Pass slips (GP-<PLATE>-<MS_SUFFIX6>)
  if (!foundDoc && parsed.legacyPassPlate && parsed.legacyPassSuffix) {
    const plateMatches = await movementsCol
      .find({
        is_deleted: { $ne: true },
        $or: [{ compact_plate: parsed.legacyPassPlate }, { vehicle_number: parsed.legacyPassPlate }]
      })
      .sort({ entry_time: -1, created_at: -1 })
      .limit(15)
      .toArray();

    foundDoc = plateMatches.find((m) => {
      const ts = new Date(m.entry_time || m.in_time || m.created_at || 0).getTime();
      return Number.isFinite(ts) && String(ts).slice(-6) === parsed.legacyPassSuffix;
    }) || null;
  }

  // 3. Targeted lookup in archived weekly summaries (returns at most 1 matching nested doc)
  let fromArchive = false;
  if (!foundDoc && db && typeof db.collection === 'function') {
    const weeklyCol = db.collection('weekly_summaries');
    if (weeklyCol && typeof weeklyCol.findOne === 'function') {
      const archivedContainer = await weeklyCol.findOne(
        {
          movements: {
            $elemMatch: {
              is_deleted: { $ne: true },
              $or: ticketMatchOr
            }
          }
        },
        { projection: { movements: 1 } }
      ).catch(() => null);

      if (archivedContainer && Array.isArray(archivedContainer.movements)) {
        foundDoc = archivedContainer.movements.find((m) =>
          m &&
          m.is_deleted !== true &&
          candidates.some((c) =>
            m.ticket_number === c ||
            m.ticket_no === c ||
            m.receipt_no === c ||
            m.pass_id === c ||
            m.id === c
          )
        ) || null;
        if (foundDoc) fromArchive = true;
      }
    }
  }

  if (!foundDoc) {
    return {
      statusCode: 404,
      payload: {
        success: false,
        code: 'TICKET_NOT_FOUND',
        ticket: exact,
        error: `No vehicle record found for Ticket "${exact}".`
      }
    };
  }

  const docSite = normalizeLocation(foundDoc.location);
  if (!isLocationAllowedForUser(authUser, docSite, normalizeLocation)) {
    return {
      statusCode: 403,
      payload: {
        success: false,
        code: 'SITE_FORBIDDEN',
        error: `Forbidden: Ticket belongs to ${docSite}, which is outside your permitted site access.`
      }
    };
  }

  const serialized = serializeDoc(foundDoc);
  const resolvedTicketNumber =
    serialized.ticket_number ||
    serialized.ticket_no ||
    serialized.receipt_no ||
    serialized.pass_id ||
    exact;
  const activeInside = typeof isMovementActiveInside === 'function'
    ? isMovementActiveInside(foundDoc)
    : (serialized.status === 'IN' && serialized.is_active_inside !== false && !serialized.exit_time);

  return {
    statusCode: 200,
    payload: {
      success: true,
      ticketNumber: resolvedTicketNumber,
      isCompleted: !activeInside,
      fromArchive,
      canRecordOut: activeInside && authUser.role !== 'user',
      movement: {
        ...serialized,
        ticket_number: resolvedTicketNumber
      }
    }
  };
}
