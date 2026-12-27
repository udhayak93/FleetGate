// lib/movementSecurityOps.js
// Shared atomic backend handlers for:
// - Optional Staff site isolation (allowed_sites / assigned_site)
// - Admin-only Revoke OUT / Undo OUT (Phase 2)
// - Admin-only Recently Deleted (Last 10) capture, safe Restore & Permanent Delete (Phase 3)
// - Immutable server-side Audit Logs persistence

import { randomUUID } from 'crypto';

export function resolveUserAllowedSites(user, normalizeLocation) {
  if (!user || user.role === 'admin') return null; // null = unrestricted (all sites)
  if (Array.isArray(user.allowed_sites) && user.allowed_sites.length > 0) {
    if (user.allowed_sites.some(s => String(s || '').trim().toUpperCase() === 'ALL')) return null;
    const cleaned = user.allowed_sites
      .map(s => (normalizeLocation ? normalizeLocation(s) : String(s || '').trim()))
      .filter(Boolean);
    return cleaned.length > 0 ? Array.from(new Set(cleaned)) : null;
  }
  if (typeof user.assigned_site === 'string' && user.assigned_site.trim()) {
    if (user.assigned_site.trim().toUpperCase() === 'ALL') return null;
    const norm = normalizeLocation ? normalizeLocation(user.assigned_site) : user.assigned_site.trim();
    return norm ? [norm] : null;
  }
  return null;
}

export function isLocationAllowedForUser(user, location, normalizeLocation) {
  const allowed = resolveUserAllowedSites(user, normalizeLocation);
  if (!allowed) return true;
  const target = normalizeLocation ? normalizeLocation(location) : String(location || 'Site A').trim();
  return allowed.includes(target);
}

export async function ensureSecurityOpsIndexes(db) {
  const deletedCol = db.collection('deleted_movements');
  const auditCol = db.collection('audit_logs');
  return Promise.all([
    deletedCol.createIndex({ deleted_at: -1 }).catch(() => {}),
    deletedCol.createIndex({ original_id: 1 }, { unique: true, sparse: true }).catch(() => {}),
    auditCol.createIndex({ timestamp: -1 }).catch(() => {})
  ]);
}

function getISTEntryDate(raw) {
  if (!raw) return '';
  const d = new Date(raw);
  if (isNaN(d.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(d);
  } catch {
    return '';
  }
}

function formatAuditISTTimestamp(raw) {
  if (!raw) return 'N/A';
  const d = new Date(raw);
  if (isNaN(d.getTime())) return String(raw);
  try {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    }).format(d);
  } catch {
    return d.toISOString();
  }
}

export async function recordServerAuditLog(db, entry) {
  try {
    const auditCol = db.collection('audit_logs');
    const doc = {
      id: entry.id || randomUUID(),
      timestamp: entry.timestamp instanceof Date ? entry.timestamp : new Date(),
      actor: entry.actor || 'Admin',
      actor_email: entry.actor_email || '',
      action: entry.action || 'SYSTEM_EVENT',
      target: entry.target || 'N/A',
      movement_id: entry.movement_id || null,
      location: entry.location || null,
      original_entry_time: entry.original_entry_time || null,
      original_exit_time: entry.original_exit_time || null,
      details: entry.details || '',
      severity: entry.severity || 'info',
      ...(entry.revert_event ? { revert_event: entry.revert_event } : {})
    };
    await auditCol.insertOne(doc);
    return doc;
  } catch (_) {
    return null;
  }
}

export async function listServerAuditLogs(db, limit = 200) {
  const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 200, 1), 500);
  const docs = await db
    .collection('audit_logs')
    .find({})
    .sort({ timestamp: -1, _id: -1 })
    .limit(safeLimit)
    .toArray();
  return docs.map(({ _id, ...rest }) => ({
    ...rest,
    _id: _id?.toString(),
    id: rest.id || _id?.toString(),
    timestamp: rest.timestamp ? new Date(rest.timestamp).toISOString() : new Date().toISOString()
  }));
}

export async function executeRevertMovementOut({
  db,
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
  if (!authUser || !['admin', 'staff'].includes(authUser.role)) {
    return { statusCode: 403, payload: { success: false, error: 'Forbidden: Gate Staff or Administrator privileges required.' } };
  }
  if (authUser.is_temporary_admin) {
    return { statusCode: 403, payload: { success: false, code: 'TEMP_ADMIN_DELETE_ONLY', error: 'Forbidden: Temporary Admin access is restricted to deleting vehicle movements only.' } };
  }
  if (authUser.role === 'staff' && authUser.staff_mode === 'in') {
    return { statusCode: 403, payload: { success: false, code: 'STAFF_IN_READ_ONLY', error: 'Forbidden: IN Staff login has Read-Only access to existing records and cannot revoke OUT.' } };
  }
  const cleanId = String(id || '').trim();
  if (!cleanId) {
    return { statusCode: 400, payload: { success: false, error: 'Movement id is required.' } };
  }

  const existing = await movementsCol.findOne({ id: cleanId });
  if (!existing) {
    // Check if the movement was already moved out of live table during 7-day archival
    const archivedMatch = await db.collection('weekly_summaries').findOne(
      { 'vehicle_summaries.records.id': cleanId },
      { projection: { week_id: 1, week_start: 1, week_end: 1 } }
    ).catch(() => null);
    if (archivedMatch) {
      return {
        statusCode: 409,
        payload: {
          success: false,
          error: `Cannot revoke OUT: movement is already archived in ${archivedMatch.week_id} (${archivedMatch.week_start} to ${archivedMatch.week_end}) outside the active 7-day window.`
        }
      };
    }
    return { statusCode: 404, payload: { success: false, error: 'Movement record not found.' } };
  }

  const originalExitTime = existing.exit_time || existing.out_time || null;
  if (isMovementActiveInside(existing) || !originalExitTime) {
    return {
      statusCode: 409,
      payload: { success: false, error: 'Cannot revoke OUT: record is already Inside Yard or already reverted.' }
    };
  }

  const rawPlate = existing.plate_number || existing.vehicle_number || '';
  const compactPlate = existing.compact_plate || normalizeVehicle(rawPlate);
  const normalizedLoc = normalizeLocation(existing.location);
  if (
    authUser.role !== 'admin' &&
    typeof isLocationAllowedForUser === 'function' &&
    !isLocationAllowedForUser(authUser, normalizedLoc, normalizeLocation)
  ) {
    return {
      statusCode: 403,
      payload: { success: false, error: `Forbidden: not authorized to revoke OUT records at ${normalizedLoc}.` }
    };
  }
  const origEntryDateIST = getISTEntryDate(existing.entry_time || existing.in_time || existing.created_at);

  const openConflict = await findActiveInsideMovement(movementsCol, rawPlate || compactPlate, null, origEntryDateIST || undefined);
  if (openConflict && openConflict.id !== cleanId) {
    const conflictSite = normalizeLocation(openConflict.location);
    return {
      statusCode: 409,
      payload: {
        success: false,
        error: `Cannot revoke OUT: ${rawPlate || compactPlate} currently has an active open IN entry at ${conflictSite}.`
      }
    };
  }

  const revertedAt = new Date();
  const isAdminActor = authUser.role === 'admin';
  const actorEmail = authUser.email || authUser.id || (isAdminActor ? 'admin' : 'staff');
  const actorName = authUser.name || authUser.full_name || (isAdminActor ? 'Admin' : 'Gate Staff');
  const actorLabel = `${actorName} (${actorEmail})`;
  const revertEvent = {
    original_exit_time: new Date(originalExitTime).toISOString(),
    original_exit_notes: existing.exit_notes || existing.exit_remarks || '',
    original_exit_gate: existing.exit_gate || '',
    original_out_staff_name: existing.out_staff_name || '',
    reverted_by: actorEmail,
    reverted_by_name: actorName,
    reverted_by_role: authUser.role || 'staff',
    reverted_at: revertedAt.toISOString(),
    reason: typeof body?.reason === 'string' && body.reason.trim()
      ? body.reason.trim()
      : (isAdminActor ? 'Accidental OUT corrected by Admin' : 'Accidental OUT corrected by Gate Staff')
  };

  let updatedDoc = null;
  try {
    const updatedRes = await movementsCol.findOneAndUpdate(
      {
        id: cleanId,
        is_active_inside: { $ne: true },
        $or: [
          { exit_time: { $ne: null } },
          { out_time: { $ne: null } },
          { status: { $in: ['OUT', 'out', 'exited', 'EXITED', 'COMPLETED', 'completed'] } }
        ]
      },
      {
        $set: {
          status: 'inside',
          is_active_inside: true,
          exit_time: null,
          out_time: null,
          exit_gate: null,
          exit_notes: '',
          exit_remarks: '',
          out_staff_name: null,
          exit_op_id: null,
          last_reverted_out: revertEvent,
          updated_at: revertedAt
        },
        $push: {
          revert_history: revertEvent
        }
      },
      { returnDocument: 'after' }
    );
    updatedDoc = updatedRes?.value ?? updatedRes;
  } catch (err) {
    if (err?.code === 11000) {
      return {
        statusCode: 409,
        payload: {
          success: false,
          error: `Cannot revoke OUT: ${rawPlate || compactPlate} already has an active open IN entry at ${normalizedLoc}.`
        }
      };
    }
    throw err;
  }

  if (!updatedDoc) {
    return {
      statusCode: 409,
      payload: {
        success: false,
        error: 'OUT could not be revoked because this movement was already reverted or updated.'
      }
    };
  }

  // Keep any overlapping archived weekly_summary snapshot in sync when a historical/overnight OUT is revoked
  const origInTime = existing.entry_time || existing.in_time || null;
  if (origInTime) {
    try {
      const istFmt = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      });
      const inIstDate = istFmt.format(new Date(origInTime));
      const matchingSummaries = await db
        .collection('weekly_summaries')
        .find({ week_start: { $lte: inIstDate }, week_end: { $gte: inIstDate } })
        .toArray();
      for (const summary of matchingSummaries) {
        let changed = false;
        const nextVehicles = (summary.vehicle_summaries || []).map(v => {
          const recs = (v.records || []).map(r => {
            if (r?.id === cleanId) {
              changed = true;
              return {
                ...r,
                exit_time: null,
                out_time: null,
                exit_remarks: '',
                status: 'inside',
                is_active_inside: true
              };
            }
            return r;
          });
          return { ...v, records: recs };
        });
        if (changed) {
          const nextDaily = (summary.daily_breakdown || []).map(d => {
            if (d?.date !== inIstDate) return d;
            const totalOut = Math.max(0, Number(d.totalOut || 0) - 1);
            const pendingOut = Number(d.pendingOut || 0) + 1;
            return { ...d, totalOut, pendingOut };
          });
          await db.collection('weekly_summaries').updateOne(
            { _id: summary._id },
            { $set: { vehicle_summaries: nextVehicles, daily_breakdown: nextDaily, archived_at: revertedAt.toISOString() } }
          );
        }
      }
    } catch (_) {}
  }

  await recordServerAuditLog(db, {
    timestamp: revertedAt,
    actor: actorLabel,
    actor_email: actorEmail,
    action: 'OUT_REVERTED',
    target: rawPlate || cleanId,
    movement_id: cleanId,
    location: normalizedLoc,
    original_entry_time: origInTime ? new Date(origInTime).toISOString() : null,
    original_exit_time: revertEvent.original_exit_time,
    details: `Revoked completed OUT (${formatAuditISTTimestamp(originalExitTime)}) back to Inside Yard at ${normalizedLoc}; preserved IN (${formatAuditISTTimestamp(origInTime)}). Reason: ${revertEvent.reason}`,
    severity: 'warning',
    revert_event: revertEvent
  });

  return {
    statusCode: 200,
    payload: {
      success: true,
      movement: serializeDoc(updatedDoc),
      audit_event: revertEvent
    }
  };
}

export async function archiveDeletedMovements({
  db,
  docs,
  authUser,
  sourceAction = 'DELETE',
  normalizeVehicle,
  normalizeLocation,
  isMovementActiveInside
}) {
  if (!Array.isArray(docs) || docs.length === 0) return 0;
  const deletedCol = db.collection('deleted_movements');
  const deletedAt = new Date();
  const actorEmail = authUser?.email || authUser?.id || 'admin';
  const actorName = authUser?.name || authUser?.full_name || 'Admin';
  const actorLabel = `${actorName} (${actorEmail})`;

  const ops = [];
  for (const doc of docs) {
    if (!doc || !doc.id) continue;
    const { _id, ...cleanDoc } = doc;
    const plate = cleanDoc.plate_number || cleanDoc.vehicle_number || '';
    const compact = cleanDoc.compact_plate || normalizeVehicle(plate);
    const location = normalizeLocation(cleanDoc.location);
    const entryTime = cleanDoc.entry_time || cleanDoc.in_time || cleanDoc.created_at || null;
    const exitTime = cleanDoc.exit_time || cleanDoc.out_time || null;
    const wasInside = isMovementActiveInside(cleanDoc);

    ops.push({
      updateOne: {
        filter: { original_id: cleanDoc.id },
        update: {
          $set: {
            id: cleanDoc.id,
            original_id: cleanDoc.id,
            plate_number: plate,
            compact_plate: compact,
            location,
            entry_time: entryTime ? new Date(entryTime) : null,
            exit_time: exitTime ? new Date(exitTime) : null,
            status: wasInside ? 'inside' : 'exited',
            is_active_inside: wasInside,
            team: cleanDoc.team || cleanDoc.team_name || 'Team 1',
            team_name: cleanDoc.team_name || cleanDoc.team || 'Team 1',
            remarks: cleanDoc.remarks || cleanDoc.entry_notes || '',
            deleted_at: deletedAt,
            deleted_by: actorLabel,
            deleted_by_email: actorEmail,
            deleted_by_name: actorName,
            source_action: sourceAction,
            movement: cleanDoc
          }
        },
        upsert: true
      }
    });
  }

  if (ops.length === 0) return 0;
  await deletedCol.bulkWrite(ops, { ordered: false });

  // Also record audit trail entry on server
  const previewTargets = docs.slice(0, 5).map(d => d.plate_number || d.id).join(', ');
  await recordServerAuditLog(db, {
    timestamp: deletedAt,
    actor: actorLabel,
    actor_email: actorEmail,
    action: sourceAction === 'BATCH_DELETE' ? 'BATCH_MOVEMENTS_DELETED' : 'MOVEMENT_DELETED',
    target: docs.length === 1 ? (docs[0].plate_number || docs[0].id) : `${docs.length} Movements`,
    movement_id: docs.length === 1 ? docs[0].id : null,
    location: docs.length === 1 ? normalizeLocation(docs[0].location) : 'ALL',
    original_entry_time: docs.length === 1 ? (docs[0].entry_time || docs[0].in_time || null) : null,
    original_exit_time: docs.length === 1 ? (docs[0].exit_time || docs[0].out_time || null) : null,
    details: `${actorLabel} deleted ${docs.length} record(s) (${previewTargets}${docs.length > 5 ? ', ...' : ''}) — archived to Recently Deleted.`,
    severity: 'danger'
  });

  return ops.length;
}

export async function listRecentlyDeleted({
  db,
  limit = 10,
  location = null,
  entryDate = null,
  deletedDate = null,
  normalizeLocation
}) {
  const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 10, 1), 200);
  const filter = {};
  if (location && String(location).toUpperCase() !== 'ALL' && normalizeLocation) {
    filter.location = normalizeLocation(location);
  }

  const buildIstRange = (dateStr) => {
    const clean = String(dateStr || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return null;
    const start = new Date(`${clean}T00:00:00.000+05:30`);
    const end = new Date(`${clean}T23:59:59.999+05:30`);
    if (isNaN(start.getTime()) || isNaN(end.getTime())) return null;
    return { $gte: start, $lte: end };
  };

  const entryRange = buildIstRange(entryDate);
  if (entryRange) {
    filter.entry_time = entryRange;
  }

  const deletedRange = buildIstRange(deletedDate);
  if (deletedRange) {
    filter.deleted_at = deletedRange;
  }

  const docs = await db
    .collection('deleted_movements')
    .find(filter)
    .sort({ deleted_at: -1, _id: -1 })
    .limit(safeLimit)
    .toArray();

  return docs.map(({ _id, movement, ...rest }) => ({
    ...rest,
    id: rest.original_id || rest.id || _id?.toString(),
    original_id: rest.original_id || rest.id,
    entry_time: rest.entry_time ? new Date(rest.entry_time).toISOString() : null,
    exit_time: rest.exit_time ? new Date(rest.exit_time).toISOString() : null,
    deleted_at: rest.deleted_at ? new Date(rest.deleted_at).toISOString() : null
  }));
}

export async function restoreDeletedMovement({
  db,
  movementsCol,
  deletedId,
  authUser,
  normalizeVehicle,
  normalizeLocation,
  isMovementActiveInside,
  findActiveInsideMovement,
  serializeDoc
}) {
  if (!authUser || authUser.role !== 'admin') {
    return { statusCode: 403, payload: { success: false, error: 'Forbidden: Administrator privileges required.' } };
  }

  const cleanId = String(deletedId || '').trim();
  if (!cleanId) {
    return { statusCode: 400, payload: { success: false, error: 'Deleted record id required.' } };
  }

  const deletedCol = db.collection('deleted_movements');
  const archived = await deletedCol.findOne({ $or: [{ original_id: cleanId }, { id: cleanId }] });
  if (!archived) {
    return { statusCode: 404, payload: { success: false, error: 'Deleted record not found or already restored/purged.' } };
  }

  const rawOriginal = archived.movement ? { ...archived.movement } : { ...archived };
  delete rawOriginal._id;
  const originalId = rawOriginal.id || archived.original_id || cleanId;
  const rawPlate = rawOriginal.plate_number || rawOriginal.vehicle_number || archived.plate_number || '';
  const compactPlate = rawOriginal.compact_plate || normalizeVehicle(rawPlate);
  const normalizedLoc = normalizeLocation(rawOriginal.location || archived.location);
  const entryRaw = rawOriginal.entry_time || rawOriginal.in_time || archived.entry_time || rawOriginal.created_at;
  const exitRaw = rawOriginal.exit_time || rawOriginal.out_time || archived.exit_time || null;
  const shouldBeOpenInside = isMovementActiveInside(rawOriginal) && !exitRaw;

  // 1. Guard against duplicate record ID already present in movementsCol
  const alreadyPresent = await movementsCol.findOne({ id: originalId });
  if (alreadyPresent) {
    await deletedCol.deleteOne({ _id: archived._id }).catch(() => {});
    return {
      statusCode: 409,
      payload: { success: false, error: 'This movement record already exists in the active database.' }
    };
  }

  // 2. If restoring an open-IN movement, prevent duplicate open-IN globally across all sites on the same operational day
  if (shouldBeOpenInside) {
    const restoreDateIST = getISTEntryDate(entryRaw);
    const openConflict = await findActiveInsideMovement(movementsCol, rawPlate || compactPlate, null, restoreDateIST || undefined);
    if (openConflict) {
      const conflictSite = normalizeLocation(openConflict.location);
      return {
        statusCode: 409,
        payload: {
          success: false,
          error: `Cannot restore open IN: ${rawPlate || compactPlate} already has an active open IN entry at ${conflictSite}.`
        }
      };
    }
  }

  // 3. Prevent near-identical logical duplicate if the same vehicle/site/entry timestamp was manually re-created
  if (entryRaw && compactPlate) {
    const entryMs = new Date(entryRaw).getTime();
    if (!isNaN(entryMs)) {
      const logicalDup = await movementsCol.findOne({
        compact_plate: compactPlate,
        location: normalizedLoc,
        is_deleted: { $ne: true },
        entry_time: { $gte: new Date(entryMs - 2000), $lte: new Date(entryMs + 2000) }
      });
      if (logicalDup) {
        return {
          statusCode: 409,
          payload: {
            success: false,
            code: 'DUPLICATE_MOVEMENT_EXISTS',
            error: `Duplicate prevented: ${rawPlate || compactPlate} already has an identical movement (${logicalDup.id}) at ${normalizedLoc}.`
          }
        };
      }
    }
  }

  const restoredAt = new Date();
  const docToInsert = {
    ...rawOriginal,
    id: originalId,
    plate_number: rawPlate,
    vehicle_number: compactPlate,
    compact_plate: compactPlate,
    location: normalizedLoc,
    entry_time: entryRaw ? new Date(entryRaw) : restoredAt,
    in_time: entryRaw ? new Date(entryRaw) : restoredAt,
    exit_time: exitRaw ? new Date(exitRaw) : null,
    out_time: exitRaw ? new Date(exitRaw) : null,
    status: shouldBeOpenInside ? 'inside' : 'exited',
    is_active_inside: shouldBeOpenInside,
    team: rawOriginal.team || rawOriginal.team_name || archived.team || 'Team 1',
    team_name: rawOriginal.team_name || rawOriginal.team || archived.team_name || 'Team 1',
    remarks: rawOriginal.remarks ?? rawOriginal.entry_notes ?? archived.remarks ?? '',
    created_at: rawOriginal.created_at ? new Date(rawOriginal.created_at) : (entryRaw ? new Date(entryRaw) : restoredAt),
    updated_at: restoredAt,
    restored_from_deleted_at: archived.deleted_at ? new Date(archived.deleted_at).toISOString() : null,
    restored_at: restoredAt.toISOString(),
    restored_by: authUser.email || authUser.id || 'admin'
  };

  try {
    await movementsCol.insertOne(docToInsert);
  } catch (err) {
    if (err?.code === 11000) {
      return {
        statusCode: 409,
        payload: {
          success: false,
          error: `Cannot restore record: ${rawPlate || compactPlate} conflicts with an existing movement or open entry at ${normalizedLoc}.`
        }
      };
    }
    throw err;
  }

  // Remove from deleted_movements only after confirmed insert
  await deletedCol.deleteOne({ _id: archived._id });

  const actorEmail = authUser.email || authUser.id || 'admin';
  const actorName = authUser.name || authUser.full_name || 'Admin';
  const actorLabel = `${actorName} (${actorEmail})`;
  await recordServerAuditLog(db, {
    timestamp: restoredAt,
    actor: actorLabel,
    actor_email: actorEmail,
    action: 'MOVEMENT_RESTORED',
    target: rawPlate || originalId,
    movement_id: originalId,
    location: normalizedLoc,
    original_entry_time: docToInsert.entry_time.toISOString(),
    original_exit_time: docToInsert.exit_time ? docToInsert.exit_time.toISOString() : null,
    details: `Restored movement #${originalId} (${rawPlate}) from Recently Deleted back into ${normalizedLoc} (${shouldBeOpenInside ? 'Inside Yard / Pending OUT' : 'Completed OUT'}).`,
    severity: 'success'
  });

  return {
    statusCode: 200,
    payload: {
      success: true,
      movement: serializeDoc(docToInsert)
    }
  };
}

export async function permanentlyDeleteArchivedMovement({ db, deletedId, authUser, normalizeLocation }) {
  if (!authUser || authUser.role !== 'admin') {
    return { statusCode: 403, payload: { success: false, error: 'Forbidden: Administrator privileges required.' } };
  }

  const cleanId = String(deletedId || '').trim();
  if (!cleanId) {
    return { statusCode: 400, payload: { success: false, error: 'Deleted record id required.' } };
  }

  const deletedCol = db.collection('deleted_movements');
  const delRes = await deletedCol.findOneAndDelete({ $or: [{ original_id: cleanId }, { id: cleanId }] });
  const deletedDoc = delRes?.value ?? delRes;
  if (!deletedDoc) {
    return { statusCode: 404, payload: { success: false, error: 'Archived deleted record not found.' } };
  }

  const actorEmail = authUser.email || authUser.id || 'admin';
  const actorName = authUser.name || authUser.full_name || 'Admin';
  const actorLabel = `${actorName} (${actorEmail})`;
  await recordServerAuditLog(db, {
    timestamp: new Date(),
    actor: actorLabel,
    actor_email: actorEmail,
    action: 'PERMANENT_DELETE_ARCHIVED_RECORD',
    target: deletedDoc.plate_number || cleanId,
    movement_id: deletedDoc.original_id || cleanId,
    location: normalizeLocation(deletedDoc.location),
    original_entry_time: deletedDoc.entry_time ? new Date(deletedDoc.entry_time).toISOString() : null,
    original_exit_time: deletedDoc.exit_time ? new Date(deletedDoc.exit_time).toISOString() : null,
    details: `${actorLabel} permanently deleted archived record ${deletedDoc.plate_number || cleanId} (IN: ${formatAuditISTTimestamp(deletedDoc.entry_time)}).`,
    severity: 'danger'
  });

  return { statusCode: 200, payload: { success: true, id: cleanId } };
}
