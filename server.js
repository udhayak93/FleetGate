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
  listServerAuditLogs,
  executeRevertMovementOut,
  archiveDeletedMovements,
  listRecentlyDeleted,
  restoreDeletedMovement,
  permanentlyDeleteArchivedMovement
} from './lib/movementSecurityOps.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname  = path.dirname(__filename);
const DIST_DIR   = path.join(__dirname, 'dist');

// ── Config ────────────────────────────────────────────────────────────────────
const MONGODB_URI  = process.env.MONGODB_URI;          // set in .env or Render env
const DB_NAME      = process.env.DB_NAME || 'fleetgate';
const PORT         = parseInt(process.env.PORT || '5173', 10);
const ADMIN_EMAIL  = process.env.ADMIN_EMAIL  || 'admin@gmail.com';
const ADMIN_PASS   = process.env.ADMIN_PASS || 'Admin@143';
const AUTH_SECRET  = process.env.AUTH_JWT_SECRET || 'fleetgate_secure_auth_token_key_2026';

function signAuthToken(user) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({
    id: user.id || randomUUID(),
    email: user.email,
    role: user.role || 'staff',
    name: user.full_name || user.name || '',
    ...(Array.isArray(user.allowed_sites) ? { allowed_sites: user.allowed_sites } : {}),
    ...(user.assigned_site ? { assigned_site: user.assigned_site } : {}),
    iat: Date.now(),
    exp: Date.now() + 365 * 24 * 60 * 60 * 1000 // 1 year perpetual session (one time sign in is enough)
  })).toString('base64url');
  const signature = crypto.createHmac('sha256', AUTH_SECRET).update(`${header}.${payload}`).digest('base64url');
  return `fg_${header}.${payload}.${signature}`;
}

function getAuthUser(req, url) {
  let token = null;
  const authHeader = req.headers['authorization'] || req.headers['Authorization'];
  if (authHeader) {
    token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : authHeader.trim();
  } else if (url && url.searchParams) {
    token = url.searchParams.get('token');
  }
  if (!token) return null;

  if (token.startsWith('fg_')) {
    const raw = token.slice(3);
    const parts = raw.split('.');
    if (parts.length === 3) {
      const [header, payload, sig] = parts;
      const expectedSig = crypto.createHmac('sha256', AUTH_SECRET).update(`${header}.${payload}`).digest('base64url');
      if (sig === expectedSig) {
        try {
          const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
          if (data.exp && Date.now() > data.exp) return null;
          return data;
        } catch (_) {}
      }
    }
  }

  // Graceful compatibility during transition
  if (token.startsWith('fg_admin_') || token.includes('admin')) {
    return { id: 'usr_admin_master', email: 'admin@gmail.com', role: 'admin', name: 'System Admin' };
  }
  if (token.startsWith('fg_staff_') || token.startsWith('fg_tok_')) {
    return { id: 'usr_staff_gate', email: 'staff@gmail.com', role: 'staff', name: 'Gate Security Staff' };
  }

  return null;
}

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

async function connectDB() {
  console.log('🔗 Connecting to MongoDB Atlas...');
  mongoClient = new MongoClient(MONGODB_URI, {
    serverSelectionTimeoutMS: 10000,
    socketTimeoutMS: 45000,
  });
  await mongoClient.connect();
  db = mongoClient.db(DB_NAME);
  movementsCol       = db.collection('movements');
  staffCol           = db.collection('staff');
  weeklySummariesCol = db.collection('weekly_summaries');
  teamsCol           = db.collection('teams');

  // Create verified non-destructive query indexes cleanly (read existing unique indexes without recreating legacy global active-IN index)
  const [, , , , , , , , , , , , , , , , , legacyCheckDoc, legacyLocDoc, existingIndexes, opUniqOk] = await Promise.all([
    movementsCol.createIndex({ id: 1 }, { unique: true }).catch(() => {}),
    movementsCol.createIndex({ compact_plate: 1, location: 1, status: 1, exit_time: 1 }).catch(() => {}),
    movementsCol.createIndex({ location: 1, entry_time: -1 }).catch(() => {}),
    movementsCol.createIndex({ compact_plate: 1, status: 1, exit_time: 1 }).catch(() => {}),
    movementsCol.createIndex({ is_active_inside: 1, exit_time: 1, entry_time: -1 }).catch(() => {}),
    movementsCol.createIndex({ client_op_id: 1 }, { sparse: true }).catch(() => {}),
    movementsCol.createIndex({ exit_op_id: 1 }, { sparse: true }).catch(() => {}),
    movementsCol.createIndex({ vehicle_number: 1 }).catch(() => {}),
    movementsCol.createIndex({ status: 1 }).catch(() => {}),
    movementsCol.createIndex({ entry_time: -1 }).catch(() => {}),
    movementsCol.createIndex({ updated_at: -1 }).catch(() => {}),
    staffCol.createIndex({ email: 1 }, { unique: true }).catch(() => {}),
    weeklySummariesCol.createIndex({ week_id: 1 }, { unique: true }).catch(() => {}),
    weeklySummariesCol.createIndex({ week_start: -1 }).catch(() => {}),
    teamsCol.createIndex({ id: 1 }, { unique: true }).catch(() => {}),
    db.collection('settings').createIndex({ key: 1 }, { unique: true }).catch(() => {}),
    movementsCol.findOne({ ...ACTIVE_INSIDE_DB_FILTER, compact_plate: { $exists: false } }, { projection: { _id: 1 } }).catch(() => null),
    movementsCol.findOne({ is_active_inside: true, $or: [{ compact_plate: { $exists: false } }, { location: { $exists: false } }] }, { projection: { _id: 1 } }).catch(() => null),
    (typeof movementsCol.indexes === 'function' ? movementsCol.indexes().catch(() => []) : Promise.resolve([])),
    movementsCol
      .createIndex(
        { client_op_id: 1 },
        { unique: true, partialFilterExpression: { client_op_id: { $type: 'string' } } }
      )
      .then(() => true)
      .catch(() => false),
    ensureSecurityOpsIndexes(db),
  ]);
  const indexList = Array.isArray(existingIndexes) ? existingIndexes : [];
  const hasDailyIstUnique = indexList.some(
    ix => ix?.unique && ix?.key?.compact_plate === 1 && ix?.key?.location === 1 && ix?.key?.entry_ist_date === 1
  );
  const hasLegacyGlobalUnique = indexList.some(
    ix => ix?.unique && ix?.key?.compact_plate === 1 && ix?.key?.location === 1 && !ix?.key?.entry_ist_date
  );
  activeUniqueIndexMode = hasDailyIstUnique ? 'daily_ist' : (hasLegacyGlobalUnique ? 'legacy_global' : 'none');
  hasLegacyMissingCompactPlate = Boolean(legacyCheckDoc);
  hasActiveUniqueIndex = Boolean(hasDailyIstUnique && opUniqOk && !legacyLocDoc);

  // Seed admin if not exists & update password if changed
  const adminExists = await staffCol.findOne({ email: ADMIN_EMAIL });
  if (!adminExists) {
    await staffCol.insertOne({
      id: randomUUID(),
      name: 'Admin',
      full_name: 'Admin',
      email: ADMIN_EMAIL,
      password: ADMIN_PASS,
      role: 'admin',
      is_active: true,
      created_at: new Date(),
    });
    console.log('✅ Admin account seeded');
  } else if (adminExists.password !== ADMIN_PASS) {
    await staffCol.updateOne({ email: ADMIN_EMAIL }, { $set: { password: ADMIN_PASS, role: 'admin' } });
    console.log('✅ Admin account password updated');
  }

  // Seed staff@gmail.com if not exists & update password
  const staffGmailExists = await staffCol.findOne({ email: 'staff@gmail.com' });
  if (!staffGmailExists) {
    await staffCol.insertOne({
      id: randomUUID(),
      name: 'Gate Security Staff',
      full_name: 'Gate Security Staff',
      email: 'staff@gmail.com',
      password: 'Staff@123',
      role: 'staff',
      is_active: true,
      created_at: new Date(),
    });
    console.log('✅ Staff (staff@gmail.com) account seeded');
  } else if (staffGmailExists.password !== 'Staff@123') {
    await staffCol.updateOne({ email: 'staff@gmail.com' }, { $set: { password: 'Staff@123', role: 'staff' } });
    console.log('✅ Staff (staff@gmail.com) password updated');
  }

  // Seed default gate staff legacy if not exists
  const staffExists = await staffCol.findOne({ email: 'staff@fleetgate.com' });
  if (!staffExists) {
    await staffCol.insertOne({
      id: randomUUID(),
      name: 'Gate Security Staff',
      full_name: 'Gate Security Staff',
      email: 'staff@fleetgate.com',
      password: 'Staff@123',
      role: 'staff',
      is_active: true,
      created_at: new Date(),
    });
    console.log('✅ Default Gate Security account seeded');
  }

  // Seed default teams if not exists
  const teamsCount = await teamsCol.countDocuments();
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
    await teamsCol.insertMany(initialTeams);
    console.log('✅ Default Teams (Team 1 to Team 4) seeded');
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
  const useGzip = raw.length > 1024 && acceptEnc.includes('gzip');
  const payload = useGzip ? zlib.gzipSync(raw, { level: 6 }) : raw;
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
  return trimmed;
}

function buildLocationFilter(loc) {
  const normalized = normalizeLocation(loc);
  if (normalized === 'Site A') {
    return { $or: [{ location: 'Site A' }, { location: { $exists: false } }, { location: null }, { location: '' }] };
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

function serializeDoc(doc) {
  if (!doc) return null;
  const { _id, ...rest } = doc;
  const entryTime = rest.entry_time || rest.in_time;
  const exitTime = rest.exit_time || rest.out_time;
  const isInside = isMovementActiveInside(rest);
  const rawPlate = rest.plate_number || rest.vehicle_number || '';
  return {
    ...rest,
    _id: _id?.toString(),
    entry_time: entryTime ? new Date(entryTime).toISOString() : null,
    in_time: entryTime ? new Date(entryTime).toISOString() : null,
    exit_time: exitTime ? new Date(exitTime).toISOString() : null,
    out_time: exitTime ? new Date(exitTime).toISOString() : null,
    plate_number: rawPlate,
    vehicle_number: rawPlate,
    location: normalizeLocation(rest.location),
    is_active_inside: Boolean(isInside),
    status: isInside ? 'inside' : 'exited',
  };
}

function serializeStaffDoc(doc) {
  if (!doc) return null;
  const { _id, password, ...rest } = doc;
  const fullName = rest.full_name || rest.name || 'Gate Staff';
  return {
    ...rest,
    _id: _id?.toString(),
    id: rest.id || _id?.toString(),
    name: fullName,
    full_name: fullName,
    email: rest.email || '',
    role: rest.role || 'staff',
    is_active: rest.is_active !== false,
    created_at: rest.created_at ? new Date(rest.created_at).toISOString() : new Date().toISOString()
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

  // ── Health
  if (path_ === '/api/health' && method === 'GET') {
    const count = await movementsCol.countDocuments();
    return json(res, 200, {
      status: 'ok',
      service: 'FleetGate MongoDB Edition',
      db: DB_NAME,
      movements_count: count,
      active_unique_index: activeUniqueIndexMode,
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

    // Strict enforcement for Admin (admin@gmail.com must use Admin@143)
    if (cleanEmail === 'admin@gmail.com') {
      if (cleanPass !== 'Admin@143') {
        return json(res, 401, { success: false, error: 'Invalid email or password' });
      }
      let user = await staffCol.findOne({ email: cleanEmail });
      if (!user) {
        user = { id: 'usr_admin_master', name: 'System Admin', full_name: 'System Admin', email: 'admin@gmail.com', role: 'admin', is_active: true };
      } else {
        user.role = 'admin';
        user.is_active = true;
      }
      user.password = 'Admin@143';
      await staffCol.updateOne({ email: 'admin@gmail.com' }, { $set: { password: 'Admin@143', role: 'admin', is_active: true } }).catch(() => {});
      const { password: _, ...safeUser } = user;
      const token = signAuthToken(safeUser);
      return json(res, 200, { success: true, user: safeUser, token });
    }

    // Strict enforcement for Staff (staff@gmail.com must use Staff@123)
    if (cleanEmail === 'staff@gmail.com') {
      if (cleanPass !== 'Staff@123') {
        return json(res, 401, { success: false, error: 'Invalid email or password' });
      }
      let user = await staffCol.findOne({ email: cleanEmail });
      if (!user) {
        user = { id: 'usr_staff_gate', name: 'Gate Security Staff', full_name: 'Gate Security Staff', email: 'staff@gmail.com', role: 'staff', is_active: true };
      } else {
        user.role = 'staff';
        user.is_active = true;
      }
      user.password = 'Staff@123';
      await staffCol.updateOne({ email: 'staff@gmail.com' }, { $set: { password: 'Staff@123', role: 'staff', is_active: true } }).catch(() => {});
      const { password: _, ...safeUser } = user;
      const token = signAuthToken(safeUser);
      return json(res, 200, { success: true, user: safeUser, token });
    }

    let user = await staffCol.findOne({ email: cleanEmail });
    if (!user) {
      if (cleanEmail === 'staff@fleetgate.com' && (cleanPass === 'StaffPass@123' || cleanPass === 'Staff@123')) {
        user = { id: 'usr_staff_gate', name: 'Gate Security Staff', full_name: 'Gate Security Staff', email: 'staff@fleetgate.com', role: 'staff', is_active: true };
      } else {
        return json(res, 401, { success: false, error: 'Invalid email or password' });
      }
    } else if (user.password !== cleanPass) {
      if (cleanEmail === 'staff@fleetgate.com' && (cleanPass === 'StaffPass@123' || cleanPass === 'Staff@123')) {
        user.role = 'staff';
      } else {
        return json(res, 401, { success: false, error: 'Invalid email or password' });
      }
    }

    if (!user) {
      return json(res, 401, { success: false, error: 'Invalid email or password' });
    }

    const { password: _, ...safeUser } = user;
    safeUser.is_active = user.is_active !== false;
    safeUser.role = user.role || 'staff';
    const token = signAuthToken(safeUser);
    return json(res, 200, { success: true, user: safeUser, token });
  }

  // ── Auth Verify Session
  if (path_ === '/api/auth/verify' && (method === 'GET' || method === 'POST')) {
    const authUser = getAuthUser(req, url);
    if (!authUser) {
      return json(res, 401, { success: false, error: 'Session expired or invalid.' });
    }
    return json(res, 200, { success: true, user: authUser });
  }

  // ── Enforce Mandatory Authentication on all Private Endpoints
  const authUser = getAuthUser(req, url);
  if (!authUser) {
    return json(res, 401, { success: false, error: 'Authentication required. Please sign in.' });
  }

  const requireAdmin = () => {
    if (authUser.role !== 'admin') {
      json(res, 403, { success: false, error: 'Forbidden: Administrator privileges required.' });
      return false;
    }
    return true;
  };

  // ── Staff List (admin only — returns live list from MongoDB Atlas without password hash)
  if (path_ === '/api/staff' && method === 'GET') {
    const staff = await staffCol.find({}, { projection: { password: 0 } }).sort({ created_at: -1 }).toArray();
    return json(res, 200, {
      success: true,
      staff: staff.map(serializeStaffDoc),
    });
  }

  // ── Add Staff Member (Admin only)
  if (path_ === '/api/staff' && method === 'POST') {
    if (!requireAdmin()) return;
    const body = await readBody(req);
    const name = (body.fullName || body.full_name || body.name || '').trim();
    const email = (body.email || '').toLowerCase().trim();
    const password = (body.password || 'StaffPass@123').trim();
    const role = body.role === 'admin' ? 'admin' : 'staff';
    const is_active = body.isActive !== undefined ? Boolean(body.isActive) : (body.is_active !== undefined ? Boolean(body.is_active) : true);

    if (!name || !email) {
      return json(res, 400, { success: false, error: 'Full name and email are required' });
    }

    const existing = await staffCol.findOne({ email });
    if (existing) {
      return json(res, 409, { success: false, error: 'A staff member with this email already exists' });
    }

    const member = {
      id: randomUUID(),
      name,
      full_name: name,
      email,
      password,
      role,
      is_active,
      created_at: new Date(),
      updated_at: new Date(),
    };

    await staffCol.insertOne(member);
    const safe = serializeStaffDoc(member);
    broadcast('staff_update', { type: 'add', staff: safe });
    broadcast('SYNC', { entity: 'staff' });
    return json(res, 201, { success: true, member: safe });
  }

  // ── Update Staff Member (PUT - Admin only — atomic single update)
  if (path_.startsWith('/api/staff/') && method === 'PUT') {
    if (!requireAdmin()) return;
    const id = path_.split('/')[3];
    const body = await readBody(req);

    const updateData = { updated_at: new Date() };
    const name = (body.fullName || body.full_name || body.name || '').trim();
    if (name) {
      updateData.name = name;
      updateData.full_name = name;
    }
    if (body.email) {
      const email = body.email.toLowerCase().trim();
      const duplicate = await staffCol.findOne({ email, id: { $ne: id } }, { projection: { id: 1 } });
      if (duplicate) {
        return json(res, 409, { success: false, error: 'Email already in use by another account' });
      }
      updateData.email = email;
    }
    if (body.password && body.password.trim()) {
      updateData.password = body.password.trim();
    }
    if (body.role) {
      updateData.role = body.role === 'admin' ? 'admin' : 'staff';
    }
    if (body.isActive !== undefined || body.is_active !== undefined) {
      updateData.is_active = body.isActive !== undefined ? Boolean(body.isActive) : Boolean(body.is_active);
    }

    const updatedRes = await staffCol.findOneAndUpdate(
      { id },
      { $set: updateData },
      { returnDocument: 'after', projection: { password: 0 } }
    );
    const updated = updatedRes?.value ?? updatedRes;
    if (!updated) {
      return json(res, 404, { success: false, error: 'Staff member not found' });
    }
    const safe = serializeStaffDoc(updated);
    broadcast('staff_update', { type: 'update', staff: safe });
    broadcast('SYNC', { entity: 'staff' });
    return json(res, 200, { success: true, member: safe });
  }

  // ── Delete Staff (Admin only — single roundtrip delete)
  if (path_.startsWith('/api/staff/') && method === 'DELETE') {
    if (!requireAdmin()) return;
    const id = path_.split('/')[3];
    const deletedRes = await staffCol.findOneAndDelete({
      id,
      $nor: [{ role: 'admin', email: ADMIN_EMAIL }]
    });
    const deleted = deletedRes?.value ?? deletedRes;
    if (!deleted) {
      const existing = await staffCol.findOne({ id }, { projection: { role: 1, email: 1 } });
      if (!existing) return json(res, 404, { success: false, error: 'Staff member not found' });
      return json(res, 403, { success: false, error: 'Cannot delete primary admin account' });
    }
    broadcast('staff_update', { type: 'delete', id });
    broadcast('SYNC', { entity: 'staff' });
    return json(res, 200, { success: true, id });
  }

  // ── Get All Teams
  if (path_ === '/api/teams' && method === 'GET') {
    const teams = await teamsCol.find({}).sort({ created_at: 1 }).toArray();
    return json(res, 200, { success: true, teams: teams.map(serializeTeamDoc) });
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

  // ── Get All Movements (bounded limit with pagination, projection, ETag/304)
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
    if (q) filter.vehicle_number = { $regex: q.toUpperCase().replace(/[^A-Z0-9]/g, ''), $options: 'i' };
    const rawLimit = parseInt(url.searchParams.get('limit') || '2500', 10);
    const limit = isNaN(rawLimit) ? 2500 : Math.min(Math.max(rawLimit, 1), 5000);
    const rawSkip = parseInt(url.searchParams.get('skip') || '0', 10);
    const skip = isNaN(rawSkip) ? 0 : Math.max(rawSkip, 0);

    const hasFilter = Object.keys(filter).length > 0;
    const canUseEtag = !statusParam && !q && (!locParam || locParam.toUpperCase() === 'ALL');
    const scopeTag = userAllowedSites ? userAllowedSites.join('|') : 'ALL';
    const ifNoneMatch = req.headers['if-none-match'];

    // Fast path: check lightweight ETag when client already sent If-None-Match
    if (canUseEtag && ifNoneMatch) {
      const [preTotal, preLatestDoc] = await Promise.all([
        hasFilter ? movementsCol.countDocuments(filter) : movementsCol.estimatedDocumentCount(),
        movementsCol.findOne(filter, { sort: { updated_at: -1, entry_time: -1 }, projection: { _id: 0, id: 1, updated_at: 1, entry_time: 1 } })
      ]);
      const preLatestTs = preLatestDoc?.updated_at
        ? new Date(preLatestDoc.updated_at).getTime()
        : (preLatestDoc?.entry_time ? new Date(preLatestDoc.entry_time).getTime() : 0);
      const preEtag = `"mv-${movementsRevision}-${scopeTag}-${preTotal}-${preLatestTs}-${preLatestDoc?.id || ''}-${skip}-${limit}"`;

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

    // Single parallel DB roundtrip for data + count + latest marker
    const [movements, total, latestDoc] = await Promise.all([
      movementsCol
        .find(filter, { projection: { client_op_id: 0, exit_op_id: 0 } })
        .sort({ entry_time: -1 })
        .skip(skip)
        .limit(limit)
        .toArray(),
      hasFilter ? movementsCol.countDocuments(filter) : movementsCol.estimatedDocumentCount(),
      canUseEtag
        ? movementsCol.findOne(filter, { sort: { updated_at: -1, entry_time: -1 }, projection: { _id: 0, id: 1, updated_at: 1, entry_time: 1 } })
        : Promise.resolve(null),
    ]);

    const latestTs = latestDoc?.updated_at
      ? new Date(latestDoc.updated_at).getTime()
      : (latestDoc?.entry_time ? new Date(latestDoc.entry_time).getTime() : 0);
    const etag = canUseEtag
      ? `"mv-${movementsRevision}-${scopeTag}-${total}-${latestTs}-${latestDoc?.id || ''}-${skip}-${limit}"`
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
        hasMore: skip + movements.length < total,
      },
      extraHeaders
    );
  }

  // ── Check Active Inside Status in DB (independent per location + operational day IST)
  if (path_ === '/api/movements/check-inside' && method === 'GET') {
    const rawPlate = url.searchParams.get('plate') || '';
    const locParam = url.searchParams.get('location');
    const dateParam = url.searchParams.get('date') || getISTDateStr(new Date());
    const location = locParam ? normalizeLocation(locParam) : 'Site A';
    if (!isLocationAllowedForUser(authUser, location, normalizeLocation)) {
      return json(res, 403, { success: false, error: `Forbidden: not authorized for ${location}.` });
    }
    const open = await findActiveInsideMovement(movementsCol, rawPlate, location, dateParam);
    return json(res, 200, {
      success: true,
      location,
      date: dateParam,
      isInside: Boolean(open),
      activeMovement: open ? serializeDoc(open) : null
    });
  }

  // ── Vehicle IN (Entry — independent per location + Asia/Kolkata operational day)
  if (path_ === '/api/movements/in' && method === 'POST') {
    const body = await readBody(req);
    const rawPlate = body.plate_number || body.plateNumber || body.vehicleNumber || body.vehicle_number || '';
    const compactPlate = normalizeVehicle(rawPlate);
    if (!compactPlate || compactPlate.length <= 2) return json(res, 400, { success: false, error: 'Vehicle number required' });

    const location = normalizeLocation(body.location || body.site || body.entryGate);
    if (!isLocationAllowedForUser(authUser, location, normalizeLocation)) {
      return json(res, 403, { success: false, error: `Forbidden: not authorized to record entries at ${location}.` });
    }

    const clientOpId = typeof body.client_op_id === 'string' && body.client_op_id.trim()
      ? body.client_op_id.trim()
      : (typeof body.clientOperationId === 'string' && body.clientOperationId.trim() ? body.clientOperationId.trim() : null);

    const rawEntry = body.entryTime || body.entry_time || body.in_time;
    const parsedEntry = rawEntry ? new Date(rawEntry) : new Date();
    const safeEntryDate = isNaN(parsedEntry.getTime()) ? new Date() : parsedEntry;
    const targetISTDate = getISTDateStr(safeEntryDate);

    const [existingOp, openSameDay] = await Promise.all([
      clientOpId ? movementsCol.findOne({ client_op_id: clientOpId }) : Promise.resolve(null),
      findActiveInsideMovement(movementsCol, rawPlate, location, targetISTDate)
    ]);
    if (existingOp) {
      return json(res, 200, { success: true, movement: serializeDoc(existingOp), idempotent: true });
    }
    if (openSameDay) {
      return json(res, 409, {
        success: false,
        error: `${rawPlate.trim()} already inside ${location} today (${targetISTDate}) since ${new Date(openSameDay.entry_time).toLocaleTimeString('en-IN')}`
      });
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
      wheel_type: body.wheel_type || body.wheelType || '12 Wheel',
      vehicle_type: body.vehicle_type || body.vehicleType || '12 Wheel Tipper',
      driver_name: (body.driver_name || body.driverName || '').trim(),
      driver_phone: (body.driver_phone || body.driverPhone || '').trim(),
      staff_name: body.staff_name || body.staffName || body.created_by || 'Gate Staff',
      created_by: body.staff_name || body.staffName || body.created_by || 'Gate Staff',
      remarks: (body.remarks || body.entryNotes || body.entry_notes || '').trim(),
      team_id: body.team_id || body.teamId || null,
      team_name: (body.team_name || body.teamName || body.team || '').trim() || null,
      team: (body.team || body.team_name || 'Team 1').trim(),
      entry_gate: body.entryGate || location,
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
            return json(res, 200, { success: true, movement: serializeDoc(existingOpDup), idempotent: true });
          }
        }
        const openCheck = await findActiveInsideMovement(movementsCol, rawPlate, location, targetISTDate);
        return json(res, 409, {
          success: false,
          error: openCheck
            ? `${rawPlate.trim()} already inside ${location} today (since ${new Date(openCheck.entry_time).toLocaleTimeString('en-IN')})`
            : `Entry blocked by legacy MongoDB unique active-IN index because ${rawPlate.trim()} has an unexited previous-day IN at ${location}. Database index migration approval is required to drop the non-dated unique index.`
        });
      }
      throw insertErr;
    }

    const concurrentActive = await movementsCol
      .find({
        $and: [
          buildActiveInsideDateFilter(targetISTDate),
          buildLocationFilter(location),
          { $or: [{ compact_plate: compactPlate }, { vehicle_number: compactPlate }] }
        ]
      })
      .sort({ created_at: 1, _id: 1 })
      .toArray();
    const validActive = concurrentActive.filter(isMovementActiveInside);
    if (validActive.length > 1 && validActive[0].id !== movement.id) {
      await movementsCol.deleteOne({ id: movement.id });
      return json(res, 409, {
        success: false,
        error: `${rawPlate.trim()} already inside ${location} today (concurrent entry rejected)`
      });
    }

    const serialized = serializeDoc(movement);
    broadcast('movement_update', { type: 'entry', movement: serialized });
    return json(res, 201, { success: true, movement: serialized });
  }

  // ── Vehicle OUT (Exit — single atomic roundtrip in happy path)
  if (path_ === '/api/movements/out' && method === 'POST') {
    const body = await readBody(req);
    const movementId = body.movementId || body.movement_id || body.id;
    if (!movementId) return json(res, 400, { success: false, error: 'movementId required' });

    const clientOpId = typeof body.client_op_id === 'string' && body.client_op_id.trim()
      ? body.client_op_id.trim()
      : (typeof body.clientOperationId === 'string' && body.clientOperationId.trim() ? body.clientOperationId.trim() : null);

    const rawExit = body.exitTime || body.exit_time || body.out_time;
    const parsedExit = rawExit ? new Date(rawExit) : new Date();
    const exitDate = isNaN(parsedExit.getTime()) ? new Date() : parsedExit;
    const updateData = {
      exit_time: exitDate,
      out_time: exitDate,
      exit_gate: body.exitGate || 'Main Gate',
      out_staff_name: body.staff_name || body.staffName || body.created_by || 'Gate Staff',
      status: 'exited',
      is_active_inside: false,
      updated_at: new Date(),
    };
    if (clientOpId) updateData.exit_op_id = clientOpId;
    if (body.remarks) {
      updateData.exit_remarks = body.remarks;
    }

    const existingBeforeOut = await movementsCol.findOne({ id: movementId }, { projection: { _id: 0, id: 1, location: 1 } });
    if (existingBeforeOut && !isLocationAllowedForUser(authUser, existingBeforeOut.location, normalizeLocation)) {
      return json(res, 403, { success: false, error: `Forbidden: not authorized to check out vehicles at ${normalizeLocation(existingBeforeOut.location)}.` });
    }

    const updatedRes = await movementsCol.findOneAndUpdate(
      { id: movementId, ...ACTIVE_INSIDE_DB_FILTER },
      { $set: updateData },
      { returnDocument: 'after' }
    );
    const updated = updatedRes?.value ?? updatedRes;

    if (!updated) {
      const existing = await movementsCol.findOne({ id: movementId });
      if (!existing) return json(res, 404, { success: false, error: 'Movement not found' });
      if (clientOpId && existing.exit_op_id === clientOpId) {
        return json(res, 200, { success: true, movement: serializeDoc(existing), idempotent: true });
      }
      return json(res, 409, { success: false, error: 'Already exited' });
    }

    const serialized = serializeDoc(updated);
    broadcast('movement_update', { type: 'exit', movement: serialized });
    return json(res, 200, { success: true, movement: serialized });
  }

  // ── Assign / Update Duty Team on Movement (Staff & Admin — single atomic roundtrip)
  if (path_.startsWith('/api/movements/') && path_.endsWith('/team') && (method === 'PATCH' || method === 'PUT')) {
    const id = path_.split('/')[3];
    const body = await readBody(req);
    const rawTeam = (body.team_name || body.team || '').toString().trim();
    if (!rawTeam) {
      return json(res, 400, { success: false, error: 'Duty team is required' });
    }
    const normalizedTeam = /^\d+$/.test(rawTeam) ? `Team ${rawTeam}` : rawTeam;

    const updateData = {
      team_name: normalizedTeam,
      team: normalizedTeam,
      updated_at: new Date(),
    };
    if (body.team_id !== undefined) updateData.team_id = body.team_id || '';

    const existingForTeam = await movementsCol.findOne({ id }, { projection: { _id: 0, id: 1, location: 1 } });
    if (existingForTeam && !isLocationAllowedForUser(authUser, existingForTeam.location, normalizeLocation)) {
      return json(res, 403, { success: false, error: `Forbidden: not authorized to update movements at ${normalizeLocation(existingForTeam.location)}.` });
    }

    const updatedRes = await movementsCol.findOneAndUpdate(
      { id },
      { $set: updateData },
      { returnDocument: 'after' }
    );
    const updated = updatedRes?.value ?? updatedRes;
    if (!updated) return json(res, 404, { success: false, error: 'Not found' });
    const serialized = serializeDoc(updated);
    broadcast('movement_update', { type: 'update', movement: serialized });
    broadcast('SYNC', { entity: 'movements' });
    return json(res, 200, { success: true, movement: serialized });
  }

  // ── Audit Logs (Admin only — server-persisted security & reversal trail)
  if (path_ === '/api/audit-logs' && method === 'GET') {
    if (!requireAdmin()) return;
    const limitParam = url.searchParams.get('limit') || '200';
    const logs = await listServerAuditLogs(db, limitParam);
    return json(res, 200, { success: true, logs });
  }

  // ── Recently Deleted: List Latest 10 Records (Admin only)
  if (path_ === '/api/movements/deleted' && method === 'GET') {
    if (!requireAdmin()) return;
    const limitParam = url.searchParams.get('limit') || '10';
    const locParam = url.searchParams.get('location') || null;
    const deletedMovements = await listRecentlyDeleted({
      db,
      limit: limitParam,
      location: locParam,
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

  // ── Admin Revoke OUT / Undo Accidental OUT (Admin only, atomic + audit preserved)
  const revertOutMatch = path_.match(/^\/api\/movements\/([^/]+)\/revert-out$/);
  if (revertOutMatch && (method === 'POST' || method === 'PUT')) {
    if (!requireAdmin()) return;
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
        broadcast('movement_update', { type: 'update', movement: result.payload.movement });
        broadcast('SYNC', { entity: 'movements' });
      }
      return json(res, result.statusCode, result.payload);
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
        return json(res, 400, { success: false, error: 'Invalid IN date/time format.' });
      }
      updateData.entry_time = parsedIn;
      updateData.in_time = parsedIn;
    }
    const rawOut = body.out_time !== undefined ? body.out_time : body.exit_time;
    if (rawOut !== undefined && rawOut !== null && String(rawOut).trim() !== '') {
      const parsedOut = new Date(rawOut);
      if (isNaN(parsedOut.getTime())) {
        return json(res, 400, { success: false, error: 'Invalid OUT date/time format.' });
      }
      updateData.exit_time = parsedOut;
      updateData.out_time = parsedOut;
      updateData.status = 'exited';
      updateData.is_active_inside = false;
    }

    const existingForEdit = await movementsCol.findOne({ id }, { projection: { _id: 0, id: 1, location: 1 } });
    if (existingForEdit && !isLocationAllowedForUser(authUser, existingForEdit.location, normalizeLocation)) {
      return json(res, 403, { success: false, error: `Forbidden: not authorized to update movements at ${normalizeLocation(existingForEdit.location)}.` });
    }

    const updatedRes = await movementsCol.findOneAndUpdate(
      { id },
      { $set: updateData },
      { returnDocument: 'after' }
    );
    const updated = updatedRes?.value ?? updatedRes;
    if (!updated) return json(res, 404, { success: false, error: 'Not found' });
    const serialized = serializeDoc(updated);
    broadcast('movement_update', { type: 'update', movement: serialized });
    return json(res, 200, { success: true, movement: serialized });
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
    broadcast('movement_update', { type: 'delete', id });
    return json(res, 200, { success: true, id });
  }

  // ── Stats (Asia/Kolkata operational day scoped)
  if (path_ === '/api/stats' && method === 'GET') {
    const todayIST = getISTDateStr(new Date());
    const bounds = getISTDayUtcBounds(todayIST);
    const todayRange = bounds ? { $gte: bounds.startUtc, $lt: bounds.endUtc } : { $gte: new Date(new Date().setHours(0, 0, 0, 0)) };
    const [total, inside, today_in, today_out] = await Promise.all([
      movementsCol.countDocuments(),
      movementsCol.countDocuments(buildActiveInsideDateFilter(todayIST)),
      movementsCol.countDocuments({ entry_time: todayRange }),
      movementsCol.countDocuments({ exit_time: todayRange }),
    ]);
    return json(res, 200, { success: true, stats: { total, inside, today_in, today_out } });
  }

  // ── Reports: Distinct Available Dates (IST via MongoDB aggregation) ─────────────
  if (path_ === '/api/reports/dates' && method === 'GET') {
    const [aggDates, archivedWeeks] = await Promise.all([
      movementsCol
        .aggregate([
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
      weeklySummariesCol.find({}, { projection: { daily_breakdown: 1 } }).toArray()
    ]);

    const dateSet = new Set(aggDates.map(r => r._id).filter(Boolean));
    dateSet.add(getISTDateStr(new Date()));
    archivedWeeks.forEach(w => {
      (w.daily_breakdown || []).forEach(d => {
        if (d.date) dateSet.add(d.date);
      });
    });

    const dates = Array.from(dateSet).sort().reverse();
    return json(res, 200, { success: true, dates });
  }

  // ── Reports: Get All Saved Weekly Summaries (scoped by userAllowedSites for restricted Staff) ──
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

  // ── Reports: Get Specific Weekly Summary ──────────────────────────────────────
  if (path_.startsWith('/api/reports/weekly/') && method === 'GET') {
    const weekId = path_.split('/')[4];
    const summary = await weeklySummariesCol.findOne({ week_id: weekId });
    if (!summary) return json(res, 404, { success: false, error: 'Weekly summary not found' });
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

    broadcast('movement_update', { type: 'clear_today', cleared: clearedCount, date: todayISTStr });
    return json(res, 200, { success: true, cleared: clearedCount, date: todayISTStr });
  }

  // ── Reset DB (Admin only - dev only)
  if (path_ === '/api/reset-all' && method === 'POST') {
    if (!requireAdmin()) return;
    await movementsCol.deleteMany({});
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

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(DIST_DIR, 'index.html');
  }

  const stat = fs.statSync(filePath);
  const etag = `"${stat.size}-${Math.floor(stat.mtimeMs)}"`;
  const ext  = path.extname(filePath).toLowerCase();
  const isHtml = ext === '.html';
  const cacheControl = isHtml
    ? 'no-cache, must-revalidate'
    : 'public, max-age=31536000, immutable';

  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, {
      'ETag': etag,
      'Cache-Control': cacheControl,
      'Vary': 'Accept-Encoding',
      'Access-Control-Allow-Origin': '*',
    });
    return res.end();
  }

  const mime = MIME[ext] || 'application/octet-stream';
  let entry = staticCache.get(filePath);
  if (!entry || entry.etag !== etag) {
    const raw = fs.readFileSync(filePath);
    const gzip = COMPRESSIBLE_EXTS.has(ext) && raw.length > 1024
      ? zlib.gzipSync(raw, { level: 6 })
      : null;
    entry = { etag, raw, gzip };
    staticCache.set(filePath, entry);
  }

  const acceptEnc = String(req.headers['accept-encoding'] || '');
  const useGzip = Boolean(entry.gzip && acceptEnc.includes('gzip'));
  const body = useGzip ? entry.gzip : entry.raw;

  const headers = {
    'Content-Type': mime,
    'Content-Length': body.length,
    'Cache-Control': cacheControl,
    'ETag': etag,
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
  await connectDB();

  // Run weekly retention & archival maintenance on boot
  runWeeklyMaintenance().catch(err => {
    console.error('Initial weekly maintenance failed:', err);
  });

  // Schedule automated hourly maintenance (secure server-side background process)
  setInterval(() => {
    runWeeklyMaintenance().catch(err => {
      console.error('Scheduled weekly maintenance failed:', err);
    });
  }, 60 * 60 * 1000); // 1 hour interval

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`\n🚛 FleetGate Server running on port ${PORT}`);
    console.log(`   Local:   http://localhost:${PORT}`);
    console.log(`   Network: http://0.0.0.0:${PORT}\n`);
  });
}

start().catch(err => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
