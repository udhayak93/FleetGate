// lib/authSecurity.js
// Shared authentication, password hashing, RBAC, site-access enforcement,
// and permanent Admin lifecycle & audit helpers for server.js & api/index.js.

import crypto, { randomUUID } from 'crypto';
import { recordServerAuditLog } from './movementSecurityOps.js';

export const TEMP_ADMIN_DURATION_HOURS = null;
export const TEMP_ADMIN_DURATION_MS = null;
export const TEMP_ADMIN_INITIAL_PASSWORD = 'admin@123';

export function hashPassword(plainPassword) {
  const raw = String(plainPassword || '');
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(raw, salt, 64).toString('hex');
  return `fg_scrypt$${salt}$${derived}`;
}

export function verifyPassword(plainPassword, storedPassword) {
  const plain = String(plainPassword ?? '');
  const stored = String(storedPassword ?? '');
  if (!stored) return false;
  if (stored.startsWith('fg_scrypt$')) {
    const parts = stored.split('$');
    if (parts.length !== 3) return false;
    const [, salt, expectedHex] = parts;
    try {
      const derived = crypto.scryptSync(plain, salt, 64);
      const expected = Buffer.from(expectedHex, 'hex');
      if (derived.length !== expected.length) return false;
      return crypto.timingSafeEqual(derived, expected);
    } catch {
      return false;
    }
  }
  return stored === plain;
}

export function normalizeUserRole(role) {
  const r = String(role || '').trim().toLowerCase();
  if (r === 'admin') return 'admin';
  if (r === 'user' || r === 'viewer' || r === 'readonly' || r === 'read-only') return 'user';
  if (r === 'permit' || r === 'permit_team' || r === 'permit-team' || r === 'verifier') return 'permit';
  return 'staff';
}

export function sanitizeAllowedSites(rawSites, assignedSite, normalizeLocation) {
  if (Array.isArray(rawSites)) {
    const hasAll = rawSites.some(s => String(s || '').trim().toUpperCase() === 'ALL');
    if (hasAll || rawSites.length === 0) return null;
    const cleaned = Array.from(
      new Set(
        rawSites
          .map(s => (normalizeLocation ? normalizeLocation(s) : String(s || '').trim()))
          .filter(Boolean)
      )
    );
    return cleaned.length > 0 ? cleaned : null;
  }
  if (typeof assignedSite === 'string' && assignedSite.trim()) {
    if (assignedSite.trim().toUpperCase() === 'ALL') return null;
    const norm = normalizeLocation ? normalizeLocation(assignedSite) : assignedSite.trim();
    return norm ? [norm] : null;
  }
  return null;
}

export function isPermanentAdminUser(user) {
  if (!user) return false;
  return normalizeUserRole(user.role) === 'admin' && !user.is_temporary_admin;
}

// 7-day automatic expiration has been permanently removed; Admin access remains active until manually revoked.
export function isTemporaryAdminExpired() {
  return false;
}

export function serializeStaffDoc(doc) {
  if (!doc) return null;
  const { _id, password, in_staff_password, ...rest } = doc;
  const fullName = rest.full_name || rest.name || 'Gate Staff';
  const role = normalizeUserRole(rest.role);
  const isTemp = Boolean(rest.is_temporary_admin);
  const staffMode = role === 'staff' && (rest.staff_mode === 'in' || rest.staff_mode === 'out') ? rest.staff_mode : null;
  const allowedSites = Array.isArray(rest.allowed_sites) && rest.allowed_sites.length > 0 ? rest.allowed_sites : null;
  const { expires_at: _ignoredExp, expired_at: _ignoredExpAt, duration_hours: _ignoredDur, ...cleanRest } = rest;
  return {
    ...cleanRest,
    _id: _id?.toString(),
    id: rest.id || _id?.toString(),
    name: fullName,
    full_name: fullName,
    email: rest.email || '',
    role,
    is_active: rest.is_active !== false,
    is_temporary_admin: isTemp,
    can_verify_permit: role === 'permit' || (role === 'admin' && !isTemp),
    ...(staffMode ? { staff_mode: staffMode, allowed_sections: staffMode === 'in' ? ['in'] : ['in', 'out'] } : {}),
    permissions_scope: isTemp
      ? 'delete_vehicles_only'
      : (role === 'permit'
        ? 'permit_verification_only'
        : (staffMode === 'in'
          ? 'staff_in_only'
          : (staffMode === 'out' ? 'staff_out_only' : null))),
    must_change_password: isTemp ? false : Boolean(rest.must_change_password),
    ...(allowedSites ? { allowed_sites: allowedSites } : { allowed_sites: null }),
    ...(rest.assigned_site ? { assigned_site: rest.assigned_site } : {}),
    ...(rest.last_login_at ? { last_login_at: new Date(rest.last_login_at).toISOString() } : {}),
    ...(rest.last_activity_at ? { last_activity_at: new Date(rest.last_activity_at).toISOString() } : {}),
    ...(rest.password_changed_at ? { password_changed_at: new Date(rest.password_changed_at).toISOString() } : {}),
    ...(rest.deactivated_at ? { deactivated_at: new Date(rest.deactivated_at).toISOString() } : {}),
    created_at: rest.created_at ? new Date(rest.created_at).toISOString() : new Date().toISOString()
  };
}

export function signAuthToken(user, authSecret) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const now = Date.now();
  const exp = now + 365 * 24 * 60 * 60 * 1000;
  const payload = Buffer.from(JSON.stringify({
    id: user.id || randomUUID(),
    email: user.email,
    role: normalizeUserRole(user.role),
    name: user.full_name || user.name || '',
    ...(user.auth_mode ? { auth_mode: user.auth_mode } : {}),
    ...(user.staff_mode ? { staff_mode: user.staff_mode } : {}),
    ...(user.permissions_scope ? { permissions_scope: user.permissions_scope } : {}),
    ...(user.dashboard_scope ? { dashboard_scope: user.dashboard_scope } : {}),
    ...(user.is_temporary_admin ? { is_temporary_admin: true } : {}),
    ...(user.must_change_password ? { must_change_password: true } : {}),
    ...(Array.isArray(user.allowed_sites) && user.allowed_sites.length > 0 ? { allowed_sites: user.allowed_sites } : {}),
    ...(user.assigned_site ? { assigned_site: user.assigned_site } : {}),
    iat: now,
    exp
  })).toString('base64url');
  const signature = crypto.createHmac('sha256', authSecret).update(`${header}.${payload}`).digest('base64url');
  return `fg_${header}.${payload}.${signature}`;
}

export function verifySignedToken(req, url, authSecret) {
  let token = null;
  const authHeader = req.headers['authorization'] || req.headers['Authorization'];
  if (authHeader) {
    token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : authHeader.trim();
  } else if (url && url.searchParams) {
    token = url.searchParams.get('token');
  }
  if (!token || !token.startsWith('fg_')) return null;

  const raw = token.slice(3);
  const parts = raw.split('.');
  if (parts.length !== 3) return null;

  const [header, payload, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', authSecret).update(`${header}.${payload}`).digest('base64url');
  try {
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (data.exp && Date.now() >= data.exp) return null;
    return data;
  } catch {
    return null;
  }
}

export async function normalizePermanentAdminIfAutoExpired({ staffCol, userDoc, now = new Date() }) {
  if (!userDoc || !userDoc.is_temporary_admin) return userDoc;
  const wasAutoExpired = Boolean((userDoc.expired_logged || userDoc.expired_at) && !userDoc.deactivated_at);
  const hasLegacyExpiryFields = Boolean(userDoc.expires_at || userDoc.duration_hours || userDoc.expired_at || userDoc.expired_logged);
  if (!wasAutoExpired && !hasLegacyExpiryFields) return userDoc;

  const updateFields = {
    expires_at: null,
    expired_at: null,
    expired_logged: false,
    duration_hours: null,
    updated_at: now
  };
  if (wasAutoExpired && userDoc.is_active === false) {
    updateFields.is_active = true;
  }
  await staffCol.updateOne({ id: userDoc.id }, { $set: updateFields }).catch(() => {});
  return { ...userDoc, ...updateFields };
}

export async function expireTemporaryAdminIfNeeded() {
  // 7-day automatic expiration removed: Admin accounts never auto-expire.
  return false;
}

export async function authenticateRequest({ req, url, db, staffCol, authSecret, adminEmail, normalizeLocation }) {
  const tokenData = verifySignedToken(req, url, authSecret);
  if (!tokenData) {
    return { ok: false, statusCode: 401, code: 'UNAUTHORIZED', error: 'Authentication required. Please sign in.' };
  }

  const emailLower = String(tokenData.email || '').toLowerCase().trim();
  const lookupOr = [];
  if (tokenData.id) lookupOr.push({ id: tokenData.id });
  if (emailLower) lookupOr.push({ email: emailLower });

  const [dbUser, sessionControl] = await Promise.all([
    lookupOr.length > 0 ? staffCol.findOne({ $or: lookupOr }) : null,
    db && typeof db.collection === 'function'
      ? db.collection('settings').findOne({ key: 'global_session_control' }, { projection: { revoked_before_ms: 1 } }).catch(() => null)
      : null
  ]);

  const revokedBeforeMs = Number(sessionControl?.revoked_before_ms || 0);
  if (revokedBeforeMs > 0 && (!tokenData.iat || Number(tokenData.iat) < revokedBeforeMs)) {
    return {
      ok: false,
      statusCode: 401,
      code: 'SESSION_REVOKED',
      error: 'All application sessions were logged out. Please sign in again.'
    };
  }

  if (!dbUser) {
    return { ok: false, statusCode: 401, code: 'ACCOUNT_NOT_FOUND', error: 'Session is no longer valid. Please sign in again.' };
  }

  const now = new Date();
  const activeDbUser = await normalizePermanentAdminIfAutoExpired({ staffCol, userDoc: dbUser, now });

  if (activeDbUser.is_active === false) {
    return {
      ok: false,
      statusCode: 401,
      code: 'ACCOUNT_DEACTIVATED',
      error: 'Account has been deactivated. Please contact your Administrator.'
    };
  }

  // Throttled activity tracking (max 1 write/60s) for Delete-Only Admin auditing
  if (activeDbUser.is_temporary_admin) {
    const lastActMs = activeDbUser.last_activity_at ? new Date(activeDbUser.last_activity_at).getTime() : 0;
    if (!lastActMs || now.getTime() - lastActMs >= 60000) {
      staffCol.updateOne({ id: activeDbUser.id }, { $set: { last_activity_at: now } }).catch(() => {});
    }
  }

  const allowedSites = sanitizeAllowedSites(activeDbUser.allowed_sites, activeDbUser.assigned_site, normalizeLocation);
  const normalizedRole = normalizeUserRole(activeDbUser.role);
  const staffMode = normalizedRole === 'staff' && (tokenData.staff_mode === 'in' || tokenData.staff_mode === 'out')
    ? tokenData.staff_mode
    : null;
  const authUser = {
    id: activeDbUser.id,
    email: activeDbUser.email,
    role: normalizedRole,
    name: activeDbUser.full_name || activeDbUser.name || '',
    full_name: activeDbUser.full_name || activeDbUser.name || '',
    is_active: true,
    is_temporary_admin: Boolean(activeDbUser.is_temporary_admin),
    ...(staffMode ? { staff_mode: staffMode, allowed_sections: staffMode === 'in' ? ['in'] : ['in', 'out'] } : {}),
    ...(tokenData.auth_mode ? { auth_mode: tokenData.auth_mode } : {}),
    permissions_scope: activeDbUser.is_temporary_admin
      ? 'delete_vehicles_only'
      : (normalizedRole === 'permit'
        ? 'permit_verification_only'
        : (staffMode === 'in'
          ? 'staff_in_only'
          : (staffMode === 'out' ? 'staff_out_only' : null))),
    must_change_password: activeDbUser.is_temporary_admin ? false : Boolean(activeDbUser.must_change_password),
    ...(allowedSites ? { allowed_sites: allowedSites } : {}),
    ...(activeDbUser.assigned_site ? { assigned_site: activeDbUser.assigned_site } : {})
  };

  return { ok: true, user: authUser, dbUser: activeDbUser };
}

export async function revokeAllSessions({ db, authUser, reason = 'Manual logout for all FleetGate applications' }) {
  if (!authUser || authUser.role !== 'admin' || authUser.is_temporary_admin) {
    return {
      statusCode: 403,
      payload: { success: false, error: 'Forbidden: Only a full Administrator can force-logout all sessions.' }
    };
  }
  const nowMs = Date.now();
  const now = new Date(nowMs);
  await db.collection('settings').updateOne(
    { key: 'global_session_control' },
    {
      $set: {
        key: 'global_session_control',
        revoked_before_ms: nowMs,
        revoked_at: now,
        revoked_by: authUser.email || authUser.name || 'Admin',
        reason,
        updated_at: now
      }
    },
    { upsert: true }
  );
  await recordServerAuditLog(db, {
    timestamp: now,
    actor: `${authUser.full_name || authUser.name || 'Admin'} (${authUser.email || 'admin'})`,
    actor_email: authUser.email || '',
    action: 'ALL_SESSIONS_LOGGED_OUT',
    target: 'ALL_APPLICATIONS',
    details: `Administrator revoked all active FleetGate sessions (${reason}). Cut-off epoch: ${nowMs}.`,
    severity: 'warning'
  });
  return {
    statusCode: 200,
    payload: {
      success: true,
      revoked_before_ms: nowMs,
      revoked_at: now.toISOString(),
      message: 'All active FleetGate sessions have been logged out.'
    }
  };
}

export async function handleCreateTempAdmin({ db, staffCol, authUser, body, randomUUIDFn = randomUUID }) {
  if (!authUser || authUser.role !== 'admin' || authUser.is_temporary_admin) {
    return {
      statusCode: 403,
      payload: { success: false, error: 'Forbidden: Only a full Administrator can create this Admin account.' }
    };
  }

  const fullName = String(body?.fullName || body?.full_name || body?.name || 'Delete-Only Admin').trim() || 'Delete-Only Admin';
  const email = String(body?.email || 'temp.admin@fleetgate.com').toLowerCase().trim();
  if (!email || !email.includes('@')) {
    return { statusCode: 400, payload: { success: false, error: 'A valid email address is required.' } };
  }

  const now = new Date();
  const existing = await staffCol.findOne({ email });
  if (existing) {
    if (!existing.is_temporary_admin) {
      return { statusCode: 409, payload: { success: false, error: 'An existing permanent account already uses this email.' } };
    }
    const normalizedExisting = await normalizePermanentAdminIfAutoExpired({ staffCol, userDoc: existing, now });
    if (normalizedExisting.is_active !== false) {
      return { statusCode: 409, payload: { success: false, error: 'An active Admin account with this email already exists.' } };
    }
    // Reactivate existing manually-deactivated Delete-Only Admin without 7-day expiry or creating duplicates
    const updatedFields = {
      name: fullName,
      full_name: fullName,
      password: hashPassword(TEMP_ADMIN_INITIAL_PASSWORD),
      role: 'admin',
      is_active: true,
      is_temporary_admin: true,
      permissions_scope: 'delete_vehicles_only',
      must_change_password: false,
      duration_hours: null,
      created_at: now,
      expires_at: null,
      expired_at: null,
      expired_logged: false,
      deactivated_at: null,
      deactivated_by: null,
      password_changed_at: null,
      created_by: authUser.name || authUser.full_name || 'Admin',
      created_by_email: authUser.email || '',
      updated_at: now
    };
    await staffCol.updateOne({ id: existing.id }, { $set: updatedFields });
    const freshDoc = await staffCol.findOne({ id: existing.id }, { projection: { password: 0 } });
    await recordServerAuditLog(db, {
      timestamp: now,
      actor: `${authUser.name || 'Admin'} (${authUser.email || 'admin'})`,
      actor_email: authUser.email || '',
      action: 'TEMP_ADMIN_CREATED',
      target: `${fullName} (${email})`,
      details: `Administrator created/reactivated permanent Delete-Vehicles-Only Admin ${email} (active until manually revoked). Password set to ${TEMP_ADMIN_INITIAL_PASSWORD}.`,
      severity: 'warning'
    });
    return { statusCode: 201, payload: { success: true, member: serializeStaffDoc(freshDoc) } };
  }

  const member = {
    id: randomUUIDFn(),
    name: fullName,
    full_name: fullName,
    email,
    password: hashPassword(TEMP_ADMIN_INITIAL_PASSWORD),
    role: 'admin',
    is_active: true,
    is_temporary_admin: true,
    permissions_scope: 'delete_vehicles_only',
    must_change_password: false,
    duration_hours: null,
    created_at: now,
    expires_at: null,
    expired_logged: false,
    created_by: authUser.name || authUser.full_name || 'Admin',
    created_by_email: authUser.email || '',
    updated_at: now
  };

  await staffCol.insertOne(member);
  await recordServerAuditLog(db, {
    timestamp: now,
    actor: `${authUser.name || 'Admin'} (${authUser.email || 'admin'})`,
    actor_email: authUser.email || '',
    action: 'TEMP_ADMIN_CREATED',
    target: `${fullName} (${email})`,
    details: `Administrator created permanent Delete-Vehicles-Only Admin ${email} (active until manually revoked). Password set to ${TEMP_ADMIN_INITIAL_PASSWORD}.`,
    severity: 'warning'
  });

  return { statusCode: 201, payload: { success: true, member: serializeStaffDoc(member) } };
}

export async function handleDeactivateTempAdmin({ db, staffCol, authUser, id }) {
  if (!authUser || authUser.role !== 'admin' || authUser.is_temporary_admin) {
    return {
      statusCode: 403,
      payload: { success: false, error: 'Forbidden: Only a full Administrator can deactivate this Admin account.' }
    };
  }
  const target = await staffCol.findOne({ id });
  if (!target) {
    return { statusCode: 404, payload: { success: false, error: 'Account not found.' } };
  }
  if (!target.is_temporary_admin) {
    return { statusCode: 400, payload: { success: false, error: 'Target account is not a Delete-Only Admin.' } };
  }

  const now = new Date();
  await staffCol.updateOne(
    { id },
    {
      $set: {
        is_active: false,
        deactivated_at: now,
        deactivated_by: authUser.email || authUser.name || 'Admin',
        updated_at: now
      }
    }
  );
  const updated = await staffCol.findOne({ id }, { projection: { password: 0 } });
  await recordServerAuditLog(db, {
    timestamp: now,
    actor: `${authUser.name || 'Admin'} (${authUser.email || 'admin'})`,
    actor_email: authUser.email || '',
    action: 'TEMP_ADMIN_DEACTIVATED',
    target: `${target.full_name || target.name} (${target.email})`,
    details: `Administrator manually deactivated Delete-Only Admin ${target.email}.`,
    severity: 'danger'
  });
  return { statusCode: 200, payload: { success: true, member: serializeStaffDoc(updated) } };
}

export async function handleChangePassword({ db, staffCol, authUser, body, authSecret }) {
  if (!authUser || !authUser.id) {
    return { statusCode: 401, payload: { success: false, error: 'Authentication required.' } };
  }
  if (authUser.role === 'user') {
    return { statusCode: 403, payload: { success: false, code: 'READ_ONLY_USER', error: 'Forbidden: Read-only User accounts cannot modify account settings.' } };
  }
  if (authUser.is_temporary_admin) {
    return { statusCode: 403, payload: { success: false, code: 'TEMP_ADMIN_DELETE_ONLY', error: 'Forbidden: Temporary Admin accounts cannot modify passwords or account settings.' } };
  }

  const currentPassword = String(body?.currentPassword || body?.current_password || '').trim();
  const newPassword = String(body?.newPassword || body?.new_password || '').trim();

  if (!currentPassword || !newPassword) {
    return { statusCode: 400, payload: { success: false, error: 'Current password and new password are required.' } };
  }
  if (newPassword.length < 6) {
    return { statusCode: 400, payload: { success: false, error: 'New password must be at least 6 characters long.' } };
  }
  if (newPassword === TEMP_ADMIN_INITIAL_PASSWORD) {
    return { statusCode: 400, payload: { success: false, error: `New password cannot be the initial default password (${TEMP_ADMIN_INITIAL_PASSWORD}).` } };
  }
  if (newPassword === currentPassword) {
    return { statusCode: 400, payload: { success: false, error: 'New password must be different from your current password.' } };
  }

  const dbUser = await staffCol.findOne({ id: authUser.id });
  if (!dbUser) {
    return { statusCode: 404, payload: { success: false, error: 'Account not found.' } };
  }
  if (dbUser.is_active === false) {
    return { statusCode: 403, payload: { success: false, error: 'Account is deactivated.' } };
  }
  if (!verifyPassword(currentPassword, dbUser.password)) {
    return { statusCode: 401, payload: { success: false, error: 'Current password is incorrect.' } };
  }

  const now = new Date();
  await staffCol.updateOne(
    { id: dbUser.id },
    {
      $set: {
        password: hashPassword(newPassword),
        must_change_password: false,
        password_changed_at: now,
        updated_at: now
      }
    }
  );

  const updatedDoc = await staffCol.findOne({ id: dbUser.id }, { projection: { password: 0 } });
  const safeUser = serializeStaffDoc(updatedDoc);
  const newToken = signAuthToken(safeUser, authSecret);

  await recordServerAuditLog(db, {
    timestamp: now,
    actor: `${safeUser.full_name} (${safeUser.email})`,
    actor_email: safeUser.email,
    action: safeUser.is_temporary_admin ? 'TEMP_ADMIN_PASSWORD_CHANGED' : 'PASSWORD_CHANGED',
    target: safeUser.email,
    details: safeUser.is_temporary_admin
      ? `Temporary Admin ${safeUser.email} completed mandatory first-login password change.`
      : `User ${safeUser.email} updated account password.`,
    severity: 'info'
  });

  return { statusCode: 200, payload: { success: true, user: safeUser, token: newToken } };
}
