// ==============================================================================
// FleetGate Server — MongoDB Atlas Edition
// Works on any network, any device. Always live on Render.com.
// ==============================================================================
import 'dotenv/config';
import http from 'http';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';
import { MongoClient } from 'mongodb';
import crypto, { randomUUID } from 'crypto';
import {
  resolveUserAllowedSites,
  isLocationAllowedForUser,
  ensureSecurityOpsIndexes,
  recordServerAuditLog,
  listServerAuditLogs,
  executeRevertMovementOut,
  archiveDeletedMovements,
  listRecentlyDeleted,
  restoreDeletedMovement,
  permanentlyDeleteArchivedMovement
} from './lib/movementSecurityOps.js';
import {
  TEMP_ADMIN_INITIAL_PASSWORD,
  hashPassword,
  verifyPassword,
  normalizeUserRole,
  sanitizeAllowedSites,
  isPermanentAdminUser,
  serializeStaffDoc,
  signAuthToken,
  normalizePermanentAdminIfAutoExpired,
  authenticateRequest,
  revokeAllSessions,
  handleCreateTempAdmin,
  handleDeactivateTempAdmin,
  handleChangePassword
} from './lib/authSecurity.js';
import {
  sortTeamsInOrder,
  detectMovementUniqueIndexMode,
  ensureDailyGlobalMovementIndexes,
  executeCheckInside,
  executeGlobalVehicleIn,
  executeGlobalVehicleOut,
  executeAdminMovementUpdate,
  executeStaffLimitedEdit,
  executeVehicleAndTeamEdit,
  executePermitVerification,
  executeRevokePermitVerification,
  executeMovePermitPendingToUnique,
  syncMovementPlateInWeeklySummaries
} from './lib/movementEntryGuard.js';
import { executeGetStats, invalidateStatsCache } from './lib/movementStats.js';
import { cleanEnvStr, resolveDatabaseName, sanitizeMongoUri } from './lib/mongoUri.js';
import {
  analyzeRetentionEligibility,
  executeRollingTwoMonthCleanup,
  restoreRetentionBackup
} from './lib/retentionPolicy.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname  = path.dirname(__filename);
const DIST_DIR   = path.join(__dirname, 'dist');

// ── Config ────────────────────────────────────────────────────────────────────
const MONGODB_URI  = sanitizeMongoUri(process.env.MONGODB_URI);          // set in .env or Render env
const DB_NAME      = resolveDatabaseName(process.env.DB_NAME, 'FleetGate');
const PORT         = parseInt(process.env.PORT || '5173', 10);
const ADMIN_EMAIL  = cleanEnvStr(process.env.ADMIN_EMAIL) || 'admin@gmail.com';
const ADMIN_PASS   = cleanEnvStr(process.env.ADMIN_PASS) || 'Admin@143';
const STAFF_GMAIL_PASS = cleanEnvStr(process.env.STAFF_OUT_PASS) || cleanEnvStr(process.env.STAFF_GMAIL_PASS) || 'Staff@123';
const STAFF_IN_PASS = cleanEnvStr(process.env.STAFF_IN_PASS) || 'Staff@321';
const AUTH_SECRET  = cleanEnvStr(process.env.AUTH_JWT_SECRET) || 'fleetgate_secure_auth_token_key_2026';

if (!MONGODB_URI) {
  console.error('❌  MONGODB_URI is not set. Please create a .env file or set the env var.');
  process.exit(1);
}

// ── MongoDB Connection ────────────────────────────────────────────────────────
let mongoClient;
let db;
let movementsCol;
let staffCol;
let weeklySummariesCol;
let teamsCol;
let lastMaintenanceTime = null;
let hasActiveUniqueIndex = false;
let activeUniqueIndexMode = 'none';
let hasLegacyMissingCompactPlate = true;
let movementIndexesSummary = [];
let dbReadyPromise = null;

async function connectDB() {
  console.log('🔗 Connecting to MongoDB Atlas...');
  mongoClient = new MongoClient(MONGODB_URI, {
    serverSelectionTimeoutMS: 10000,
    socketTimeoutMS: 45000,
    maxPoolSize: 20,
    minPoolSize: 2,
  });
  await mongoClient.connect();
  db = mongoClient.db(DB_NAME);
  movementsCol       = db.collection('movements');
  staffCol           = db.collection('staff');
  weeklySummariesCol = db.collection('weekly_summaries');
  teamsCol           = db.collection('teams');

  // Create verified non-destructive query indexes cleanly and migrate legacy global active-IN index once daily index is verified
  const initResults = await Promise.all([
    movementsCol.createIndex({ id: 1 }, { unique: true }).catch(() => {}),
    movementsCol.createIndex({ compact_plate: 1, location: 1, status: 1, exit_time: 1 }).catch(() => {}),
    movementsCol.createIndex({ location: 1, entry_time: -1 }).catch(() => {}),
    movementsCol.createIndex({ compact_plate: 1, status: 1, exit_time: 1 }).catch(() => {}),
    movementsCol.createIndex({ is_active_inside: 1, exit_time: 1, entry_time: -1 }).catch(() => {}),
    movementsCol.createIndex({ is_active_inside: 1, location: 1, entry_time: -1 }).catch(() => {}),
    movementsCol.createIndex({ client_op_id: 1 }, { sparse: true }).catch(() => {}),
    movementsCol.createIndex({ exit_op_id: 1 }, { sparse: true }).catch(() => {}),
    movementsCol.createIndex({ vehicle_number: 1 }).catch(() => {}),
    movementsCol.createIndex({ status: 1 }).catch(() => {}),
    movementsCol.createIndex({ entry_time: -1 }).catch(() => {}),
    movementsCol.createIndex({ updated_at: -1 }).catch(() => {}),
    movementsCol.createIndex({ updated_at: -1, entry_time: -1 }).catch(() => {}),
    movementsCol.createIndex({ entry_ist_date: 1, location: 1 }).catch(() => {}),
    staffCol.createIndex({ email: 1 }, { unique: true }).catch(() => {}),
    weeklySummariesCol.createIndex({ week_id: 1 }, { unique: true }).catch(() => {}),
    weeklySummariesCol.createIndex({ week_start: -1 }).catch(() => {}),
    teamsCol.createIndex({ id: 1 }, { unique: true }).catch(() => {}),
    db.collection('settings').createIndex({ key: 1 }, { unique: true }).catch(() => {}),
    movementsCol.findOne({ ...ACTIVE_INSIDE_DB_FILTER, compact_plate: { $exists: false } }, { projection: { _id: 1 } }).catch(() => null),
    ensureDailyGlobalMovementIndexes(movementsCol),
    movementsCol
      .createIndex(
        { client_op_id: 1 },
        { unique: true, partialFilterExpression: { client_op_id: { $type: 'string' } } }
      )
      .then(() => true)
      .catch(() => false),
    ensureSecurityOpsIndexes(db),
  ]);
  const legacyCheckDoc = initResults[18];
  const dailyIdxState = initResults[19] || {};
  const opUniqOk = initResults[20];
  activeUniqueIndexMode = dailyIdxState.mode || 'none';
  movementIndexesSummary = Array.isArray(dailyIdxState.indexesSummary) ? dailyIdxState.indexesSummary : [];
  hasLegacyMissingCompactPlate = Boolean(legacyCheckDoc);
  hasActiveUniqueIndex = Boolean(dailyIdxState.hasActiveUniqueIndex && opUniqOk);

  // Seed accounts & default teams in parallel to minimize startup latency
  const [legacyAdminDoc, staffGmailExists, staffExists, viewerExists, tempAdminExists, teamsCount] = await Promise.all([
    staffCol.findOne({ email: 'admin@gmail.com' }),
    staffCol.findOne({ email: 'staff@gmail.com' }),
    staffCol.findOne({ email: 'staff@fleetgate.com' }),
    staffCol.findOne({ email: 'user@gmail.com' }),
    staffCol.findOne({ email: 'temp.admin@fleetgate.com' }),
    teamsCol.estimatedDocumentCount(),
  ]);

  const seedOps = [];
  if (!legacyAdminDoc) {
    seedOps.push(
      staffCol.insertOne({
        id: 'usr_exec_management',
        name: 'Management Executive',
        full_name: 'Management Executive',
        email: ADMIN_EMAIL,
        password: hashPassword(ADMIN_PASS),
        role: 'admin',
        is_active: true,
        is_temporary_admin: false,
        created_at: new Date(),
        updated_at: new Date(),
      }).then(() => console.log(`✅ Admin (${ADMIN_EMAIL}) account seeded`))
    );
  } else if (
    legacyAdminDoc.disabled_reason ||
    legacyAdminDoc.role !== 'admin' ||
    legacyAdminDoc.is_active === false ||
    legacyAdminDoc.is_temporary_admin
  ) {
    seedOps.push(
      staffCol.updateOne(
        { email: ADMIN_EMAIL },
        {
          $set: {
            role: 'admin',
            is_active: true,
            is_temporary_admin: false,
            disabled_reason: null,
            updated_at: new Date()
          }
        }
      )
    );
  }

  if (!staffGmailExists) {
    seedOps.push(
      staffCol.insertOne({
        id: randomUUID(),
        name: 'Gate Security Staff',
        full_name: 'Gate Security Staff',
        email: 'staff@gmail.com',
        password: hashPassword(STAFF_GMAIL_PASS),
        in_staff_password: hashPassword(STAFF_IN_PASS),
        role: 'staff',
        is_active: true,
        created_at: new Date(),
      }).then(() => console.log('✅ Staff (staff@gmail.com) account seeded'))
    );
  } else {
    const staffPatch = {};
    const outNeedsHash = !staffGmailExists.password || !String(staffGmailExists.password).startsWith('fg_scrypt$') || !verifyPassword(STAFF_GMAIL_PASS, staffGmailExists.password);
    const inNeedsHash = !staffGmailExists.in_staff_password || !String(staffGmailExists.in_staff_password).startsWith('fg_scrypt$') || !verifyPassword(STAFF_IN_PASS, staffGmailExists.in_staff_password);
    if (outNeedsHash) staffPatch.password = hashPassword(STAFF_GMAIL_PASS);
    if (inNeedsHash) staffPatch.in_staff_password = hashPassword(STAFF_IN_PASS);
    if (staffGmailExists.role !== 'staff') staffPatch.role = 'staff';
    if (Object.keys(staffPatch).length > 0) {
      seedOps.push(
        staffCol.updateOne({ email: 'staff@gmail.com' }, { $set: staffPatch })
          .then(() => console.log('✅ Staff (staff@gmail.com) credentials synced'))
      );
    }
  }

  if (!staffExists) {
    seedOps.push(
      staffCol.insertOne({
        id: randomUUID(),
        name: 'Gate Security Staff',
        full_name: 'Gate Security Staff',
        email: 'staff@fleetgate.com',
        password: 'Staff@12',
        role: 'staff',
        is_active: true,
        created_at: new Date(),
      }).then(() => console.log('✅ Default Gate Security account seeded'))
    );
  } else if (staffExists.password !== 'Staff@12') {
    seedOps.push(
      staffCol.updateOne({ email: 'staff@fleetgate.com' }, { $set: { password: 'Staff@12', role: 'staff' } })
    );
  }

  if (!viewerExists) {
    seedOps.push(
      staffCol.insertOne({
        id: randomUUID(),
        name: 'Read-Only User',
        full_name: 'Read-Only User',
        email: 'user@gmail.com',
        password: 'User@12',
        role: 'user',
        is_active: true,
        created_at: new Date(),
      }).then(() => console.log('✅ Read-Only User (user@gmail.com) account seeded'))
    );
  }

  if (!tempAdminExists) {
    seedOps.push(
      staffCol.insertOne({
        id: randomUUID(),
        name: 'Delete-Only Admin',
        full_name: 'Delete-Only Admin',
        email: 'temp.admin@fleetgate.com',
        password: hashPassword(TEMP_ADMIN_INITIAL_PASSWORD),
        role: 'admin',
        is_active: true,
        is_temporary_admin: true,
        permissions_scope: 'delete_vehicles_only',
        must_change_password: false,
        duration_hours: null,
        expires_at: null,
        expired_logged: false,
        created_by: 'System',
        created_at: new Date(),
        updated_at: new Date(),
      }).then(() => console.log('✅ Permanent Delete-Only Admin (temp.admin@fleetgate.com) account seeded'))
    );
  }

  // Safely remove legacy 7-day auto-expiry from existing delegated Admin accounts without data loss or duplicates
  seedOps.push(
    staffCol.updateMany(
      {
        is_temporary_admin: true,
        $or: [
          { expired_logged: true },
          { expired_at: { $ne: null } },
          { expires_at: { $ne: null } },
          { duration_hours: { $ne: null } }
        ]
      },
      {
        $set: {
          expires_at: null,
          expired_at: null,
          expired_logged: false,
          duration_hours: null,
          updated_at: new Date()
        }
      }
    ),
    staffCol.updateMany(
      {
        is_temporary_admin: true,
        is_active: false,
        $or: [{ deactivated_at: null }, { deactivated_at: { $exists: false } }]
      },
      {
        $set: {
          is_active: true,
          expires_at: null,
          expired_at: null,
          expired_logged: false,
          duration_hours: null,
          updated_at: new Date()
        }
      }
    )
  );

  if (teamsCount === 0) {
    const initialTeams = [
      {
        id: 'team-1',
        name: 'Team 1',
        members: 'Saravanan & Muthuraj',
        is_active: true,
        created_at: new Date(),
        updated_at: new Date()
      },
      {
        id: 'team-2',
        name: 'Team 2',
        members: 'Murugan & Tamil',
        is_active: true,
        created_at: new Date(),
        updated_at: new Date()
      },
      {
        id: 'team-3',
        name: 'Team 3',
        members: 'Unassigned',
        is_active: false,
        created_at: new Date(),
        updated_at: new Date()
      },
      {
        id: 'team-4',
        name: 'Team 4',
        members: 'Unassigned',
        is_active: false,
        created_at: new Date(),
        updated_at: new Date()
      }
    ];
    seedOps.push(
      teamsCol.insertMany(initialTeams).then(() => console.log('✅ Default Teams (Team 1 to Team 4) seeded'))
    );
  }

  if (seedOps.length > 0) {
    await Promise.all(seedOps);
  }

  console.log(`✅ MongoDB connected → database: "${DB_NAME}"`);
}

// ── MIME Types ────────────────────────────────────────────────────────────────
const MIME = {
  '.html': 'text/html; charset=UTF-8',
  '.js':   'application/javascript; charset=UTF-8',
  '.css':  'text/css; charset=UTF-8',
  '.json': 'application/json; charset=UTF-8',
  '.png':  'image/png',
  '.jpg':  'image/jpeg',
  '.svg':  'image/svg+xml',
  '.ico':  'image/x-icon',
  '.woff': 'font/woff',
  '.woff2':'font/woff2',
  '.ttf':  'font/ttf',
  '.webmanifest': 'application/manifest+json',
};

// ── SSE Clients & Revision Counter ────────────────────────────────────────────
const sseClients = new Set();
let movementsRevision = Date.now();
function bumpMovementsRevision() {
  movementsRevision += 1;
}

function broadcast(event, data) {
  if (event === 'movement_update' || (event === 'SYNC' && data?.entity === 'movements')) {
    bumpMovementsRevision();
  }
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) {
    try { res.write(msg); } catch {}
  }
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function json(res, statusCode, data, extraHeaders = {}) {
  const raw = Buffer.from(JSON.stringify(data));
  const acceptEnc = String(res._reqAcceptEncoding || '');
  const useGzip = raw.length > 2048 && acceptEnc.includes('gzip');
  const payload = useGzip ? zlib.gzipSync(raw, { level: 2 }) : raw;
  const headers = {
    'Content-Type': 'application/json',
    'Content-Length': payload.length,
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type,Authorization,If-None-Match',
    'Access-Control-Expose-Headers': 'ETag',
    'Vary': 'Accept-Encoding',
    ...extraHeaders,
  };
  if (useGzip) {
    headers['Content-Encoding'] = 'gzip';
  }
  res.writeHead(statusCode, headers);
  res.end(payload);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', c => (body += c));
    req.on('end', () => {
      try { resolve(body ? JSON.parse(body) : {}); }
      catch { reject(new Error('Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

function normalizeVehicle(v) {
  return String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').trim();
}

function normalizeLocation(val) {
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

function buildLocationFilter(loc) {
  const normalized = normalizeLocation(loc);
  if (normalized === 'Site A') {
    return { $or: [{ location: 'Site A' }, { location: { $exists: false } }, { location: null }, { location: '' }] };
  }
  if (normalized === 'UNIQUE') {
    return { $or: [{ location: 'UNIQUE' }, { location: 'Site UNIQUE' }] };
  }
  return { location: normalized };
}

function isMovementActiveInside(doc) {
  if (!doc) return false;
  const exitTime = doc.exit_time || doc.out_time;
  if (exitTime !== null && exitTime !== undefined && String(exitTime).trim() !== '') {
    return false;
  }
  const status = String(doc.status || '').trim().toUpperCase();
  if (status === 'OUT' || status === 'EXITED' || status === 'COMPLETED') {
    return false;
  }
  if (doc.is_active_inside === false) {
    return false;
  }
  return status === 'IN' || status === 'INSIDE' || doc.is_active_inside === true;
}

const ACTIVE_INSIDE_DB_FILTER = {
  $and: [
    { $or: [{ exit_time: null }, { exit_time: { $exists: false } }, { exit_time: '' }] },
    { $or: [{ out_time: null }, { out_time: { $exists: false } }, { out_time: '' }] },
    { status: { $nin: ['OUT', 'out', 'exited', 'EXITED', 'COMPLETED', 'completed'] } },
    { is_active_inside: { $ne: false } },
    { $or: [{ status: { $in: ['inside', 'INSIDE', 'IN', 'in'] } }, { is_active_inside: true }] }
  ]
};

// ── IST Date & Report Helpers ─────────────────────────────────────────────────
function getISTDateStr(dateInput) {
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

function getISTDayUtcBounds(istDateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(istDateStr || '')) return null;
  const startUtc = new Date(`${istDateStr}T00:00:00.000+05:30`);
  if (isNaN(startUtc.getTime())) return null;
  const endUtc = new Date(startUtc.getTime() + 24 * 60 * 60 * 1000);
  return { startUtc, endUtc };
}

function buildActiveInsideDateFilter(istDateStr) {
  const bounds = getISTDayUtcBounds(istDateStr);
  if (!bounds) return ACTIVE_INSIDE_DB_FILTER;
  const { startUtc, endUtc } = bounds;
  return {
    $and: [
      ACTIVE_INSIDE_DB_FILTER,
      {
        $or: [
          { entry_ist_date: istDateStr },
          { entry_time: { $gte: startUtc, $lt: endUtc } },
          { entry_time: null, in_time: { $gte: startUtc, $lt: endUtc } },
          { entry_time: { $exists: false }, in_time: { $gte: startUtc, $lt: endUtc } },
          { entry_time: null, in_time: null, created_at: { $gte: startUtc, $lt: endUtc } }
        ]
      }
    ]
  };
}

async function findActiveInsideMovement(col, rawPlate, location = null, operationalDateIST = getISTDateStr(new Date())) {
  const compactPlate = normalizeVehicle(rawPlate);
  if (!compactPlate || compactPlate.length <= 2) return null;

  const targetDateIST = operationalDateIST === null ? null : (operationalDateIST || getISTDateStr(new Date()));
  const matchesOperationalDate = (doc) => {
    if (!targetDateIST) return true;
    const dStr = doc?.entry_ist_date || getISTDateStr(doc?.entry_time || doc?.in_time || doc?.created_at);
    return dStr === targetDateIST;
  };

  const activeFilter = targetDateIST ? buildActiveInsideDateFilter(targetDateIST) : ACTIVE_INSIDE_DB_FILTER;
  const normalizedLoc = location ? normalizeLocation(location) : null;
  const baseAnd = [
    activeFilter,
    { $or: [{ compact_plate: compactPlate }, { vehicle_number: compactPlate }] }
  ];
  if (normalizedLoc) {
    baseAnd.push(buildLocationFilter(normalizedLoc));
  }

  // Fast indexed lookup by compact_plate / location / operational IST date first
  const indexedMatches = await col
    .find({ $and: baseAnd })
    .sort({ entry_time: -1 })
    .limit(10)
    .toArray();
  const validIndexed = indexedMatches.find(doc => isMovementActiveInside(doc) && matchesOperationalDate(doc));
  if (validIndexed) return validIndexed;

  if (!hasLegacyMissingCompactPlate) return null;

  // Legacy fallback only when active records missing normalized compact_plate exist
  const legacyAnd = [
    activeFilter,
    { compact_plate: { $exists: false } }
  ];
  if (normalizedLoc) {
    legacyAnd.push(buildLocationFilter(normalizedLoc));
  }
  const legacyActive = await col
    .find({ $and: legacyAnd })
    .sort({ entry_time: -1 })
    .limit(50)
    .toArray();
  return (
    legacyActive.find(doc => {
      if (!isMovementActiveInside(doc) || !matchesOperationalDate(doc)) return false;
      if (normalizedLoc && normalizeLocation(doc.location) !== normalizedLoc) return false;
      return (
        normalizeVehicle(doc.plate_number) === compactPlate ||
        normalizeVehicle(doc.vehicle_number) === compactPlate
      );
    }) || null
  );
}

function formatISTDisplay(dateInput) {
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

function getISTWeekRange(dStr) {
  const [y, m, d] = String(dStr || '').split('-').map(Number);
  if (!y || !m || !d) return null;
  const utcDay = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const dow = utcDay.getUTCDay(); // 0=Sun..6=Sat
  const diffToMon = dow === 0 ? -6 : 1 - dow;
  const mon = new Date(utcDay.getTime() + diffToMon * 86400000);
  const sat = new Date(mon.getTime() + 5 * 86400000);
  const fmt = dt => `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
  const start = fmt(mon);
  const end = fmt(sat);
  return { start, end, id: `WEEK_${start}_${end}` };
}

function extractArchiveRecordsFromSummary(summaryDoc) {
  if (!summaryDoc || !Array.isArray(summaryDoc.vehicle_summaries)) return [];
  const extracted = [];
  for (const v of summaryDoc.vehicle_summaries) {
    const plate = v.plate_number || v.compact || '';
    const compact = normalizeVehicle(v.compact || plate);
    for (const r of (v.records || [])) {
      const entryIso = r.entry_time || r.in_time;
      if (!entryIso) continue;
      extracted.push({
        id: r.id || `arch_${compact}_${new Date(entryIso).getTime()}`,
        plate_number: r.plate_number || plate,
        vehicle_number: r.plate_number || plate,
        compact_plate: compact,
        location: normalizeLocation(r.location),
        entry_time: entryIso,
        in_time: entryIso,
        exit_time: r.exit_time || r.out_time || null,
        out_time: r.exit_time || r.out_time || null,
        status: r.exit_time || r.out_time ? 'exited' : (r.status || 'exited'),
        is_active_inside: Boolean(r.is_active_inside && !(r.exit_time || r.out_time)),
        team: r.team || 'Team 1',
        team_name: r.team_name || r.team || 'Team 1',
        wheel_type: r.wheel_type || r.vehicle_type || '12 Wheel',
        vehicle_type: r.vehicle_type || r.wheel_type || '12 Wheel Tipper',
        staff_name: r.staff_name || 'Gate Staff',
        remarks: r.remarks || '',
        exit_remarks: r.exit_remarks || ''
      });
    }
  }
  return extracted;
}

function deduplicateArchivePool(movementsList) {
  const seen = new Set();
  const out = [];
  for (const m of (movementsList || [])) {
    const rawIn = m.entry_time || m.in_time || m.created_at;
    const ms = rawIn ? new Date(rawIn).getTime() : NaN;
    const compact = normalizeVehicle(m.compact_plate || m.plate_number || m.vehicle_number || '');
    const key = compact && !isNaN(ms) ? `${compact}:${ms}` : m.id;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(m);
  }
  return out;
}

function computeWeeklySummaryData(weekStartStr, weekEndStr, rawMovements) {
  const weekMovements = (rawMovements || []).filter(m => {
    const dStr = getISTDateStr(m.entry_time || m.in_time || m.created_at);
    return dStr && dStr >= weekStartStr && dStr <= weekEndStr;
  });

  // 7 Days breakdown
  const dailyBreakdown = [];
  const [sy, sm, sd] = String(weekStartStr).split('-').map(Number);
  const [ey, em, ed] = String(weekEndStr).split('-').map(Number);
  const startUtcMs = Date.UTC(sy, sm - 1, sd, 12, 0, 0);
  const endUtcMs = Date.UTC(ey, em - 1, ed, 12, 0, 0);
  const spanDays = Math.min(7, Math.max(1, Math.round((endUtcMs - startUtcMs) / 86400000) + 1));

  for (let i = 0; i < spanDays; i++) {
    const curUtc = new Date(startUtcMs + i * 86400000);
    const curStr = `${curUtc.getUTCFullYear()}-${String(curUtc.getUTCMonth() + 1).padStart(2, '0')}-${String(curUtc.getUTCDate()).padStart(2, '0')}`;
    const dayName = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(`${curStr}T12:00:00+05:30`));

    const dayMovs = weekMovements.filter(m => getISTDateStr(m.entry_time || m.in_time || m.created_at) === curStr);
    const vMap = {};
    let totalIn = 0;
    let totalOut = 0;
    let pendingOut = 0;

    dayMovs.forEach(m => {
      totalIn++;
      const hasExited = (m.exit_time || m.out_time) && m.status !== 'inside' && m.status !== 'IN' && !m.is_active_inside;
      if (hasExited) totalOut++;
      else pendingOut++;

      const norm = normalizeVehicle(m.plate_number || m.vehicle_number || '');
      if (norm) vMap[norm] = (vMap[norm] || 0) + 1;
    });

    let t1 = 0, t2 = 0, t3 = 0, t4 = 0, t5 = 0;
    Object.values(vMap).forEach(cnt => {
      if (cnt === 1) t1++;
      else if (cnt === 2) t2++;
      else if (cnt === 3) t3++;
      else if (cnt === 4) t4++;
      else if (cnt >= 5) t5++;
    });

    dailyBreakdown.push({
      date: curStr,
      dayName,
      displayDate: formatISTDisplay(`${curStr}T00:00:00+05:30`),
      uniqueVehicles: Object.keys(vMap).length,
      totalTrips: dayMovs.length,
      totalIn,
      totalOut,
      pendingOut,
      tripCategories: { trips1: t1, trips2: t2, trips3: t3, trips4: t4, trips5Plus: t5 }
    });
  }

  // Vehicle-wise weekly breakdown preserving rich record fields for Daily Reports & PDFs
  const vehicleMap = {};
  weekMovements.forEach(m => {
    const rawPlate = m.plate_number || m.vehicle_number || '';
    const norm = normalizeVehicle(rawPlate);
    if (!norm) return;
    if (!vehicleMap[norm]) {
      vehicleMap[norm] = {
        plate_number: rawPlate.trim() || norm,
        compact: norm,
        total_trips: 0,
        day_counts: {},
        records: []
      };
    }
    const dStr = getISTDateStr(m.entry_time || m.in_time || m.created_at);
    const hasExited = (m.exit_time || m.out_time) && m.status !== 'inside' && m.status !== 'IN' && !m.is_active_inside;
    vehicleMap[norm].day_counts[dStr] = (vehicleMap[norm].day_counts[dStr] || 0) + 1;
    vehicleMap[norm].total_trips++;
    vehicleMap[norm].records.push({
      id: m.id || '',
      plate_number: rawPlate.trim() || norm,
      compact_plate: norm,
      location: normalizeLocation(m.location),
      entry_time: m.entry_time ? new Date(m.entry_time).toISOString() : null,
      exit_time: m.exit_time ? new Date(m.exit_time).toISOString() : null,
      status: hasExited ? 'exited' : 'inside',
      is_active_inside: !hasExited,
      team: m.team || 'Team 1',
      team_name: m.team_name || m.team || 'Team 1',
      wheel_type: m.wheel_type || m.vehicle_type || '12 Wheel',
      vehicle_type: m.vehicle_type || m.wheel_type || '12 Wheel Tipper',
      staff_name: m.staff_name || m.created_by || 'Gate Staff',
      remarks: m.remarks || m.entry_notes || '',
      exit_remarks: m.exit_remarks || m.exit_notes || ''
    });
  });

  const vehicleSummaries = Object.values(vehicleMap).sort((a, b) => b.total_trips - a.total_trips);

  let trips1 = 0, trips2 = 0, trips3 = 0, trips4 = 0, trips5Plus = 0;
  vehicleSummaries.forEach(v => {
    if (v.total_trips === 1) trips1++;
    else if (v.total_trips === 2) trips2++;
    else if (v.total_trips === 3) trips3++;
    else if (v.total_trips === 4) trips4++;
    else if (v.total_trips >= 5) trips5Plus++;
  });

  const siteCounts = {};
  weekMovements.forEach(m => {
    const loc = normalizeLocation(m.location);
    siteCounts[loc] = (siteCounts[loc] || 0) + 1;
  });

  return {
    week_id: `WEEK_${weekStartStr}_${weekEndStr}`,
    week_start: weekStartStr,
    week_end: weekEndStr,
    display_start: formatISTDisplay(`${weekStartStr}T00:00:00+05:30`),
    display_end: formatISTDisplay(`${weekEndStr}T00:00:00+05:30`),
    total_unique_vehicles: vehicleSummaries.length,
    total_trips: weekMovements.length,
    site_counts: siteCounts,
    trip_categories: { trips1, trips2, trips3, trips4, trips5Plus },
    daily_breakdown: dailyBreakdown,
    vehicle_summaries: vehicleSummaries,
    archived_at: new Date().toISOString()
  };
}

// ── Automated Non-Destructive Weekly Archival (ZERO DATA LOSS: never deletes old records) ───────
async function runWeeklyMaintenance() {
  try {
    lastMaintenanceTime = new Date().toISOString();
    console.log(`[Maintenance] Generating non-destructive weekly summaries at ${lastMaintenanceTime}...`);

    const now = new Date();
    const todayIST = getISTDateStr(now);
    const allMovements = await movementsCol.find({}).toArray();

    // Group movements by closed Monday-Saturday IST operational week
    const weeksToArchive = new Map();
    for (const m of allMovements) {
      const dStr = getISTDateStr(m.entry_time || m.in_time || m.created_at);
      if (!dStr) continue;
      const range = getISTWeekRange(dStr);
      if (!range) continue;

      if (range.end < todayIST && dStr >= range.start && dStr <= range.end && !weeksToArchive.has(range.id)) {
        weeksToArchive.set(range.id, range);
      }
    }

    let archivedCount = 0;
    const verifiedArchivedWeeks = new Set();
    for (const [weekId, range] of weeksToArchive.entries()) {
      const existing = await weeklySummariesCol.findOne({ week_id: weekId });
      const liveInWeek = allMovements.filter(m => {
        const dStr = getISTDateStr(m.entry_time || m.in_time || m.created_at);
        return dStr && dStr >= range.start && dStr <= range.end;
      });
      const existingRecs = extractArchiveRecordsFromSummary(existing);
      const combined = deduplicateArchivePool([...liveInWeek, ...existingRecs]);
      const summary = computeWeeklySummaryData(range.start, range.end, combined);

      if (summary.total_trips > 0) {
        const shouldSave =
          !existing ||
          summary.total_trips !== existing.total_trips ||
          !existing.site_counts ||
          !existing.vehicle_summaries?.[0]?.records?.[0]?.plate_number;
        if (shouldSave) {
          await weeklySummariesCol.updateOne(
            { week_id: weekId },
            { $set: summary },
            { upsert: true }
          );
          archivedCount++;
        }

        const verified = await weeklySummariesCol.findOne(
          { week_id: weekId },
          { projection: { week_id: 1, total_trips: 1, daily_breakdown: 1 } }
        );
        if (verified && verified.total_trips >= summary.total_trips && Array.isArray(verified.daily_breakdown) && verified.daily_breakdown.length > 0) {
          verifiedArchivedWeeks.add(weekId);
        }
      }
    }

    console.log(`[Maintenance] Complete. Archived/updated ${archivedCount} weeks (${verifiedArchivedWeeks.size} verified). Preserved all ${allMovements.length} movement records (0 deleted).`);

    return {
      success: true,
      archivedWeeksCount: archivedCount,
      verifiedWeeksCount: verifiedArchivedWeeks.size,
      deletedCount: 0,
      preservedMovementsCount: allMovements.length,
      lastMaintenanceTime
    };
  } catch (err) {
    console.error('[Maintenance] Weekly maintenance error:', err);
    return { success: false, error: err.message };
  }
}

function toIsoFast(val) {
  if (!val) return null;
  if (val instanceof Date) return isNaN(val.getTime()) ? null : val.toISOString();
  if (typeof val === 'string' && val.endsWith('Z') && val.length >= 20 && val.length <= 27) return val;
  const d = new Date(val);
  return isNaN(d.getTime()) ? null : d.toISOString();
}

function serializeDoc(doc) {
  if (!doc) return null;
  const { _id, ...rest } = doc;
  const entryIso = toIsoFast(rest.entry_time || rest.in_time);
  const exitIso = toIsoFast(rest.exit_time || rest.out_time);
  const isInside = isMovementActiveInside(rest);
  const rawPlate = rest.plate_number || rest.vehicle_number || '';
  return {
    ...rest,
    _id: _id?.toString(),
    entry_time: entryIso,
    in_time: entryIso,
    exit_time: exitIso,
    out_time: exitIso,
    plate_number: rawPlate,
    vehicle_number: rawPlate,
    location: normalizeLocation(rest.location),
    is_active_inside: Boolean(isInside),
    status: isInside ? 'inside' : 'exited',
  };
}

function serializeTeamDoc(doc) {
  if (!doc) return null;
  const { _id, ...rest } = doc;
  return {
    ...rest,
    _id: _id?.toString(),
    id: rest.id || _id?.toString(),
    name: rest.name || '',
    members: rest.members || '',
    is_active: rest.is_active !== false,
    created_at: rest.created_at ? new Date(rest.created_at).toISOString() : new Date().toISOString(),
    updated_at: rest.updated_at ? new Date(rest.updated_at).toISOString() : new Date().toISOString()
  };
}

// ── Route Handler ─────────────────────────────────────────────────────────────
async function handleAPI(req, res) {
  const url    = new URL(req.url, `http://localhost`);
  const path_  = url.pathname;
  const method = req.method;

  // ── CORS preflight
  if (method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type,Authorization,If-None-Match',
      'Access-Control-Expose-Headers': 'ETag',
    });
    return res.end();
  }

  if (dbReadyPromise) {
    await dbReadyPromise;
  }

  // ── Health
  if (path_ === '/api/health' && method === 'GET') {
    const count = await movementsCol.estimatedDocumentCount();
    return json(res, 200, {
      status: 'ok',
      service: 'FleetGate MongoDB Edition',
      db: DB_NAME,
      movements_count: count,
      active_unique_index: activeUniqueIndexMode,
      movements_indexes: movementIndexesSummary,
      server_time: new Date().toISOString(),
    });
  }

  // ── SSE Events
  if (path_ === '/api/events' && method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
      'Access-Control-Allow-Origin': '*',
      'X-Accel-Buffering': 'no',
    });
    res.write(`event: connected\ndata: {"ts":"${new Date().toISOString()}"}\n\n`);
    sseClients.add(res);
    const hb = setInterval(() => {
      try { res.write(': heartbeat\n\n'); } catch {}
    }, 25000);
    req.on('close', () => { sseClients.delete(res); clearInterval(hb); });
    return;
  }

  // ── Auth Login
  if (path_ === '/api/auth/login' && method === 'POST') {
    const { email, password } = await readBody(req);
    const cleanEmail = email?.toLowerCase?.().trim();
    const cleanPass = password?.trim();

    // Primary Permanent Admin login (admin@gmail.com -> Executive Management Dashboard & Admin Console)
    if (cleanEmail === ADMIN_EMAIL) {
      let adminUser = await staffCol.findOne({ email: ADMIN_EMAIL });
      const passValid =
        cleanPass === ADMIN_PASS ||
        (adminUser && verifyPassword(cleanPass, adminUser.password));
      if (!passValid) {
        return json(res, 401, { success: false, error: 'Invalid email or password' });
      }
      if (adminUser && adminUser.disabled_reason) {
        await staffCol.updateOne(
          { email: ADMIN_EMAIL },
          { $set: { is_active: true, role: 'admin', is_temporary_admin: false, disabled_reason: null, updated_at: new Date() } }
        ).catch(() => {});
        adminUser.is_active = true;
        adminUser.role = 'admin';
        adminUser.is_temporary_admin = false;
      }
      if (adminUser && adminUser.is_active === false) {
        return json(res, 403, { success: false, code: 'ACCOUNT_DEACTIVATED', error: 'Account is deactivated. Please contact your Administrator.' });
      }
      const loginNow = new Date();
      if (!adminUser) {
        adminUser = {
          id: 'usr_exec_management',
          name: 'Management Executive',
          full_name: 'Management Executive',
          email: ADMIN_EMAIL,
          password: hashPassword(ADMIN_PASS),
          role: 'admin',
          is_active: true,
          is_temporary_admin: false,
          created_at: loginNow,
          last_login_at: loginNow,
          last_activity_at: loginNow
        };
        await staffCol.insertOne(adminUser).catch(() => {});
      } else {
        await staffCol.updateOne(
          { id: adminUser.id },
          { $set: { last_login_at: loginNow, last_activity_at: loginNow } }
        ).catch(() => {});
      }
      const safeUser = serializeStaffDoc({
        ...adminUser,
        role: 'admin',
        is_temporary_admin: false,
        dashboard_scope: 'executive',
        last_login_at: loginNow,
        last_activity_at: loginNow
      });
      const token = signAuthToken({ ...safeUser, dashboard_scope: 'executive' }, AUTH_SECRET);
      return json(res, 200, { success: true, user: safeUser, token });
    }

    // Operations Staff login (staff@gmail.com -> Separate IN Staff [Staff@321] & OUT Staff [Staff@123] modes)
    if (cleanEmail === 'staff@gmail.com') {
      const dbStaffUser = await staffCol.findOne({ email: 'staff@gmail.com' });
      if (dbStaffUser && dbStaffUser.is_active === false) {
        return json(res, 403, { success: false, code: 'ACCOUNT_DEACTIVATED', error: 'Account is deactivated. Please contact your Administrator.' });
      }

      const isInStaffMatch = cleanPass === STAFF_IN_PASS || Boolean(dbStaffUser?.in_staff_password && verifyPassword(cleanPass, dbStaffUser.in_staff_password));
      const isOutStaffMatch = !isInStaffMatch && (cleanPass === STAFF_GMAIL_PASS || Boolean(dbStaffUser?.password && verifyPassword(cleanPass, dbStaffUser.password)));

      if (isInStaffMatch || isOutStaffMatch) {
        let user = dbStaffUser;
        if (!user) {
          user = { id: 'usr_staff_gate', name: 'Gate Security Staff', full_name: 'Gate Security Staff', email: 'staff@gmail.com', role: 'staff', is_active: true };
        } else {
          user.role = 'staff';
          user.is_active = true;
        }
        const staffMode = isInStaffMatch ? 'in' : 'out';
        const authMode = isInStaffMatch ? 'staff_in' : 'staff_out';
        const permissionsScope = isInStaffMatch ? 'staff_in_only' : 'staff_out_only';
        const allowedSections = isInStaffMatch ? ['in'] : ['in', 'out'];

        const staffLoginSet = { role: 'staff', is_active: true, last_login_at: new Date() };
        if (!dbStaffUser?.password || !String(dbStaffUser.password).startsWith('fg_scrypt$')) {
          staffLoginSet.password = hashPassword(STAFF_GMAIL_PASS);
        }
        if (!dbStaffUser?.in_staff_password || !String(dbStaffUser.in_staff_password).startsWith('fg_scrypt$')) {
          staffLoginSet.in_staff_password = hashPassword(STAFF_IN_PASS);
        }
        await staffCol.updateOne(
          { email: 'staff@gmail.com' },
          { $set: staffLoginSet }
        ).catch(() => {});

        const safeUser = serializeStaffDoc({
          ...user,
          staff_mode: staffMode,
          auth_mode: authMode,
          permissions_scope: permissionsScope,
          allowed_sections: allowedSections,
          dashboard_scope: 'operations'
        });
        const token = signAuthToken(
          { ...safeUser, auth_mode: authMode, staff_mode: staffMode, permissions_scope: permissionsScope, dashboard_scope: 'operations' },
          AUTH_SECRET
        );
        return json(res, 200, { success: true, user: safeUser, token });
      }

      return json(res, 401, { success: false, error: 'Invalid email or password' });
    }

    let user = await staffCol.findOne({ email: cleanEmail });
    if (!user) {
      if (cleanEmail === 'staff@fleetgate.com' && cleanPass === 'Staff@12') {
        user = { id: 'usr_staff_gate', name: 'Gate Security Staff', full_name: 'Gate Security Staff', email: 'staff@fleetgate.com', role: 'staff', is_active: true };
      } else {
        return json(res, 401, { success: false, error: 'Invalid email or password' });
      }
    } else if (!verifyPassword(cleanPass, user.password)) {
      if (cleanEmail === 'staff@fleetgate.com' && cleanPass === 'Staff@12') {
        user.role = 'staff';
      } else {
        return json(res, 401, { success: false, error: 'Invalid email or password' });
      }
    }

    if (!user) {
      return json(res, 401, { success: false, error: 'Invalid email or password' });
    }
    if (user.is_temporary_admin) {
      user = await normalizePermanentAdminIfAutoExpired({ staffCol, userDoc: user });
    }
    if (user.is_active === false) {
      return json(res, 403, { success: false, code: 'ACCOUNT_DEACTIVATED', error: 'Account is deactivated. Please contact your Administrator.' });
    }

    const loginNow = new Date();
    if (user.id) {
      await staffCol.updateOne(
        { id: user.id },
        { $set: { last_login_at: loginNow, last_activity_at: loginNow } }
      ).catch(() => {});
    }
    if (user.is_temporary_admin) {
      await recordServerAuditLog(db, {
        timestamp: loginNow,
        actor: `${user.full_name || user.name || 'Delete-Only Admin'} (${user.email})`,
        actor_email: user.email,
        action: 'TEMP_ADMIN_LOGIN',
        target: user.email,
        details: `Delete-Only Admin signed in (permanent access until manually revoked).`,
        severity: 'info'
      });
    }

    const safeUser = serializeStaffDoc({ ...user, last_login_at: loginNow, last_activity_at: loginNow });
    const token = signAuthToken(safeUser, AUTH_SECRET);
    return json(res, 200, {
      success: true,
      user: safeUser,
      token,
      mustChangePassword: Boolean(safeUser.must_change_password)
    });
  }

  // ── Auth Verify Session (Live DB check including 168h Temp Admin expiration)
  if (path_ === '/api/auth/verify' && (method === 'GET' || method === 'POST')) {
    const authRes = await authenticateRequest({ req, url, db, staffCol, authSecret: AUTH_SECRET, adminEmail: ADMIN_EMAIL, normalizeLocation });
    if (!authRes.ok) {
      return json(res, authRes.statusCode, { success: false, code: authRes.code, error: authRes.error });
    }
    return json(res, 200, { success: true, user: authRes.user });
  }

  // ── Enforce Mandatory Authentication on all Private Endpoints (Live DB + 168h Expiration Check)
  const authRes = await authenticateRequest({ req, url, db, staffCol, authSecret: AUTH_SECRET, adminEmail: ADMIN_EMAIL, normalizeLocation });
  if (!authRes.ok) {
    return json(res, authRes.statusCode, { success: false, code: authRes.code, error: authRes.error });
  }
  const authUser = authRes.user;

  // ── Change Password (used for mandatory first-login change on Temporary Admin)
  if (path_ === '/api/auth/change-password' && method === 'POST') {
    const body = await readBody(req);
    const result = await handleChangePassword({ db, staffCol, authUser, body, authSecret: AUTH_SECRET });
    return json(res, result.statusCode, result.payload);
  }

  // ── Global Force Logout across all FleetGate applications (Permanent Admin only)
  if (path_ === '/api/auth/logout-all' && method === 'POST') {
    if (authUser.role !== 'admin' || authUser.is_temporary_admin) {
      return json(res, 403, { success: false, error: 'Forbidden: Only permanent Administrator privileges can perform this action.' });
    }
    const body = await readBody(req).catch(() => ({}));
    const result = await revokeAllSessions({
      db,
      authUser,
      reason: body?.reason ? String(body.reason).slice(0, 200) : undefined
    });
    if (result.statusCode === 200) {
      broadcast('SESSION_REVOKED', { revoked_before_ms: result.payload.revoked_before_ms });
    }
    return json(res, result.statusCode, result.payload);
  }

  // ── Enforce mandatory password change before any operational API calls
  if (authUser.must_change_password) {
    return json(res, 403, {
      success: false,
      code: 'PASSWORD_CHANGE_REQUIRED',
      error: 'Password change required on first login before accessing FleetGate.'
    });
  }

  const requireAdmin = () => {
    if (authUser.role !== 'admin') {
      json(res, 403, { success: false, error: 'Forbidden: Administrator privileges required.' });
      return false;
    }
    return true;
  };

  const requirePermanentAdmin = () => {
    if (authUser.role !== 'admin' || authUser.is_temporary_admin) {
      json(res, 403, { success: false, error: 'Forbidden: Only permanent Administrator privileges can perform this action.' });
      return false;
    }
    return true;
  };

  if (authUser.role === 'user' && method !== 'GET') {
    return json(res, 403, {
      success: false,
      code: 'READ_ONLY_USER',
      error: 'Forbidden: Read-only User accounts cannot create, modify, or delete records.'
    });
  }

  const isPermitAllowedRoute =
    (path_ === '/api/auth/verify' && (method === 'GET' || method === 'POST')) ||
    (path_ === '/api/auth/change-password' && method === 'POST') ||
    (path_ === '/api/operations/access' && method === 'GET') ||
    (path_ === '/api/movements' && method === 'GET') ||
    (path_ === '/api/movements/check-inside' && method === 'GET') ||
    (path_ === '/api/teams' && method === 'GET') ||
    (path_ === '/api/states' && method === 'GET') ||
    (path_ === '/api/settings/permit-access' && method === 'GET') ||
    (path_.startsWith('/api/movements/') && path_.endsWith('/permit-verify') && (method === 'PATCH' || method === 'PUT')) ||
    (path_.startsWith('/api/movements/') && path_.endsWith('/vehicle-team') && (method === 'PATCH' || method === 'PUT')) ||
    (path_.startsWith('/api/movements/') && path_.endsWith('/team') && (method === 'PATCH' || method === 'PUT'));

  if (authUser.role === 'permit' && !isPermitAllowedRoute) {
    return json(res, 403, {
      success: false,
      code: 'PERMIT_VERIFY_ONLY',
      error: 'Forbidden: Permit Team accounts can only access Permit / Team Verification.'
    });
  }

  // ── Separate Operations Dashboard Access & Section Guard (Staff IN/OUT + Permit Verify only)
  if (path_ === '/api/operations/access' && method === 'GET') {
    if (authUser.role === 'staff' && !authUser.is_temporary_admin) {
      const allowedSections = authUser.staff_mode === 'in'
        ? ['in']
        : ['in', 'out'];
      return json(res, 200, {
        success: true,
        authorized: true,
        dashboard: 'operations',
        role: 'staff',
        ...(authUser.staff_mode ? { staff_mode: authUser.staff_mode } : {}),
        allowedSections
      });
    }
    if (authUser.role === 'permit' && !authUser.is_temporary_admin) {
      return json(res, 200, {
        success: true,
        authorized: true,
        dashboard: 'operations',
        role: 'permit',
        allowedSections: ['permit']
      });
    }
    return json(res, 403, {
      success: false,
      authorized: false,
      code: 'OPERATIONS_DASHBOARD_FORBIDDEN',
      error: 'Forbidden: Only authorized Operations Staff and Permit Team accounts can access the Operations Dashboard.'
    });
  }

  // ── Separate Executive Management Dashboard Access Guard (Permanent Admin / Management only)
  if (path_ === '/api/executive/access' && method === 'GET') {
    if (authUser.role === 'admin' && !authUser.is_temporary_admin) {
      return json(res, 200, {
        success: true,
        authorized: true,
        dashboard: 'executive',
        role: 'admin',
        sections: ['operations', 'throughput', 'hourly_comparison', 'daily_reports_audit']
      });
    }
    return json(res, 403, {
      success: false,
      authorized: false,
      code: 'EXECUTIVE_DASHBOARD_FORBIDDEN',
      error: 'Forbidden: Only authorized Management/Admin accounts can access the Executive Management Dashboard.'
    });
  }

  const isTempAdminVehicleDeleteRoute =
    (path_ === '/api/movements/batch-delete' && method === 'POST') ||
    (path_.startsWith('/api/movements/') && !path_.startsWith('/api/movements/deleted') && method === 'DELETE');

  const isTempAdminMoveUniqueRoute =
    /^\/api\/movements\/[^/]+\/move-to-unique$/.test(path_) && (method === 'POST' || method === 'PATCH' || method === 'PUT');

  const isTempAdminVehicleTeamRoute =
    (/^\/api\/movements\/[^/]+\/vehicle-team$/.test(path_) && (method === 'PATCH' || method === 'PUT')) ||
    (/^\/api\/movements\/[^/]+\/team$/.test(path_) && (method === 'PATCH' || method === 'PUT')) ||
    (/^\/api\/movements\/[^/]+$/.test(path_) && method === 'PUT');

  if (authUser.is_temporary_admin && method !== 'GET' && !isTempAdminVehicleDeleteRoute && !isTempAdminMoveUniqueRoute && !isTempAdminVehicleTeamRoute) {
    return json(res, 403, {
      success: false,
      code: 'TEMP_ADMIN_DELETE_ONLY',
      error: 'Forbidden: Temporary Admin access is restricted to deleting vehicle movements, editing Vehicle Number/Duty Team, and moving Permit-Pending vehicles to UNIQUE.'
    });
  }

  // ── Staff & User List (Permanent Admin only — returns live list from MongoDB Atlas without password hash)
  if (path_ === '/api/staff' && method === 'GET') {
    if (!requirePermanentAdmin()) return;
    const now = new Date();
    const staff = await staffCol.find({}, { projection: { password: 0 } }).sort({ created_at: -1 }).toArray();
    const normalizedStaff = await Promise.all(
      staff.map((s) => (s.is_temporary_admin ? normalizePermanentAdminIfAutoExpired({ staffCol, userDoc: s, now }) : s))
    );
    return json(res, 200, {
      success: true,
      staff: normalizedStaff.map(serializeStaffDoc),
    });
  }

  // ── Create Permanent Delete-Only Admin (Full Admin only)
  if (path_ === '/api/staff/temp-admin' && method === 'POST') {
    if (!requirePermanentAdmin()) return;
    const body = await readBody(req);
    const result = await handleCreateTempAdmin({ db, staffCol, authUser, body, randomUUIDFn: randomUUID });
    if (result.statusCode === 201 && result.payload?.member) {
      broadcast('staff_update', { type: 'add', staff: result.payload.member });
      broadcast('SYNC', { entity: 'staff' });
    }
    return json(res, result.statusCode, result.payload);
  }

  // ── Deactivate Delete-Only Admin (Full Admin only)
  const tempDeactivateMatch = path_.match(/^\/api\/staff\/([^/]+)\/deactivate$/);
  if (tempDeactivateMatch && method === 'POST') {
    if (!requirePermanentAdmin()) return;
    const id = decodeURIComponent(tempDeactivateMatch[1]);
    const result = await handleDeactivateTempAdmin({ db, staffCol, authUser, id });
    if (result.statusCode === 200 && result.payload?.member) {
      broadcast('staff_update', { type: 'update', staff: result.payload.member });
      broadcast('SYNC', { entity: 'staff' });
    }
    return json(res, result.statusCode, result.payload);
  }

  // ── Add Staff / User Member (Admin only)
  if (path_ === '/api/staff' && method === 'POST') {
    if (!requireAdmin()) return;
    const body = await readBody(req);
    const name = (body.fullName || body.full_name || body.name || '').trim();
    const email = (body.email || '').toLowerCase().trim();
    const role = normalizeUserRole(body.role);
    const rawPwd = (body.password || '').trim();
    const password = rawPwd || (role === 'permit' ? 'permit@123' : (role === 'staff' ? STAFF_GMAIL_PASS : 'User@123'));
    const is_active = body.isActive !== undefined ? Boolean(body.isActive) : (body.is_active !== undefined ? Boolean(body.is_active) : true);
    const can_verify_permit = role === 'permit' || role === 'admin' ? true : Boolean(body.can_verify_permit ?? body.canVerifyPermit);
    const allowedSites = sanitizeAllowedSites(body.allowed_sites ?? body.allowedSites, body.assigned_site ?? body.assignedSite, normalizeLocation);

    if (!name || !email) {
      return json(res, 400, { success: false, error: 'Full name and email are required' });
    }
    if (role === 'admin' && authUser.is_temporary_admin) {
      return json(res, 403, { success: false, error: 'Forbidden: Temporary Admin cannot create Administrator accounts.' });
    }

    const existing = await staffCol.findOne({ email });
    if (existing) {
      return json(res, 409, { success: false, error: 'An account with this email already exists' });
    }

    const member = {
      id: randomUUID(),
      name,
      full_name: name,
      email,
      password: hashPassword(password),
      role,
      is_active,
      is_temporary_admin: false,
      can_verify_permit,
      allowed_sites: allowedSites,
      assigned_site: allowedSites && allowedSites.length === 1 ? allowedSites[0] : null,
      created_by: authUser.name || authUser.email || 'Admin',
      created_at: new Date(),
      updated_at: new Date(),
    };

    await staffCol.insertOne(member);
    const safe = serializeStaffDoc(member);
    await recordServerAuditLog(db, {
      timestamp: new Date(),
      actor: `${authUser.name || 'Admin'} (${authUser.email || 'admin'})`,
      actor_email: authUser.email || '',
      action: role === 'user' ? 'USER_ACCOUNT_CREATED' : 'STAFF_ACCOUNT_CREATED',
      target: `${name} (${email})`,
      details: `Created ${role.toUpperCase()} account (${email}) with site access: ${allowedSites ? allowedSites.join(', ') : 'All Sites'}.`,
      severity: 'info'
    });
    broadcast('staff_update', { type: 'add', staff: safe });
    broadcast('SYNC', { entity: 'staff' });
    return json(res, 201, { success: true, member: safe });
  }

  // ── Update Staff / User Member (PUT - Admin only — atomic single update)
  if (path_.startsWith('/api/staff/') && method === 'PUT') {
    if (!requireAdmin()) return;
    const id = decodeURIComponent(path_.split('/')[3] || '');
    const body = await readBody(req);
    const target = await staffCol.findOne({ id });
    if (!target) {
      return json(res, 404, { success: false, error: 'Account not found' });
    }

    if (authUser.is_temporary_admin) {
      if (target.id === authUser.id) {
        return json(res, 403, { success: false, error: 'Forbidden: Temporary Admin cannot modify their own account, role, or expiration.' });
      }
      if (isPermanentAdminUser(target, ADMIN_EMAIL) || target.is_temporary_admin || normalizeUserRole(target.role) === 'admin') {
        return json(res, 403, { success: false, error: 'Forbidden: Temporary Admin cannot modify Administrator accounts.' });
      }
      if (body.role && normalizeUserRole(body.role) === 'admin') {
        return json(res, 403, { success: false, error: 'Forbidden: Temporary Admin cannot elevate accounts to Admin.' });
      }
    }

    const updateData = { updated_at: new Date() };
    const name = (body.fullName || body.full_name || body.name || '').trim();
    if (name) {
      updateData.name = name;
      updateData.full_name = name;
    }
    if (body.email && !target.is_temporary_admin && target.email !== ADMIN_EMAIL) {
      const email = body.email.toLowerCase().trim();
      const duplicate = await staffCol.findOne({ email, id: { $ne: id } }, { projection: { id: 1 } });
      if (duplicate) {
        return json(res, 409, { success: false, error: 'Email already in use by another account' });
      }
      updateData.email = email;
    }
    if (body.password && body.password.trim()) {
      updateData.password = hashPassword(body.password.trim());
    }
    if (body.in_staff_password && body.in_staff_password.trim() && target.email === 'staff@gmail.com') {
      updateData.in_staff_password = hashPassword(body.in_staff_password.trim());
    }
    if (body.role) {
      if (target.email === 'staff@gmail.com' || target.email === ADMIN_EMAIL) {
        return json(res, 403, { success: false, error: 'Role modification is prohibited for this primary account.' });
      }
      const nextRole = normalizeUserRole(body.role);
      updateData.role = nextRole;
      if (target.is_temporary_admin && nextRole !== 'admin') {
        updateData.is_temporary_admin = false;
        updateData.permissions_scope = nextRole === 'permit' ? 'permit_verification_only' : null;
      }
    }
    if (body.can_verify_permit !== undefined || body.canVerifyPermit !== undefined) {
      const nextRole = updateData.role || normalizeUserRole(target.role);
      updateData.can_verify_permit = nextRole === 'permit' || nextRole === 'admin'
        ? true
        : Boolean(body.can_verify_permit ?? body.canVerifyPermit);
    }
    if (body.isActive !== undefined || body.is_active !== undefined) {
      const nextActive = body.isActive !== undefined ? Boolean(body.isActive) : Boolean(body.is_active);
      if (target.email === ADMIN_EMAIL && !nextActive) {
        return json(res, 403, { success: false, error: 'Cannot deactivate primary permanent Admin account.' });
      }
      if (target.is_temporary_admin) {
        if (authUser.is_temporary_admin) {
          return json(res, 403, { success: false, error: 'Only a full Admin can activate or deactivate this Admin account.' });
        }
        if (nextActive) {
          updateData.deactivated_at = null;
          updateData.deactivated_by = null;
          updateData.expires_at = null;
          updateData.expired_at = null;
          updateData.expired_logged = false;
          updateData.duration_hours = null;
        } else {
          updateData.deactivated_at = new Date();
          updateData.deactivated_by = authUser.email || authUser.name || 'Admin';
        }
      }
      updateData.is_active = nextActive;
    }
    if (body.allowed_sites !== undefined || body.allowedSites !== undefined || body.assigned_site !== undefined || body.assignedSite !== undefined) {
      const nextSites = sanitizeAllowedSites(body.allowed_sites ?? body.allowedSites, body.assigned_site ?? body.assignedSite, normalizeLocation);
      updateData.allowed_sites = nextSites;
      updateData.assigned_site = nextSites && nextSites.length === 1 ? nextSites[0] : null;
    }

    const updatedRes = await staffCol.findOneAndUpdate(
      { id },
      { $set: updateData },
      { returnDocument: 'after', projection: { password: 0 } }
    );
    const updated = updatedRes?.value ?? updatedRes;
    if (!updated) {
      return json(res, 404, { success: false, error: 'Account not found' });
    }
    const safe = serializeStaffDoc(updated);
    await recordServerAuditLog(db, {
      timestamp: new Date(),
      actor: `${authUser.name || 'Admin'} (${authUser.email || 'admin'})`,
      actor_email: authUser.email || '',
      action: updated.is_temporary_admin ? 'TEMP_ADMIN_UPDATED' : (normalizeUserRole(updated.role) === 'user' ? 'USER_ACCOUNT_UPDATED' : 'STAFF_ACCOUNT_UPDATED'),
      target: `${updated.full_name || updated.name} (${updated.email})`,
      details: `Updated account ${updated.email}. Role: ${updated.role}, Active: ${updated.is_active !== false}, Sites: ${Array.isArray(updated.allowed_sites) && updated.allowed_sites.length > 0 ? updated.allowed_sites.join(', ') : 'All Sites'}.`,
      severity: updated.is_active === false ? 'warning' : 'info'
    });
    broadcast('staff_update', { type: 'update', staff: safe });
    broadcast('SYNC', { entity: 'staff' });
    return json(res, 200, { success: true, member: safe });
  }

  // ── Delete Staff / User (Admin only — single roundtrip delete)
  if (path_.startsWith('/api/staff/') && method === 'DELETE') {
    if (!requireAdmin()) return;
    const id = decodeURIComponent(path_.split('/')[3] || '');
    const existing = await staffCol.findOne({ id });
    if (!existing) return json(res, 404, { success: false, error: 'Account not found' });

    if (existing.email === ADMIN_EMAIL || isPermanentAdminUser(existing, ADMIN_EMAIL)) {
      if (existing.email === ADMIN_EMAIL || authUser.is_temporary_admin) {
        return json(res, 403, { success: false, error: 'Cannot delete permanent Admin account' });
      }
    }
    if (existing.is_temporary_admin && authUser.is_temporary_admin) {
      return json(res, 403, { success: false, error: 'Forbidden: Only permanent Admin can manage Temporary Admin accounts.' });
    }

    await staffCol.deleteOne({ id });
    await recordServerAuditLog(db, {
      timestamp: new Date(),
      actor: `${authUser.name || 'Admin'} (${authUser.email || 'admin'})`,
      actor_email: authUser.email || '',
      action: 'STAFF_ACCOUNT_DELETED',
      target: `${existing.full_name || existing.name} (${existing.email})`,
      details: `Deleted ${existing.role || 'staff'} account (${existing.email}).`,
      severity: 'danger'
    });
    broadcast('staff_update', { type: 'delete', id });
    broadcast('SYNC', { entity: 'staff' });
    return json(res, 200, { success: true, id });
  }

  // ── Get All Teams
  if (path_ === '/api/teams' && method === 'GET') {
    const teams = await teamsCol.find({}).sort({ created_at: 1 }).toArray();
    return json(res, 200, { success: true, teams: sortTeamsInOrder(teams.map(serializeTeamDoc)) });
  }

  // ── Create Team (POST - Admin only)
  if (path_ === '/api/teams' && method === 'POST') {
    if (!requireAdmin()) return;
    const body = await readBody(req);
    const name = (body.name || '').trim();
    if (!name) return json(res, 400, { success: false, error: 'Team name is required' });

    const newTeam = {
      id: body.id || randomUUID(),
      name,
      members: (body.members || '').trim() || 'Unassigned',
      is_active: body.is_active !== undefined ? Boolean(body.is_active) : (body.isActive !== undefined ? Boolean(body.isActive) : true),
      created_at: new Date(),
      updated_at: new Date(),
    };

    await teamsCol.insertOne(newTeam);
    const safe = serializeTeamDoc(newTeam);
    broadcast('teams_update', { type: 'add', team: safe });
    broadcast('SYNC', { entity: 'teams' });
    return json(res, 201, { success: true, team: safe });
  }

  // ── Update Team (PUT - Admin only — single atomic roundtrip)
  if (path_.startsWith('/api/teams/') && method === 'PUT') {
    if (!requireAdmin()) return;
    const id = path_.split('/')[3];
    const body = await readBody(req);

    const updateData = { updated_at: new Date() };
    if (body.name !== undefined && body.name.trim()) updateData.name = body.name.trim();
    if (body.members !== undefined) updateData.members = body.members.trim();
    if (body.is_active !== undefined || body.isActive !== undefined) {
      updateData.is_active = body.is_active !== undefined ? Boolean(body.is_active) : Boolean(body.isActive);
    }

    const updatedRes = await teamsCol.findOneAndUpdate(
      { id },
      { $set: updateData },
      { returnDocument: 'after' }
    );
    const updated = updatedRes?.value ?? updatedRes;
    if (!updated) return json(res, 404, { success: false, error: 'Team not found' });
    const safe = serializeTeamDoc(updated);
    broadcast('teams_update', { type: 'update', team: safe });
    broadcast('SYNC', { entity: 'teams' });
    return json(res, 200, { success: true, team: safe });
  }

  // ── Delete Team (DELETE - Admin only)
  if (path_.startsWith('/api/teams/') && method === 'DELETE') {
    if (!requireAdmin()) return;
    const id = path_.split('/')[3];
    const team = await teamsCol.findOne({ id });
    if (!team) return json(res, 404, { success: false, error: 'Team not found' });

    await teamsCol.deleteOne({ id });
    broadcast('teams_update', { type: 'delete', id });
    broadcast('SYNC', { entity: 'teams' });
    return json(res, 200, { success: true });
  }

  // ── Get All Movements (bounded limit with pagination, incremental ?since= delta sync, ETag/304)
  if (path_ === '/api/movements' && method === 'GET') {
    const filter = {};
    const statusParam = url.searchParams.get('status');
    const isActiveInsideQuery = statusParam === 'active_inside';
    if (isActiveInsideQuery) {
      const includePrev = url.searchParams.get('include_previous_days') === '1';
      const opDate = url.searchParams.get('date') || getISTDateStr(new Date());
      filter.$and = filter.$and || [];
      filter.$and.push(includePrev ? ACTIVE_INSIDE_DB_FILTER : buildActiveInsideDateFilter(opDate));
    } else if (statusParam) {
      filter.status = statusParam;
    }
    const userAllowedSites = resolveUserAllowedSites(authUser, normalizeLocation);
    const locParam = url.searchParams.get('location');
    if (locParam && locParam.toUpperCase() !== 'ALL') {
      const requestedLoc = normalizeLocation(locParam);
      if (userAllowedSites && !userAllowedSites.includes(requestedLoc)) {
        return json(res, 403, { success: false, error: `Forbidden: access restricted to ${userAllowedSites.join(', ')}.` });
      }
      const locCond = buildLocationFilter(requestedLoc);
      if (locCond.$or) {
        filter.$and = filter.$and || [];
        filter.$and.push(locCond);
      } else {
        Object.assign(filter, locCond);
      }
    } else if (userAllowedSites) {
      filter.$and = filter.$and || [];
      filter.$and.push({ $or: userAllowedSites.map(s => buildLocationFilter(s)) });
    }
    const q = url.searchParams.get('q');
    if (q) {
      const cleanQ = q.toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (cleanQ) {
        filter.$and = filter.$and || [];
        filter.$and.push({
          $or: [
            { compact_plate: { $regex: cleanQ } },
            { vehicle_number: { $regex: cleanQ, $options: 'i' } }
          ]
        });
      }
    }
    const rawLimit = parseInt(url.searchParams.get('limit') || '2500', 10);
    const limit = isNaN(rawLimit) ? 2500 : Math.min(Math.max(rawLimit, 1), 5000);
    const rawSkip = parseInt(url.searchParams.get('skip') || '0', 10);
    const skip = isNaN(rawSkip) ? 0 : Math.max(rawSkip, 0);

    const sinceParam = url.searchParams.get('since');
    const sinceDate = sinceParam ? new Date(sinceParam) : null;
    const isDeltaQuery = Boolean(
      sinceDate &&
      !isNaN(sinceDate.getTime()) &&
      skip === 0 &&
      !statusParam &&
      !q &&
      (!locParam || locParam.toUpperCase() === 'ALL')
    );

    const hasBaseFilter = Object.keys(filter).length > 0;
    const canUseEtag = !statusParam && !q && (!locParam || locParam.toUpperCase() === 'ALL');
    const scopeTag = userAllowedSites ? userAllowedSites.join('|') : 'ALL';
    const sinceTag = isDeltaQuery ? sinceDate.getTime() : 'full';
    const ifNoneMatch = req.headers['if-none-match'];

    // Fast path: check lightweight ETag when client already sent If-None-Match
    if (canUseEtag && ifNoneMatch) {
      const [preTotal, preLatestDoc] = await Promise.all([
        hasBaseFilter ? movementsCol.countDocuments(filter) : movementsCol.estimatedDocumentCount(),
        movementsCol.findOne(filter, { sort: { updated_at: -1, entry_time: -1 }, projection: { _id: 0, id: 1, updated_at: 1, entry_time: 1 } })
      ]);
      const preLatestTs = preLatestDoc?.updated_at
        ? new Date(preLatestDoc.updated_at).getTime()
        : (preLatestDoc?.entry_time ? new Date(preLatestDoc.entry_time).getTime() : 0);
      const preEtag = `"mv-${movementsRevision}-${scopeTag}-${preTotal}-${preLatestTs}-${preLatestDoc?.id || ''}-${skip}-${limit}-${sinceTag}"`;

      if (ifNoneMatch === preEtag) {
        res.writeHead(304, {
          'ETag': preEtag,
          'Cache-Control': 'private, no-cache',
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Expose-Headers': 'ETag',
        });
        return res.end();
      }
    }

    const queryFilter = isDeltaQuery
      ? {
          $and: [
            ...(hasBaseFilter ? [filter] : []),
            { $or: [{ updated_at: { $gte: sinceDate } }, { entry_time: { $gte: sinceDate } }] }
          ]
        }
      : filter;

    // Single parallel DB roundtrip for data + count + latest marker
    const [movements, total, latestDoc] = await Promise.all([
      movementsCol
        .find(queryFilter, { projection: { client_op_id: 0, exit_op_id: 0 } })
        .sort(isDeltaQuery ? { updated_at: -1, entry_time: -1 } : { entry_time: -1 })
        .skip(isDeltaQuery ? 0 : skip)
        .limit(limit)
        .toArray(),
      hasBaseFilter ? movementsCol.countDocuments(filter) : movementsCol.estimatedDocumentCount(),
      canUseEtag
        ? movementsCol.findOne(filter, { sort: { updated_at: -1, entry_time: -1 }, projection: { _id: 0, id: 1, updated_at: 1, entry_time: 1 } })
        : Promise.resolve(null),
    ]);

    const latestTs = latestDoc?.updated_at
      ? new Date(latestDoc.updated_at).getTime()
      : (latestDoc?.entry_time ? new Date(latestDoc.entry_time).getTime() : 0);
    const etag = canUseEtag
      ? `"mv-${movementsRevision}-${scopeTag}-${total}-${latestTs}-${latestDoc?.id || ''}-${skip}-${limit}-${sinceTag}"`
      : null;

    const extraHeaders = {
      'Cache-Control': 'private, no-cache',
      ...(etag ? { 'ETag': etag } : {}),
    };
    return json(
      res,
      200,
      {
        success: true,
        movements: movements.map(serializeDoc),
        total,
        delta: isDeltaQuery,
        serverTime: new Date().toISOString(),
        hasMore: isDeltaQuery ? false : (skip + movements.length < total),
      },
      extraHeaders
    );
  }

  // ── Check Active Inside Status in DB (global across all sites for operational day IST)
  if (path_ === '/api/movements/check-inside' && method === 'GET') {
    const result = await executeCheckInside({
      movementsCol,
      authUser,
      searchParams: url.searchParams,
      normalizeVehicle,
      normalizeLocation,
      isLocationAllowedForUser,
      findActiveInsideMovement,
      serializeDoc
    });
    return json(res, result.statusCode, result.payload);
  }

  // ── Vehicle IN (Entry — global across all sites per Asia/Kolkata operational day)
  if (path_ === '/api/movements/in' && method === 'POST') {
    const body = await readBody(req);
    const rawDeviceId = req.headers['x-fleetgate-device-id'];
    const requestDeviceId = typeof rawDeviceId === 'string' && rawDeviceId.trim() ? rawDeviceId.trim().slice(0, 128) : null;
    const result = await executeGlobalVehicleIn({
      db,
      movementsCol,
      authUser,
      body,
      requestDeviceId,
      normalizeVehicle,
      normalizeLocation,
      isLocationAllowedForUser,
      buildActiveInsideDateFilter,
      findActiveInsideMovement,
      isMovementActiveInside,
      serializeDoc,
      randomUUID
    });
    if (result.statusCode === 201 && result.payload?.movement) {
      invalidateStatsCache();
      broadcast('movement_update', { type: 'entry', movement: result.payload.movement });
    }
    return json(res, result.statusCode, result.payload);
  }

  // ── Vehicle OUT (same-site authorization + single atomic roundtrip in happy path)
  if (path_ === '/api/movements/out' && method === 'POST') {
    const body = await readBody(req);
    const rawDeviceId = req.headers['x-fleetgate-device-id'];
    const requestDeviceId = typeof rawDeviceId === 'string' && rawDeviceId.trim() ? rawDeviceId.trim().slice(0, 128) : null;
    const result = await executeGlobalVehicleOut({
      movementsCol,
      authUser,
      body,
      requestDeviceId,
      normalizeLocation,
      isLocationAllowedForUser,
      activeInsideFilter: ACTIVE_INSIDE_DB_FILTER,
      serializeDoc
    });
    if (result.statusCode === 200 && result.payload?.movement && !result.payload.idempotent) {
      invalidateStatsCache();
      broadcast('movement_update', { type: 'exit', movement: result.payload.movement });
    }
    return json(res, result.statusCode, result.payload);
  }

  // ── Assign / Update Duty Team on Movement (All 5 authorized roles — strict configured team + audit trail)
  const teamEditMatch = path_.match(/^\/api\/movements\/([^/]+)\/team$/);
  if (teamEditMatch && (method === 'PATCH' || method === 'PUT')) {
    const id = decodeURIComponent(teamEditMatch[1]);
    const rawBody = await readBody(req);
    const teamOnlyBody = {
      ...(rawBody?.team_name !== undefined ? { team_name: rawBody.team_name } : {}),
      ...(rawBody?.team !== undefined ? { team: rawBody.team } : {}),
      ...(rawBody?.team_id !== undefined ? { team_id: rawBody.team_id } : {}),
      ...(rawBody?.reason !== undefined ? { reason: rawBody.reason } : {}),
      ...(rawBody?.edit_reason !== undefined ? { edit_reason: rawBody.edit_reason } : {}),
      ...(rawBody?.expected_updated_at !== undefined ? { expected_updated_at: rawBody.expected_updated_at } : {})
    };
    const result = await executeVehicleAndTeamEdit({
      db,
      movementsCol,
      id,
      authUser,
      body: teamOnlyBody,
      normalizeVehicle,
      normalizeLocation,
      isLocationAllowedForUser,
      isMovementActiveInside,
      findActiveInsideMovement,
      serializeDoc,
      randomUUID
    });
    if (result.statusCode < 400 && result.payload?.movement) {
      invalidateStatsCache();
      broadcast('movement_update', { type: 'update', movement: result.payload.movement });
      broadcast('SYNC', { entity: 'movements' });
    }
    return json(res, result.statusCode, result.payload);
  }

  // ── Audit Logs (Permanent Admin only — server-persisted security & reversal trail)
  if (path_ === '/api/audit-logs' && method === 'GET') {
    if (!requirePermanentAdmin()) return;
    const limitParam = url.searchParams.get('limit') || '200';
    const logs = await listServerAuditLogs(db, limitParam);
    return json(res, 200, { success: true, logs });
  }

  // ── Recently Deleted: List Deleted Archive (Permanent Admin only, optional IST entryDate/deletedDate filters)
  if (path_ === '/api/movements/deleted' && method === 'GET') {
    if (!requirePermanentAdmin()) return;
    const limitParam = url.searchParams.get('limit') || '10';
    const locParam = url.searchParams.get('location') || null;
    const entryDateParam = url.searchParams.get('entryDate') || null;
    const deletedDateParam = url.searchParams.get('deletedDate') || null;
    const deletedMovements = await listRecentlyDeleted({
      db,
      limit: limitParam,
      location: locParam,
      entryDate: entryDateParam,
      deletedDate: deletedDateParam,
      normalizeLocation
    });
    return json(res, 200, { success: true, deletedMovements });
  }

  // ── Recently Deleted: Restore Specific Deleted Record (Admin only, atomic + conflict-checked)
  const deletedRestoreMatch = path_.match(/^\/api\/movements\/deleted\/([^/]+)\/restore$/);
  if (deletedRestoreMatch && method === 'POST') {
    if (!requireAdmin()) return;
    const deletedId = decodeURIComponent(deletedRestoreMatch[1]);
    const result = await restoreDeletedMovement({
      db,
      movementsCol,
      deletedId,
      authUser,
      normalizeVehicle,
      normalizeLocation,
      isMovementActiveInside,
      findActiveInsideMovement,
      serializeDoc
    });
    if (result.statusCode === 200 && result.payload?.movement) {
      broadcast('movement_update', { type: 'entry', movement: result.payload.movement });
      broadcast('SYNC', { entity: 'movements' });
    }
    return json(res, result.statusCode, result.payload);
  }

  // ── Recently Deleted: Permanently Delete Archived Record (Admin only)
  const deletedSingleMatch = path_.match(/^\/api\/movements\/deleted\/([^/]+)$/);
  if (deletedSingleMatch && method === 'DELETE') {
    if (!requireAdmin()) return;
    const deletedId = decodeURIComponent(deletedSingleMatch[1]);
    const result = await permanentlyDeleteArchivedMovement({
      db,
      deletedId,
      authUser,
      normalizeLocation
    });
    return json(res, result.statusCode, result.payload);
  }

  // ── Revoke OUT / Undo Accidental OUT (Site-authorized Staff & Admin, atomic + audit preserved)
  const revertOutMatch = path_.match(/^\/api\/movements\/([^/]+)\/revert-out$/);
  if (revertOutMatch && (method === 'POST' || method === 'PUT')) {
    const id = decodeURIComponent(revertOutMatch[1]);
    const body = await readBody(req);
    const result = await executeRevertMovementOut({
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
    });
    if (result.statusCode === 200 && result.payload?.movement) {
      broadcast('movement_update', { type: 'update', movement: result.payload.movement });
      broadcast('SYNC', { entity: 'movements' });
    }
    return json(res, result.statusCode, result.payload);
  }

  // ── Permit / Team Verification + Atomic Vehicle Number Sync ─────────────────
  const permitVerifyMatch = path_.match(/^\/api\/movements\/([^/]+)\/permit-verify$/);
  if (permitVerifyMatch && (method === 'PATCH' || method === 'PUT')) {
    const id = decodeURIComponent(permitVerifyMatch[1]);
    const body = await readBody(req);
    const result = await executePermitVerification({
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
      serializeDoc,
      randomUUID
    });
    if (result.statusCode === 200 && result.payload?.movement) {
      invalidateStatsCache();
      broadcast('movement_update', { type: 'update', movement: result.payload.movement });
      broadcast('SYNC', { entity: 'movements' });
    }
    return json(res, result.statusCode, result.payload);
  }

  // ── Admin Revoke Permit Verification (Permanent Admin only — returns verified Site A-E vehicle to PENDING)
  const revokePermitMatch = path_.match(/^\/api\/movements\/([^/]+)\/revoke-permit$/);
  if (revokePermitMatch && (method === 'POST' || method === 'PATCH' || method === 'PUT')) {
    if (!requirePermanentAdmin()) return;
    const id = decodeURIComponent(revokePermitMatch[1]);
    const body = await readBody(req);
    const result = await executeRevokePermitVerification({
      db,
      movementsCol,
      id,
      authUser,
      body,
      normalizeLocation,
      serializeDoc,
      randomUUID
    });
    if (result.statusCode < 400) {
      invalidateStatsCache();
      if (result.payload?.movement) {
        broadcast('movement_update', { type: 'update', movement: result.payload.movement });
        broadcast('SYNC', { entity: 'movements' });
      }
    }
    return json(res, result.statusCode, result.payload);
  }

  // ── Admin & Temp Admin: Move Permit-Pending Site A-E vehicle to UNIQUE
  const moveToUniqueMatch = path_.match(/^\/api\/movements\/([^/]+)\/move-to-unique$/);
  if (moveToUniqueMatch && (method === 'POST' || method === 'PATCH' || method === 'PUT')) {
    if (!requireAdmin()) return;
    const id = decodeURIComponent(moveToUniqueMatch[1]);
    const body = await readBody(req);
    const result = await executeMovePermitPendingToUnique({
      db,
      movementsCol,
      id,
      authUser,
      body,
      normalizeLocation,
      serializeDoc,
      randomUUID
    });
    if (result.statusCode < 400) {
      invalidateStatsCache();
      if (result.payload?.movement) {
        broadcast('movement_update', { type: 'update', movement: result.payload.movement });
        broadcast('SYNC', { entity: 'movements' });
      }
    }
    return json(res, result.statusCode, result.payload);
  }

  // ── Vehicle Number & Duty Team Edit (Admin, Temp Admin, IN Staff [own IN], Permit Team, OUT Staff)
  const vehicleTeamEditMatch = path_.match(/^\/api\/movements\/([^/]+)\/vehicle-team$/);
  if (vehicleTeamEditMatch && (method === 'PATCH' || method === 'PUT')) {
    const id = decodeURIComponent(vehicleTeamEditMatch[1]);
    const body = await readBody(req);
    const result = await executeVehicleAndTeamEdit({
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
      serializeDoc,
      randomUUID
    });
    if (result.statusCode === 200 && result.payload?.movement) {
      invalidateStatsCache();
      broadcast('movement_update', { type: 'update', movement: result.payload.movement });
      broadcast('SYNC', { entity: 'movements' });
    }
    return json(res, result.statusCode, result.payload);
  }

  // ── Staff Limited Edit (Site & Vehicle Number only — authenticated owner + allowedSites + audit)
  const staffEditMatch = path_.match(/^\/api\/movements\/([^/]+)\/staff-edit$/);
  if (staffEditMatch && (method === 'PATCH' || method === 'PUT')) {
    const id = decodeURIComponent(staffEditMatch[1]);
    const body = await readBody(req);
    const result = await executeStaffLimitedEdit({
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
      serializeDoc,
      randomUUID
    });
    if (result.statusCode === 200 && result.payload?.movement) {
      invalidateStatsCache();
      broadcast('movement_update', { type: 'update', movement: result.payload.movement });
      broadcast('SYNC', { entity: 'movements' });
    }
    return json(res, result.statusCode, result.payload);
  }

  // ── Update Movement (admin only — single atomic roundtrip)
  if (path_.startsWith('/api/movements/') && method === 'PUT') {
    if (!requireAdmin()) return;
    const id = path_.split('/')[3];
    const body = await readBody(req);

    if (body?.revert_out === true || (body?.exit_time === null && (body?.status === 'IN' || body?.status === 'inside') && body?.is_active_inside === true)) {
      const result = await executeRevertMovementOut({
        db,
        movementsCol,
        id,
        authUser,
        body,
        normalizeVehicle,
        normalizeLocation,
        isMovementActiveInside,
        findActiveInsideMovement,
        serializeDoc
      });
      if (result.statusCode === 200 && result.payload?.movement) {
        invalidateStatsCache();
        broadcast('movement_update', { type: 'update', movement: result.payload.movement });
        broadcast('SYNC', { entity: 'movements' });
      }
      return json(res, result.statusCode, result.payload);
    }

    const result = await executeAdminMovementUpdate({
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
    });
    if (result.statusCode === 200 && result.payload?.movement) {
      invalidateStatsCache();
      broadcast('movement_update', { type: 'update', movement: result.payload.movement });
    }
    return json(res, result.statusCode, result.payload);
  }

  // ── Batch Delete Movements (admin only — archives to Recently Deleted before removal)
  if (path_ === '/api/movements/batch-delete' && method === 'POST') {
    if (!requireAdmin()) return;
    const body = await readBody(req);
    const { ids } = body || {};
    if (!Array.isArray(ids) || ids.length === 0) {
      return json(res, 400, { success: false, error: 'Array of movement IDs required' });
    }
    const docsToArchive = await movementsCol.find({ id: { $in: ids } }).toArray();
    if (docsToArchive.length > 0) {
      await archiveDeletedMovements({
        db,
        docs: docsToArchive,
        authUser,
        sourceAction: 'BATCH_DELETE',
        normalizeVehicle,
        normalizeLocation,
        isMovementActiveInside
      });
    }
    const deleteRes = await movementsCol.deleteMany({ id: { $in: ids } });
    invalidateStatsCache();
    broadcast('movement_update', { type: 'batch_delete', ids });
    return json(res, 200, { success: true, deletedCount: deleteRes.deletedCount });
  }

  // ── Bulk Restore Movements (Undo / Recovery - Admin only)
  if (path_ === '/api/movements/bulk-restore' && method === 'POST') {
    if (!requireAdmin()) return;
    const body = await readBody(req);
    const { movements } = body || {};
    if (!Array.isArray(movements) || movements.length === 0) {
      return json(res, 400, { success: false, error: 'Array of movements required for restore' });
    }
    let restoredCount = 0;
    for (const m of movements) {
      if (!m || !m.id) continue;
      const doc = { ...m };
      delete doc._id;
      if (doc.entry_time) doc.entry_time = new Date(doc.entry_time);
      if (doc.exit_time) doc.exit_time = new Date(doc.exit_time);
      if (doc.created_at) doc.created_at = new Date(doc.created_at);
      if (doc.updated_at) doc.updated_at = new Date(doc.updated_at);
      await movementsCol.updateOne({ id: doc.id }, { $set: doc }, { upsert: true });
      restoredCount++;
    }
    invalidateStatsCache();
    broadcast('SYNC', { entity: 'movements' });
    return json(res, 200, { success: true, restoredCount });
  }

  // ── Delete Movement (admin only — archives to Recently Deleted before atomic delete)
  if (path_.startsWith('/api/movements/') && method === 'DELETE') {
    if (!requireAdmin()) return;
    const id = decodeURIComponent(path_.split('/')[3] || '');
    if (!id) return json(res, 400, { success: false, error: 'Movement id required' });
    const existingDoc = await movementsCol.findOne({ id });
    if (!existingDoc) return json(res, 404, { success: false, error: 'Not found' });
    await archiveDeletedMovements({
      db,
      docs: [existingDoc],
      authUser,
      sourceAction: 'DELETE',
      normalizeVehicle,
      normalizeLocation,
      isMovementActiveInside
    });
    const delRes = await movementsCol.deleteOne({ id });
    if (!delRes.deletedCount) return json(res, 404, { success: false, error: 'Not found' });
    invalidateStatsCache();
    broadcast('movement_update', { type: 'delete', id });
    return json(res, 200, { success: true, id });
  }

  // ── Stats (Asia/Kolkata operational day & site scoped)
  if (path_ === '/api/stats' && method === 'GET') {
    const result = await executeGetStats({
      movementsCol,
      authUser,
      searchParams: url.searchParams,
      normalizeLocation,
      resolveUserAllowedSites,
      buildLocationFilter,
      ACTIVE_INSIDE_DB_FILTER,
      getISTDateStr,
      getISTDayUtcBounds
    });
    return json(res, result.statusCode, result.payload);
  }

  // ── Reports: Distinct Available Dates (IST via MongoDB aggregation, site-scoped) ─────────────
  if (path_ === '/api/reports/dates' && method === 'GET') {
    const userAllowedSites = resolveUserAllowedSites(authUser, normalizeLocation);
    const matchStage = userAllowedSites
      ? [{ $match: { $or: userAllowedSites.map(s => buildLocationFilter(s)) } }]
      : [];
    const [aggDates, archivedWeeks] = await Promise.all([
      movementsCol
        .aggregate([
          ...matchStage,
          {
            $project: {
              d: {
                $dateToString: {
                  format: '%Y-%m-%d',
                  date: { $ifNull: ['$entry_time', { $ifNull: ['$in_time', '$created_at'] }] },
                  timezone: 'Asia/Kolkata'
                }
              }
            }
          },
          { $match: { d: { $ne: null } } },
          { $group: { _id: '$d' } }
        ])
        .toArray(),
      weeklySummariesCol.find({}, { projection: { daily_breakdown: 1, vehicle_summaries: 1, week_start: 1, week_end: 1 } }).toArray()
    ]);

    const dateSet = new Set(aggDates.map(r => r._id).filter(Boolean));
    dateSet.add(getISTDateStr(new Date()));
    const allowedSet = userAllowedSites ? new Set(userAllowedSites) : null;
    archivedWeeks.forEach(w => {
      if (!allowedSet) {
        (w.daily_breakdown || []).forEach(d => {
          if (d.date) dateSet.add(d.date);
        });
      } else {
        extractArchiveRecordsFromSummary(w).forEach(r => {
          if (allowedSet.has(normalizeLocation(r.location))) {
            const d = getISTDateStr(r.entry_time || r.in_time);
            if (d) dateSet.add(d);
          }
        });
      }
    });

    const dates = Array.from(dateSet).sort().reverse();
    return json(res, 200, { success: true, dates });
  }

  // ── Reports: Get All Saved Weekly Summaries (scoped by userAllowedSites for restricted Staff/User) ──
  if (path_ === '/api/reports/weekly' && method === 'GET') {
    const userAllowedSites = resolveUserAllowedSites(authUser, normalizeLocation);
    const summaries = await weeklySummariesCol
      .find({})
      .sort({ week_start: -1 })
      .toArray();
    if (!userAllowedSites) {
      return json(res, 200, { success: true, summaries: summaries.map(serializeDoc) });
    }
    const allowedSet = new Set(userAllowedSites);
    const scoped = summaries.map(s => {
      const extracted = extractArchiveRecordsFromSummary(s).filter(r => allowedSet.has(normalizeLocation(r.location)));
      return computeWeeklySummaryData(s.week_start, s.week_end, extracted);
    });
    return json(res, 200, { success: true, summaries: scoped });
  }

  // ── Reports: Get Specific Weekly Summary (site-scoped) ──────────────────────────────────────
  if (path_.startsWith('/api/reports/weekly/') && method === 'GET') {
    const weekId = path_.split('/')[4];
    const summary = await weeklySummariesCol.findOne({ week_id: weekId });
    if (!summary) return json(res, 404, { success: false, error: 'Weekly summary not found' });
    const userAllowedSites = resolveUserAllowedSites(authUser, normalizeLocation);
    if (userAllowedSites) {
      const allowedSet = new Set(userAllowedSites);
      const extracted = extractArchiveRecordsFromSummary(summary).filter(r => allowedSet.has(normalizeLocation(r.location)));
      return json(res, 200, { success: true, summary: computeWeeklySummaryData(summary.week_start, summary.week_end, extracted) });
    }
    return json(res, 200, { success: true, summary: serializeDoc(summary) });
  }

  // ── Reports: Generate or On-Demand Archive Weekly Summary (Admin only) ─────────────────────
  if (path_ === '/api/reports/weekly/generate' && method === 'POST') {
    if (!requireAdmin()) return;
    const { startDate, endDate, save } = await readBody(req);
    if (!startDate || !endDate) {
      return json(res, 400, { success: false, error: 'startDate and endDate required (YYYY-MM-DD)' });
    }

    const rangeStart = new Date(`${startDate}T00:00:00.000+05:30`);
    const rangeEnd = new Date(`${endDate}T23:59:59.999+05:30`);
    const allMovements = await movementsCol
      .find({
        $or: [
          { entry_time: { $gte: rangeStart, $lte: rangeEnd } },
          { entry_time: null, created_at: { $gte: rangeStart, $lte: rangeEnd } }
        ]
      })
      .toArray();
    const summary = computeWeeklySummaryData(startDate, endDate, allMovements);

    if (save) {
      await weeklySummariesCol.updateOne(
        { week_id: summary.week_id },
        { $set: summary },
        { upsert: true }
      );
    }

    return json(res, 200, { success: true, summary });
  }

  // ── Reports: Weekly Storage System Status ────────────────────────────────────
  if (path_ === '/api/reports/storage-status' && method === 'GET') {
    const now = new Date();
    const todayIST = getISTDateStr(now);
    const cutoffDateObj = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const cutoffIST = getISTDateStr(cutoffDateObj);

    const [totalMovements, pendingOutCount, completedCount, archivedWeeksCount] = await Promise.all([
      movementsCol.countDocuments(),
      movementsCol.countDocuments(ACTIVE_INSIDE_DB_FILTER),
      movementsCol.countDocuments({
        status: { $nin: ['inside', 'IN', 'INSIDE', 'in'] },
        is_active_inside: { $ne: true },
        $or: [{ exit_time: { $ne: null } }, { out_time: { $ne: null } }]
      }),
      weeklySummariesCol.countDocuments()
    ]);

    // Find oldest and newest records
    const [oldestMov, newestMov] = await Promise.all([
      movementsCol.find({}, { projection: { entry_time: 1 } }).sort({ entry_time: 1 }).limit(1).toArray(),
      movementsCol.find({}, { projection: { entry_time: 1 } }).sort({ entry_time: -1 }).limit(1).toArray()
    ]);

    const oldestRecordDate = oldestMov[0] ? getISTDateStr(oldestMov[0].entry_time) : todayIST;
    const newestRecordDate = newestMov[0] ? getISTDateStr(newestMov[0].entry_time) : todayIST;

    return json(res, 200, {
      success: true,
      storageStatus: {
        totalMovements,
        pendingOutCount,
        completedCount,
        archivedWeeksCount,
        retentionDays: 7,
        retentionCutoffDate: cutoffIST,
        oldestRecordDate,
        newestRecordDate,
        lastMaintenanceTime: lastMaintenanceTime || 'Scheduled (Active)',
        serverTimeIST: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
        timezone: 'Asia/Kolkata (IST)'
      }
    });
  }

  // ── Reports: Run Storage Maintenance On Demand (Admin only) ────────────────────────────────
  if (path_ === '/api/reports/maintenance' && method === 'POST') {
    if (!requireAdmin()) return;
    const result = await runWeeklyMaintenance();
    return json(res, 200, { success: true, result });
  }

  // ── Permit Access Control Setting (Global Enable/Disable Permit Verification for Permit Team) ──
  if (path_ === '/api/settings/permit-access' && method === 'GET') {
    const doc = await db.collection('settings').findOne({ key: 'permit_access_control' });
    const enabled = doc && doc.enabled !== undefined ? Boolean(doc.enabled) : true;
    return json(res, 200, {
      success: true,
      enabled,
      updated_at: doc?.updated_at ? new Date(doc.updated_at).toISOString() : null,
      updated_by: doc?.updated_by || null
    });
  }

  if (path_ === '/api/settings/permit-access' && method === 'PUT') {
    if (!requirePermanentAdmin()) return;
    const body = await readBody(req);
    if (body?.enabled === undefined) {
      return json(res, 400, { success: false, error: 'enabled boolean is required' });
    }
    const nextEnabled = Boolean(body.enabled);
    const now = new Date();
    const actor = `${authUser.name || 'Admin'} (${authUser.email || 'admin'})`;
    await db.collection('settings').updateOne(
      { key: 'permit_access_control' },
      {
        $set: {
          key: 'permit_access_control',
          enabled: nextEnabled,
          updated_at: now,
          updated_by: actor
        }
      },
      { upsert: true }
    );
    await recordServerAuditLog(db, {
      timestamp: now,
      actor,
      actor_email: authUser.email || '',
      action: nextEnabled ? 'PERMIT_ACCESS_ENABLED' : 'PERMIT_ACCESS_DISABLED',
      target: 'PERMIT_VERIFICATION_SYSTEM',
      details: `Administrator ${actor} ${nextEnabled ? 'enabled' : 'disabled'} Permit Team verification access.`,
      severity: nextEnabled ? 'info' : 'warning'
    });
    broadcast('SYNC', { entity: 'permit_access' });
    return json(res, 200, { success: true, enabled: nextEnabled, updated_at: now.toISOString(), updated_by: actor });
  }

  // ── Trip Tiers Configuration: Get & Update (default 1st–5th trips) ────────────────────────
  const DEFAULT_TRIP_TIERS = [
    { tier: 1, label: '1st Trip', is_system: true, is_active: true },
    { tier: 2, label: '2nd Trip', is_system: true, is_active: true },
    { tier: 3, label: '3rd Trip', is_system: true, is_active: true },
    { tier: 4, label: '4th Trip', is_system: true, is_active: true },
    { tier: 5, label: '5th Trip', is_system: true, is_active: true },
  ];

  if (path_ === '/api/trip-tiers' && method === 'GET') {
    const settingsCol = db.collection('settings');
    const doc = await settingsCol.findOne({ key: 'trip_tiers' });
    const tiers = doc && Array.isArray(doc.tiers) && doc.tiers.length > 0 ? doc.tiers : DEFAULT_TRIP_TIERS;
    return json(res, 200, { success: true, tripTiers: tiers });
  }

  if (path_ === '/api/trip-tiers' && method === 'PUT') {
    if (!requireAdmin()) return;
    const body = await readBody(req);
    const rawTiers = body?.tripTiers || body?.tiers;
    if (!Array.isArray(rawTiers) || rawTiers.length === 0) {
      return json(res, 400, { success: false, error: 'At least one trip category is required' });
    }
    const sanitized = rawTiers
      .map(t => {
        const tierNum = parseInt(t.tier, 10);
        if (isNaN(tierNum) || tierNum < 1) return null;
        const ord = tierNum % 10 === 1 && tierNum % 100 !== 11 ? 'st'
          : tierNum % 10 === 2 && tierNum % 100 !== 12 ? 'nd'
          : tierNum % 10 === 3 && tierNum % 100 !== 13 ? 'rd' : 'th';
        return {
          tier: tierNum,
          label: (t.label || `${tierNum}${ord} Trip`).toString().trim(),
          is_system: tierNum <= 5,
          is_active: t.is_active !== false
        };
      })
      .filter(Boolean)
      .sort((a, b) => a.tier - b.tier);

    if (sanitized.length === 0) {
      return json(res, 400, { success: false, error: 'Invalid trip tiers payload' });
    }

    const settingsCol = db.collection('settings');
    await settingsCol.updateOne(
      { key: 'trip_tiers' },
      { $set: { key: 'trip_tiers', tiers: sanitized, updated_at: new Date() } },
      { upsert: true }
    );
    broadcast('SYNC', { entity: 'trip_tiers' });
    return json(res, 200, { success: true, tripTiers: sanitized });
  }

  // ── Clear Today's Movements Only (Admin only - Strictly after 12:00 AM IST via UTC range) ──
  if (path_ === '/api/clear-today' && method === 'POST') {
    if (!requireAdmin()) return;
    const todayISTStr = getISTDateStr(new Date());
    const startUtc = new Date(`${todayISTStr}T00:00:00.000+05:30`);
    const endUtc = new Date(startUtc.getTime() + 24 * 60 * 60 * 1000);

    const resDel = await movementsCol.deleteMany({
      $or: [
        { entry_time: { $gte: startUtc, $lt: endUtc } },
        { entry_time: null, in_time: { $gte: startUtc, $lt: endUtc } },
        { entry_time: null, in_time: null, created_at: { $gte: startUtc, $lt: endUtc } }
      ]
    });
    const clearedCount = resDel.deletedCount;
    invalidateStatsCache();

    broadcast('movement_update', { type: 'clear_today', cleared: clearedCount, date: todayISTStr });
    return json(res, 200, { success: true, cleared: clearedCount, date: todayISTStr });
  }

  // ── Rolling Two-Month Retention Policy (Permanent Admin only)
  if (path_ === '/api/retention/status' && method === 'GET') {
    if (!requirePermanentAdmin()) return;
    const refParam = url.searchParams.get('date');
    const refDate = refParam ? new Date(`${refParam}T12:00:00+05:30`) : new Date();
    const analysis = await analyzeRetentionEligibility(db, { referenceDate: isNaN(refDate.getTime()) ? new Date() : refDate });
    const stripIds = (c) => ({
      totalBefore: c.totalBefore,
      eligibleToDelete: c.eligibleToDelete,
      retainedAfter: c.retainedAfter,
      ambiguousSkipped: c.ambiguousSkipped,
      ...(c.activeInsideSkipped !== undefined ? { activeInsideSkipped: c.activeInsideSkipped } : {})
    });
    return json(res, 200, {
      success: true,
      ...analysis,
      collections: {
        movements: stripIds(analysis.collections.movements),
        weekly_summaries: stripIds(analysis.collections.weekly_summaries),
        deleted_movements: stripIds(analysis.collections.deleted_movements),
        audit_logs: stripIds(analysis.collections.audit_logs)
      }
    });
  }

  if (path_ === '/api/retention/run' && method === 'POST') {
    if (!requirePermanentAdmin()) return;
    const body = await readBody(req).catch(() => ({}));
    const dryRun = body?.dryRun !== false;
    const confirmApproved = body?.confirmApproved === true;
    const result = await executeRollingTwoMonthCleanup(db, {
      dryRun,
      confirmApproved,
      actor: `${authUser.name || 'Admin'} (${authUser.email || 'admin'})`,
      source: 'manual_admin'
    });
    if (result.statusCode === 200 && result.payload?.mode === 'EXECUTED') {
      invalidateStatsCache();
    }
    return json(res, result.statusCode, result.payload);
  }

  if (path_ === '/api/retention/restore' && method === 'POST') {
    if (!requirePermanentAdmin()) return;
    const body = await readBody(req).catch(() => ({}));
    const backupId = String(body?.backupId || '').trim();
    if (!backupId) return json(res, 400, { success: false, error: 'backupId is required' });
    const resRestore = await restoreRetentionBackup(db, backupId, {
      actor: `${authUser.name || 'Admin'} (${authUser.email || 'admin'})`
    });
    if (resRestore.success) invalidateStatsCache();
    return json(res, resRestore.statusCode, resRestore);
  }

  // ── Reset DB (Admin only - dev only)
  if (path_ === '/api/reset-all' && method === 'POST') {
    if (!requireAdmin()) return;
    await movementsCol.deleteMany({});
    invalidateStatsCache();
    broadcast('movement_update', { type: 'reset' });
    return json(res, 200, { success: true, message: 'All movements cleared' });
  }

  return json(res, 404, { success: false, error: 'API endpoint not found' });
}

// ── Static File Server (ETag + 304 + Gzip + Selective Cache-Control) ─────────
const COMPRESSIBLE_EXTS = new Set(['.html', '.js', '.css', '.json', '.svg', '.webmanifest']);
const staticCache = new Map();

function serveStatic(req, res) {
  let reqPath = (req.url || '/').split('?')[0];
  let filePath = path.join(DIST_DIR, reqPath === '/' ? 'index.html' : reqPath);
  const isHashedAsset = reqPath.startsWith('/assets/');
  const extDirect = path.extname(filePath).toLowerCase();

  let entry = isHashedAsset ? staticCache.get(filePath) : null;
  let cacheControl = isHashedAsset ? 'public, max-age=31536000, immutable' : null;
  let ext = extDirect;

  if (!entry) {
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(DIST_DIR, 'index.html');
    }

    const stat = fs.statSync(filePath);
    const etag = `"${stat.size}-${Math.floor(stat.mtimeMs)}"`;
    ext = path.extname(filePath).toLowerCase();
    const isHtml = ext === '.html';
    cacheControl = isHtml
      ? 'no-cache, must-revalidate'
      : 'public, max-age=31536000, immutable';

    entry = staticCache.get(filePath);
    if (!entry || entry.etag !== etag) {
      const raw = fs.readFileSync(filePath);
      const gzip = COMPRESSIBLE_EXTS.has(ext) && raw.length > 1024
        ? zlib.gzipSync(raw, { level: 6 })
        : null;
      entry = { etag, raw, gzip };
      staticCache.set(filePath, entry);
    }
  }

  if (req.headers['if-none-match'] === entry.etag) {
    res.writeHead(304, {
      'ETag': entry.etag,
      'Cache-Control': cacheControl,
      'Vary': 'Accept-Encoding',
      'Access-Control-Allow-Origin': '*',
    });
    return res.end();
  }

  const mime = MIME[ext] || 'application/octet-stream';
  const acceptEnc = String(req.headers['accept-encoding'] || '');
  const useGzip = Boolean(entry.gzip && acceptEnc.includes('gzip'));
  const body = useGzip ? entry.gzip : entry.raw;

  const headers = {
    'Content-Type': mime,
    'Content-Length': body.length,
    'Cache-Control': cacheControl,
    'ETag': entry.etag,
    'Vary': 'Accept-Encoding',
    'Access-Control-Allow-Origin': '*',
  };
  if (useGzip) headers['Content-Encoding'] = 'gzip';

  res.writeHead(200, headers);
  res.end(body);
}

// ── HTTP Server ───────────────────────────────────────────────────────────────
const server = http.createServer(async (req, res) => {
  res._reqAcceptEncoding = req.headers['accept-encoding'] || '';
  try {
    if (req.url.startsWith('/api/')) {
      await handleAPI(req, res);
    } else {
      serveStatic(req, res);
    }
  } catch (err) {
    console.error('Server error:', err.message);
    if (!res.headersSent) json(res, 500, { success: false, error: err.message });
  }
});

// ── Start ─────────────────────────────────────────────────────────────────────
async function start() {
  // Begin DB connection immediately and bind HTTP port right away so static UI loads without delay
  dbReadyPromise = connectDB();

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`\n🚛 FleetGate Server running on port ${PORT}`);
    console.log(`   Local:   http://localhost:${PORT}`);
    console.log(`   Network: http://0.0.0.0:${PORT}\n`);
  });

  await dbReadyPromise;

  // Run weekly retention & archival maintenance on boot (non-blocking)
  runWeeklyMaintenance().catch(err => {
    console.error('Initial weekly maintenance failed:', err);
  });

  // Schedule automated hourly maintenance (secure server-side background process)
  setInterval(() => {
    runWeeklyMaintenance().catch(err => {
      console.error('Scheduled weekly maintenance failed:', err);
    });
  }, 60 * 60 * 1000); // 1 hour interval
}

start().catch(err => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
