// lib/retentionPolicy.js
// Automatic Rolling Two-Month Database Retention Policy (Asia/Kolkata IST).
// Retains Current Calendar Month + Previous Calendar Month only.
// Protects configuration/user collections, flags ambiguous timestamps,
// creates verified backups before any deletion, and prevents overlapping/unapproved runs.

import { randomUUID } from 'crypto';

export const PROTECTED_COLLECTIONS = [
  'staff',
  'teams',
  'states',
  'settings',
  'retention_backups',
  'retention_runs'
];

export const OPERATIONAL_RETENTION_COLLECTIONS = [
  'movements',
  'weekly_summaries',
  'deleted_movements',
  'audit_logs'
];

/**
 * Dynamically calculates the IST rolling two-month retention window.
 * Example:
 * - Jan 2027 -> keep Dec 2026 + Jan 2027 -> cutoff 2026-12-01T00:00:00.000+05:30
 * - Feb 2027 -> keep Jan 2027 + Feb 2027 -> cutoff 2027-01-01T00:00:00.000+05:30
 */
export function computeRollingTwoMonthCutoffIST(referenceDate = new Date()) {
  const ref = referenceDate instanceof Date ? referenceDate : new Date(referenceDate);
  const safeRef = isNaN(ref.getTime()) ? new Date() : ref;

  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(safeRef);

  const curYear = parseInt(parts.find(p => p.type === 'year')?.value || '2027', 10);
  const curMonth = parseInt(parts.find(p => p.type === 'month')?.value || '1', 10);

  let prevYear = curYear;
  let prevMonth = curMonth - 1;
  if (prevMonth < 1) {
    prevMonth = 12;
    prevYear -= 1;
  }

  const currentMonthKey = `${curYear}-${String(curMonth).padStart(2, '0')}`;
  const previousMonthKey = `${prevYear}-${String(prevMonth).padStart(2, '0')}`;
  const cutoffDateIST = `${previousMonthKey}-01`;
  const cutoffUtc = new Date(`${cutoffDateIST}T00:00:00.000+05:30`);

  return {
    timezone: 'Asia/Kolkata (IST)',
    referenceTimeIso: safeRef.toISOString(),
    currentMonth: currentMonthKey,
    previousMonth: previousMonthKey,
    retainedMonths: [previousMonthKey, currentMonthKey],
    cutoffDateIST,
    cutoffUtc,
    cutoffUtcIso: cutoffUtc.toISOString()
  };
}

function parseValidDate(raw) {
  if (!raw) return null;
  if (raw instanceof Date) return isNaN(raw.getTime()) ? null : raw;
  const d = new Date(raw);
  return isNaN(d.getTime()) ? null : d;
}

function resolveMovementRetentionDate(doc) {
  if (!doc) return null;
  const raw = doc.entry_time || doc.in_time || doc.created_at || doc.exit_time || doc.out_time;
  const parsed = parseValidDate(raw);
  if (parsed) return parsed;
  if (typeof doc.entry_ist_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(doc.entry_ist_date)) {
    const fromIst = new Date(`${doc.entry_ist_date}T00:00:00.000+05:30`);
    return isNaN(fromIst.getTime()) ? null : fromIst;
  }
  return null;
}

function resolveWeeklySummaryRetentionDate(doc) {
  if (!doc) return null;
  const endStr = doc.week_end || doc.week_start;
  if (typeof endStr === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(endStr)) {
    // Use end-of-day IST for week_end so a week spanning Nov 30 - Dec 06 is retained in Dec!
    const d = new Date(`${endStr}T23:59:59.999+05:30`);
    if (!isNaN(d.getTime())) return d;
  }
  return parseValidDate(doc.updated_at || doc.created_at);
}

function resolveDeletedMovementRetentionDate(doc) {
  if (!doc) return null;
  // Retain if EITHER its original entry or its deletion timestamp is within the 2-month window
  const dEntry = parseValidDate(doc.entry_time || doc.in_time);
  const dDel = parseValidDate(doc.deleted_at);
  if (dEntry && dDel) return dDel > dEntry ? dDel : dEntry;
  return dDel || dEntry || null;
}

function resolveAuditLogRetentionDate(doc) {
  if (!doc) return null;
  // Never auto-delete retention policy system logs
  if (
    doc.action === 'RETENTION_CLEANUP_EXECUTED' ||
    doc.action === 'RETENTION_BACKUP_CREATED' ||
    doc.action === 'RETENTION_CLEANUP_FAILED' ||
    doc.action === 'RETENTION_RESTORE_EXECUTED'
  ) {
    return new Date(); // always retained
  }
  return parseValidDate(doc.timestamp || doc.created_at);
}

function classifyCollectionDocs(docs, resolver, cutoffUtc, extraSafetySkipFn = null) {
  const toDeleteIds = [];
  const toRetainCountRef = { count: 0 };
  const ambiguousIds = [];
  const safetySkippedIds = [];

  for (const doc of docs) {
    if (!doc) continue;
    const dt = resolver(doc);
    if (!dt) {
      ambiguousIds.push(doc._id);
      continue;
    }
    if (dt.getTime() < cutoffUtc.getTime()) {
      if (extraSafetySkipFn && extraSafetySkipFn(doc)) {
        safetySkippedIds.push(doc._id);
      } else {
        toDeleteIds.push(doc._id);
      }
    } else {
      toRetainCountRef.count += 1;
    }
  }

  return {
    totalBefore: docs.length,
    eligibleDeleteCount: toDeleteIds.length,
    retainedCount: toRetainCountRef.count,
    ambiguousSkippedCount: ambiguousIds.length,
    safetySkippedCount: safetySkippedIds.length,
    toDeleteIds,
    ambiguousIds,
    safetySkippedIds
  };
}

/**
 * Read-only retention analysis across all operational and protected collections.
 */
export async function analyzeRetentionEligibility(db, { referenceDate = new Date() } = {}) {
  const windowInfo = computeRollingTwoMonthCutoffIST(referenceDate);
  const { cutoffUtc } = windowInfo;

  const [movementsDocs, weeklyDocs, deletedDocs, auditDocs, staffCount, teamsCount, statesCount, settingsCount] = await Promise.all([
    db.collection('movements').find({}, { projection: { _id: 1, id: 1, entry_time: 1, in_time: 1, exit_time: 1, out_time: 1, created_at: 1, entry_ist_date: 1, is_active_inside: 1 } }).toArray(),
    db.collection('weekly_summaries').find({}, { projection: { _id: 1, week_id: 1, week_start: 1, week_end: 1, created_at: 1, updated_at: 1 } }).toArray(),
    db.collection('deleted_movements').find({}, { projection: { _id: 1, id: 1, entry_time: 1, in_time: 1, deleted_at: 1 } }).toArray(),
    db.collection('audit_logs').find({}, { projection: { _id: 1, id: 1, timestamp: 1, created_at: 1, action: 1 } }).toArray(),
    db.collection('staff').countDocuments(),
    db.collection('teams').countDocuments(),
    db.collection('states').countDocuments(),
    db.collection('settings').countDocuments()
  ]);

  const movementsSummary = classifyCollectionDocs(
    movementsDocs,
    resolveMovementRetentionDate,
    cutoffUtc,
    (d) => d.is_active_inside === true && !d.exit_time && !d.out_time
  );
  const weeklySummary = classifyCollectionDocs(weeklyDocs, resolveWeeklySummaryRetentionDate, cutoffUtc);
  const deletedSummary = classifyCollectionDocs(deletedDocs, resolveDeletedMovementRetentionDate, cutoffUtc);
  const auditSummary = classifyCollectionDocs(auditDocs, resolveAuditLogRetentionDate, cutoffUtc);

  const policyConfig = await db.collection('settings').findOne({ key: 'retention_policy_config' });
  const recentRuns = await db.collection('retention_runs').find({}).sort({ executed_at: -1 }).limit(10).toArray().catch(() => []);
  const recentBackups = await db.collection('retention_backups').find({}, { projection: { docs: 0 } }).sort({ created_at: -1 }).limit(10).toArray().catch(() => []);

  const totalEligibleToDelete =
    movementsSummary.eligibleDeleteCount +
    weeklySummary.eligibleDeleteCount +
    deletedSummary.eligibleDeleteCount +
    auditSummary.eligibleDeleteCount;

  const totalRetainedOperational =
    movementsSummary.retainedCount +
    weeklySummary.retainedCount +
    deletedSummary.retainedCount +
    auditSummary.retainedCount;

  const totalAmbiguousOrSafetySkipped =
    movementsSummary.ambiguousSkippedCount +
    movementsSummary.safetySkippedCount +
    weeklySummary.ambiguousSkippedCount +
    deletedSummary.ambiguousSkippedCount +
    auditSummary.ambiguousSkippedCount;

  return {
    window: windowInfo,
    autoCleanupEnabled: Boolean(policyConfig?.auto_cleanup_enabled === true),
    schedule: '0 19 1 * * (UTC) / 00:30 IST on 2nd of every month',
    collections: {
      movements: {
        totalBefore: movementsSummary.totalBefore,
        eligibleToDelete: movementsSummary.eligibleDeleteCount,
        retainedAfter: movementsSummary.totalBefore - movementsSummary.eligibleDeleteCount,
        ambiguousSkipped: movementsSummary.ambiguousSkippedCount,
        activeInsideSkipped: movementsSummary.safetySkippedCount,
        _toDeleteIds: movementsSummary.toDeleteIds
      },
      weekly_summaries: {
        totalBefore: weeklySummary.totalBefore,
        eligibleToDelete: weeklySummary.eligibleDeleteCount,
        retainedAfter: weeklySummary.totalBefore - weeklySummary.eligibleDeleteCount,
        ambiguousSkipped: weeklySummary.ambiguousSkippedCount,
        _toDeleteIds: weeklySummary.toDeleteIds
      },
      deleted_movements: {
        totalBefore: deletedSummary.totalBefore,
        eligibleToDelete: deletedSummary.eligibleDeleteCount,
        retainedAfter: deletedSummary.totalBefore - deletedSummary.eligibleDeleteCount,
        ambiguousSkipped: deletedSummary.ambiguousSkippedCount,
        _toDeleteIds: deletedSummary.toDeleteIds
      },
      audit_logs: {
        totalBefore: auditSummary.totalBefore,
        eligibleToDelete: auditSummary.eligibleDeleteCount,
        retainedAfter: auditSummary.totalBefore - auditSummary.eligibleDeleteCount,
        ambiguousSkipped: auditSummary.ambiguousSkippedCount,
        _toDeleteIds: auditSummary.toDeleteIds
      }
    },
    protectedCollections: {
      staff: staffCount,
      teams: teamsCount,
      states: statesCount,
      settings: settingsCount
    },
    totals: {
      totalEligibleToDelete,
      totalRetainedOperational,
      totalAmbiguousOrSafetySkipped
    },
    recentRuns: recentRuns.map(({ _id, ...r }) => r),
    recentBackups: recentBackups.map(({ _id, ...b }) => b)
  };
}

/**
 * Creates and verifies a full backup of all eligible documents prior to deletion.
 */
export async function createAndVerifyRetentionBackup(db, analysis, { actor = 'System', backupId = randomUUID() } = {}) {
  const backupCol = db.collection('retention_backups');
  const now = new Date();
  const snapshotByCollection = {};
  let expectedCount = 0;

  for (const colName of OPERATIONAL_RETENTION_COLLECTIONS) {
    const ids = analysis.collections[colName]?._toDeleteIds || [];
    if (ids.length === 0) {
      snapshotByCollection[colName] = [];
      continue;
    }
    const docs = await db.collection(colName).find({ _id: { $in: ids } }).toArray();
    snapshotByCollection[colName] = docs;
    expectedCount += docs.length;
  }

  // Store in chunks of max 1000 docs per backup chunk to stay well below MongoDB 16MB BSON doc limit
  const CHUNK_SIZE = 1000;
  const chunkIds = [];
  let verifiedStoredCount = 0;

  for (const colName of OPERATIONAL_RETENTION_COLLECTIONS) {
    const docs = snapshotByCollection[colName];
    for (let i = 0; i < docs.length; i += CHUNK_SIZE) {
      const slice = docs.slice(i, i + CHUNK_SIZE);
      const chunkId = `${backupId}:${colName}:${Math.floor(i / CHUNK_SIZE)}`;
      await backupCol.insertOne({
        id: chunkId,
        backup_id: backupId,
        kind: 'chunk',
        collection: colName,
        count: slice.length,
        docs: slice,
        created_at: now
      });
      chunkIds.push(chunkId);
    }
  }

  // Verify all chunks exist and total count matches
  if (chunkIds.length > 0) {
    const verifyAgg = await backupCol.aggregate([
      { $match: { backup_id: backupId, kind: 'chunk' } },
      { $group: { _id: null, total: { $sum: '$count' } } }
    ]).toArray();
    verifiedStoredCount = Number(verifyAgg[0]?.total || 0);
  }

  const verified = verifiedStoredCount === expectedCount;
  const manifest = {
    id: backupId,
    backup_id: backupId,
    kind: 'manifest',
    cutoff_date_ist: analysis.window.cutoffDateIST,
    retained_months: analysis.window.retainedMonths,
    expected_count: expectedCount,
    verified_count: verifiedStoredCount,
    verified,
    chunk_ids: chunkIds,
    counts_by_collection: Object.fromEntries(
      OPERATIONAL_RETENTION_COLLECTIONS.map(c => [c, snapshotByCollection[c].length])
    ),
    created_by: actor,
    created_at: now
  };
  await backupCol.insertOne(manifest);

  if (!verified) {
    throw new Error(`Backup verification mismatch: expected ${expectedCount}, stored ${verifiedStoredCount}`);
  }

  return manifest;
}

/**
 * Restores all backed-up documents from a verified retention_backups manifest.
 */
export async function restoreRetentionBackup(db, backupId, { actor = 'Admin' } = {}) {
  const backupCol = db.collection('retention_backups');
  const manifest = await backupCol.findOne({ backup_id: backupId, kind: 'manifest' });
  if (!manifest) {
    return { success: false, statusCode: 404, error: `Backup ${backupId} not found.` };
  }

  const chunks = await backupCol.find({ backup_id: backupId, kind: 'chunk' }).toArray();
  const restoredByCollection = {};

  for (const chunk of chunks) {
    const colName = chunk.collection;
    if (!OPERATIONAL_RETENTION_COLLECTIONS.includes(colName)) continue;
    const docs = Array.isArray(chunk.docs) ? chunk.docs : [];
    let count = 0;
    for (const doc of docs) {
      await db.collection(colName).updateOne({ _id: doc._id }, { $setOnInsert: doc }, { upsert: true });
      count++;
    }
    restoredByCollection[colName] = (restoredByCollection[colName] || 0) + count;
  }

  await db.collection('audit_logs').insertOne({
    id: randomUUID(),
    timestamp: new Date(),
    actor,
    action: 'RETENTION_RESTORE_EXECUTED',
    target: backupId,
    details: `Restored retention backup ${backupId}: ${JSON.stringify(restoredByCollection)}`,
    severity: 'warning'
  });

  return { success: true, statusCode: 200, backupId, restoredByCollection };
}

/**
 * Executes rolling 2-month retention cleanup with distributed lock, verified backup,
 * dry-run support, idempotency, and Admin notification logging.
 */
export async function executeRollingTwoMonthCleanup(
  db,
  {
    dryRun = true,
    confirmApproved = false,
    referenceDate = new Date(),
    actor = 'System',
    source = 'manual'
  } = {}
) {
  const lockId = 'retention_monthly_cleanup';
  const lockOwner = randomUUID();
  const locksCol = db.collection('gate_locks');
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 120000);

  let lockAcquired = false;
  try {
    const lockRes = await locksCol.findOneAndUpdate(
      { _id: lockId, expires_at: { $lte: now } },
      { $set: { owner_id: lockOwner, acquired_at: now, expires_at: expiresAt } },
      { upsert: true, returnDocument: 'after' }
    );
    const lockDoc = lockRes?.value ?? lockRes;
    lockAcquired = Boolean(!lockDoc || !lockDoc.owner_id || lockDoc.owner_id === lockOwner);
  } catch (err) {
    if (err?.code === 11000) lockAcquired = false;
    else lockAcquired = true;
  }

  if (!lockAcquired) {
    return {
      statusCode: 409,
      payload: {
        success: false,
        code: 'RETENTION_LOCK_ACTIVE',
        error: 'Another retention cleanup job is currently running.'
      }
    };
  }

  try {
    const analysis = await analyzeRetentionEligibility(db, { referenceDate });
    const stripPrivate = (c) => ({
      totalBefore: c.totalBefore,
      eligibleToDelete: c.eligibleToDelete,
      retainedAfter: c.retainedAfter,
      ambiguousSkipped: c.ambiguousSkipped,
      ...(c.activeInsideSkipped !== undefined ? { activeInsideSkipped: c.activeInsideSkipped } : {})
    });

    const cleanCollectionsSummary = Object.fromEntries(
      OPERATIONAL_RETENTION_COLLECTIONS.map(k => [k, stripPrivate(analysis.collections[k])])
    );

    if (dryRun || !confirmApproved) {
      const reportRun = {
        id: randomUUID(),
        mode: 'DRY_RUN',
        source,
        actor,
        executed_at: now,
        window: analysis.window,
        collections: cleanCollectionsSummary,
        protectedCollections: analysis.protectedCollections,
        totals: analysis.totals,
        deletedCounts: { movements: 0, weekly_summaries: 0, deleted_movements: 0, audit_logs: 0 },
        backupId: null
      };
      await db.collection('retention_runs').insertOne(reportRun);
      return {
        statusCode: 200,
        payload: {
          success: true,
          mode: 'DRY_RUN',
          report: reportRun
        }
      };
    }

    if (analysis.totals.totalEligibleToDelete === 0) {
      const noopRun = {
        id: randomUUID(),
        mode: 'EXECUTED_NOOP',
        source,
        actor,
        executed_at: now,
        window: analysis.window,
        collections: cleanCollectionsSummary,
        protectedCollections: analysis.protectedCollections,
        totals: analysis.totals,
        deletedCounts: { movements: 0, weekly_summaries: 0, deleted_movements: 0, audit_logs: 0 },
        backupId: null
      };
      await db.collection('retention_runs').insertOne(noopRun);
      return {
        statusCode: 200,
        payload: {
          success: true,
          mode: 'EXECUTED_NOOP',
          idempotent: true,
          report: noopRun
        }
      };
    }

    // Step 1: Create & verify full backup of all records to be deleted
    const backupManifest = await createAndVerifyRetentionBackup(db, analysis, { actor });

    // Step 2: Delete strictly the verified eligible IDs (never touching retained or ambiguous records)
    const deletedCounts = {};
    for (const colName of OPERATIONAL_RETENTION_COLLECTIONS) {
      const ids = analysis.collections[colName]._toDeleteIds;
      if (ids.length === 0) {
        deletedCounts[colName] = 0;
        continue;
      }
      const delRes = await db.collection(colName).deleteMany({ _id: { $in: ids } });
      deletedCounts[colName] = Number(delRes?.deletedCount || 0);
    }

    // Step 3: Record execution report + audit log + Admin notification
    const execRun = {
      id: randomUUID(),
      mode: 'EXECUTED',
      source,
      actor,
      executed_at: now,
      window: analysis.window,
      collections: cleanCollectionsSummary,
      protectedCollections: analysis.protectedCollections,
      totals: analysis.totals,
      deletedCounts,
      backupId: backupManifest.backup_id
    };
    await db.collection('retention_runs').insertOne(execRun);

    await db.collection('audit_logs').insertOne({
      id: randomUUID(),
      timestamp: now,
      actor,
      action: 'RETENTION_CLEANUP_EXECUTED',
      target: `Cutoff ${analysis.window.cutoffDateIST} (Retained ${analysis.window.retainedMonths.join(', ')})`,
      details: `Rolling 2-month cleanup deleted ${JSON.stringify(deletedCounts)}. Verified backup ID: ${backupManifest.backup_id}. Ambiguous/active skipped: ${analysis.totals.totalAmbiguousOrSafetySkipped}.`,
      severity: 'warning'
    });

    await db.collection('settings').updateOne(
      { key: 'retention_admin_notification' },
      {
        $set: {
          key: 'retention_admin_notification',
          last_run_id: execRun.id,
          last_backup_id: backupManifest.backup_id,
          cutoff_date_ist: analysis.window.cutoffDateIST,
          deleted_counts: deletedCounts,
          status: 'SUCCESS',
          updated_at: now
        }
      },
      { upsert: true }
    );

    return {
      statusCode: 200,
      payload: {
        success: true,
        mode: 'EXECUTED',
        report: execRun
      }
    };
  } catch (err) {
    await db.collection('audit_logs').insertOne({
      id: randomUUID(),
      timestamp: new Date(),
      actor,
      action: 'RETENTION_CLEANUP_FAILED',
      target: 'Rolling 2-Month Retention',
      details: `Retention cleanup failed safely: ${err.message}`,
      severity: 'danger'
    }).catch(() => {});

    await db.collection('settings').updateOne(
      { key: 'retention_admin_notification' },
      {
        $set: {
          key: 'retention_admin_notification',
          status: 'FAILED',
          error: err.message,
          updated_at: new Date()
        }
      },
      { upsert: true }
    ).catch(() => {});

    return {
      statusCode: 500,
      payload: {
        success: false,
        error: `Retention cleanup failed safely: ${err.message}`
      }
    };
  } finally {
    await locksCol.deleteOne({ _id: lockId, owner_id: lockOwner }).catch(() => {});
  }
}
