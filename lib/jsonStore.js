import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';

function cloneValue(val) {
  if (val === undefined) return undefined;
  return JSON.parse(JSON.stringify(val));
}

function toTimestamp(val) {
  if (val instanceof Date) return val.getTime();
  if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(val)) {
    const ms = Date.parse(val);
    return Number.isNaN(ms) ? null : ms;
  }
  return null;
}

function valuesEqual(a, b) {
  if (a === b) return true;
  if ((a === null || a === undefined) && (b === null || b === undefined)) return true;
  const tsA = toTimestamp(a);
  const tsB = toTimestamp(b);
  if (tsA !== null && tsB !== null) return tsA === tsB;
  return false;
}

function compareValues(a, b) {
  const tsA = toTimestamp(a);
  const tsB = toTimestamp(b);
  if (tsA !== null && tsB !== null) return tsA - tsB;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  const sA = a === null || a === undefined ? '' : String(a);
  const sB = b === null || b === undefined ? '' : String(b);
  return sA < sB ? -1 : sA > sB ? 1 : 0;
}

function matchesCondition(fieldVal, cond) {
  if (cond === null || cond === undefined) {
    return fieldVal === null || fieldVal === undefined;
  }
  if (cond instanceof Date || typeof cond !== 'object' || Array.isArray(cond)) {
    return valuesEqual(fieldVal, cond);
  }

  for (const [op, target] of Object.entries(cond)) {
    switch (op) {
      case '$exists': {
        const exists = fieldVal !== undefined;
        if (Boolean(target) !== exists) return false;
        break;
      }
      case '$ne': {
        if (valuesEqual(fieldVal, target)) return false;
        break;
      }
      case '$in': {
        if (!Array.isArray(target) || !target.some(v => valuesEqual(fieldVal, v))) return false;
        break;
      }
      case '$nin': {
        if (Array.isArray(target) && target.some(v => valuesEqual(fieldVal, v))) return false;
        break;
      }
      case '$gte': {
        if (fieldVal === null || fieldVal === undefined || compareValues(fieldVal, target) < 0) return false;
        break;
      }
      case '$gt': {
        if (fieldVal === null || fieldVal === undefined || compareValues(fieldVal, target) <= 0) return false;
        break;
      }
      case '$lte': {
        if (fieldVal === null || fieldVal === undefined || compareValues(fieldVal, target) > 0) return false;
        break;
      }
      case '$lt': {
        if (fieldVal === null || fieldVal === undefined || compareValues(fieldVal, target) >= 0) return false;
        break;
      }
      case '$regex': {
        const flags = typeof cond.$options === 'string' ? cond.$options : '';
        const re = target instanceof RegExp ? target : new RegExp(target, flags);
        if (typeof fieldVal !== 'string' || !re.test(fieldVal)) return false;
        break;
      }
      case '$options':
        break;
      case '$type': {
        if (target === 'string' && typeof fieldVal !== 'string') return false;
        break;
      }
      default:
        if (!valuesEqual(fieldVal, cond)) return false;
    }
  }
  return true;
}

function matchesFilter(doc, filter) {
  if (!filter || Object.keys(filter).length === 0) return true;
  for (const [key, cond] of Object.entries(filter)) {
    if (key === '$and') {
      if (!Array.isArray(cond) || !cond.every(sub => matchesFilter(doc, sub))) return false;
    } else if (key === '$or') {
      if (!Array.isArray(cond) || !cond.some(sub => matchesFilter(doc, sub))) return false;
    } else if (key === '$nor') {
      if (Array.isArray(cond) && cond.some(sub => matchesFilter(doc, sub))) return false;
    } else if (!matchesCondition(doc[key], cond)) {
      return false;
    }
  }
  return true;
}

function applyProjection(doc, projection) {
  if (!doc) return null;
  if (!projection || Object.keys(projection).length === 0) return cloneValue(doc);

  const entries = Object.entries(projection);
  const hasInclude = entries.some(([k, v]) => k !== '_id' && v);
  if (hasInclude) {
    const out = {};
    if (projection._id !== 0 && doc._id !== undefined) out._id = doc._id;
    for (const [k, v] of entries) {
      if (v && doc[k] !== undefined) out[k] = cloneValue(doc[k]);
    }
    return out;
  }

  const out = cloneValue(doc);
  for (const [k, v] of entries) {
    if (!v) delete out[k];
  }
  return out;
}

function sortDocs(docs, sortSpec) {
  if (!sortSpec || Object.keys(sortSpec).length === 0) return docs;
  const entries = Object.entries(sortSpec);
  return [...docs].sort((a, b) => {
    for (const [key, dir] of entries) {
      const cmp = compareValues(a[key], b[key]);
      if (cmp !== 0) return dir < 0 ? -cmp : cmp;
    }
    return 0;
  });
}

class JsonCursor {
  constructor(items, projection) {
    this._items = items;
    this._projection = projection;
    this._sortSpec = null;
    this._skip = 0;
    this._limit = null;
  }

  sort(spec) {
    this._sortSpec = spec;
    return this;
  }

  skip(n) {
    this._skip = Math.max(0, Number(n) || 0);
    return this;
  }

  limit(n) {
    this._limit = Math.max(0, Number(n) || 0);
    return this;
  }

  async toArray() {
    let list = this._sortSpec ? sortDocs(this._items, this._sortSpec) : [...this._items];
    if (this._skip > 0) list = list.slice(this._skip);
    if (this._limit !== null) list = list.slice(0, this._limit);
    return list.map(doc => applyProjection(doc, this._projection));
  }
}

class JsonCollection {
  constructor(store, name, uniqueChecks = []) {
    this._store = store;
    this._name = name;
    this._uniqueChecks = uniqueChecks;
  }

  _rows() {
    if (!Array.isArray(this._store.data[this._name])) {
      this._store.data[this._name] = [];
    }
    return this._store.data[this._name];
  }

  _enforceUniques(doc, ignoreIndex = -1) {
    const rows = this._rows();
    for (const check of this._uniqueChecks) {
      const conflict = rows.some((existing, idx) => idx !== ignoreIndex && check.matches(existing, doc));
      if (conflict) {
        const err = new Error(`E11000 duplicate key error (${check.name})`);
        err.code = 11000;
        err.keyPattern = check.keyPattern;
        throw err;
      }
    }
  }

  async createIndex() {
    return true;
  }

  find(filter = {}, opts = {}) {
    const matched = this._rows().filter(doc => matchesFilter(doc, filter));
    const cursor = new JsonCursor(matched, opts.projection);
    if (opts.sort) cursor.sort(opts.sort);
    if (opts.skip) cursor.skip(opts.skip);
    if (opts.limit) cursor.limit(opts.limit);
    return cursor;
  }

  async findOne(filter = {}, opts = {}) {
    let matched = this._rows().filter(doc => matchesFilter(doc, filter));
    if (matched.length === 0) return null;
    if (opts.sort) matched = sortDocs(matched, opts.sort);
    return applyProjection(matched[0], opts.projection);
  }

  async countDocuments(filter = {}) {
    if (!filter || Object.keys(filter).length === 0) return this._rows().length;
    return this._rows().filter(doc => matchesFilter(doc, filter)).length;
  }

  async estimatedDocumentCount() {
    return this._rows().length;
  }

  async insertOne(doc) {
    const stored = cloneValue({ _id: doc._id || randomUUID(), ...doc });
    this._enforceUniques(stored);
    this._rows().push(stored);
    this._store.save();
    return { insertedId: stored._id };
  }

  async insertMany(docs) {
    for (const doc of docs) {
      const stored = cloneValue({ _id: doc._id || randomUUID(), ...doc });
      this._enforceUniques(stored);
      this._rows().push(stored);
    }
    this._store.save();
    return { insertedCount: docs.length };
  }

  async updateOne(filter, update, opts = {}) {
    const rows = this._rows();
    const idx = rows.findIndex(doc => matchesFilter(doc, filter));
    const setFields = update?.$set ? cloneValue(update.$set) : {};
    if (idx === -1) {
      if (opts.upsert) {
        const created = cloneValue({ _id: randomUUID(), ...filter, ...setFields });
        this._enforceUniques(created);
        rows.push(created);
        this._store.save();
        return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 };
      }
      return { matchedCount: 0, modifiedCount: 0 };
    }
    const nextDoc = { ...rows[idx], ...setFields };
    this._enforceUniques(nextDoc, idx);
    rows[idx] = nextDoc;
    this._store.save();
    return { matchedCount: 1, modifiedCount: 1 };
  }

  async findOneAndUpdate(filter, update, opts = {}) {
    const rows = this._rows();
    const idx = rows.findIndex(doc => matchesFilter(doc, filter));
    if (idx === -1) return { value: null };
    const before = rows[idx];
    const setFields = update?.$set ? cloneValue(update.$set) : {};
    const after = { ...before, ...setFields };
    this._enforceUniques(after, idx);
    rows[idx] = after;
    this._store.save();
    const chosen = opts.returnDocument === 'after' ? after : before;
    return { value: applyProjection(chosen, opts.projection) };
  }

  async findOneAndDelete(filter) {
    const rows = this._rows();
    const idx = rows.findIndex(doc => matchesFilter(doc, filter));
    if (idx === -1) return { value: null };
    const [removed] = rows.splice(idx, 1);
    this._store.save();
    return { value: cloneValue(removed) };
  }

  async deleteOne(filter) {
    const rows = this._rows();
    const idx = rows.findIndex(doc => matchesFilter(doc, filter));
    if (idx === -1) return { deletedCount: 0 };
    rows.splice(idx, 1);
    this._store.save();
    return { deletedCount: 1 };
  }

  async deleteMany(filter = {}) {
    const rows = this._rows();
    if (!filter || Object.keys(filter).length === 0) {
      const deletedCount = rows.length;
      this._store.data[this._name] = [];
      if (deletedCount > 0) this._store.save();
      return { deletedCount };
    }
    const remaining = [];
    let deletedCount = 0;
    for (const doc of rows) {
      if (matchesFilter(doc, filter)) deletedCount++;
      else remaining.push(doc);
    }
    if (deletedCount > 0) {
      this._store.data[this._name] = remaining;
      this._store.save();
    }
    return { deletedCount };
  }
}

export class JsonDatabaseStore {
  /**
   * Local JSON file-backed database store preserving pre-MongoDB `data/fleetgate-db.json` storage.
   * On read-only serverless environments (e.g. Vercel), seeds `/tmp/fleetgate-db.json` from `seedPath`.
   */
  constructor({ filePath, seedPath = null }) {
    this.filePath = filePath;
    this.seedPath = seedPath || filePath;
    this.data = this._load();
    this._collections = new Map();
  }

  _defaultData() {
    return {
      version: 1,
      updated_at: new Date().toISOString(),
      staff: [],
      movements: [],
      teams: [],
      weekly_summaries: [],
      settings: [],
    };
  }

  _normalizeData(raw) {
    const base = this._defaultData();
    if (!raw || typeof raw !== 'object') return base;
    return {
      version: Number(raw.version) || 1,
      updated_at: raw.updated_at || new Date().toISOString(),
      staff: Array.isArray(raw.staff) ? raw.staff : [],
      movements: Array.isArray(raw.movements) ? raw.movements : [],
      teams: Array.isArray(raw.teams) ? raw.teams : [],
      weekly_summaries: Array.isArray(raw.weekly_summaries) ? raw.weekly_summaries : [],
      settings: Array.isArray(raw.settings) ? raw.settings : [],
    };
  }

  _load() {
    for (const candidate of [this.filePath, this.seedPath]) {
      try {
        if (candidate && fs.existsSync(candidate)) {
          const parsed = JSON.parse(fs.readFileSync(candidate, 'utf-8'));
          return this._normalizeData(parsed);
        }
      } catch (err) {
        console.error(`[JsonDB] Failed reading ${candidate}:`, err.message);
      }
    }
    return this._defaultData();
  }

  save() {
    this.data.version = (Number(this.data.version) || 0) + 1;
    this.data.updated_at = new Date().toISOString();
    const payload = JSON.stringify(this.data, null, 2);
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tmpPath, payload, 'utf-8');
    fs.renameSync(tmpPath, this.filePath);
  }

  collection(name) {
    if (this._collections.has(name)) return this._collections.get(name);
    let uniqueChecks = [];
    if (name === 'movements') {
      uniqueChecks = [
        {
          name: 'client_op_id',
          keyPattern: { client_op_id: 1 },
          matches: (a, b) =>
            typeof a.client_op_id === 'string' &&
            typeof b.client_op_id === 'string' &&
            a.client_op_id === b.client_op_id,
        },
        {
          name: 'active_compact_plate_location',
          keyPattern: { compact_plate: 1, location: 1 },
          matches: (a, b) =>
            a.is_active_inside === true &&
            b.is_active_inside === true &&
            a.compact_plate &&
            a.compact_plate === b.compact_plate &&
            (a.location || 'Site A') === (b.location || 'Site A'),
        },
      ];
    } else if (name === 'staff') {
      uniqueChecks = [
        {
          name: 'email',
          keyPattern: { email: 1 },
          matches: (a, b) => a.email && b.email && a.email === b.email,
        },
      ];
    }
    const col = new JsonCollection(this, name, uniqueChecks);
    this._collections.set(name, col);
    return col;
  }
}

export function createFleetGateJsonDb(projectRoot) {
  const localDbPath = path.join(projectRoot, 'data', 'fleetgate-db.json');
  const isReadOnlyRuntime = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
  const targetPath = isReadOnlyRuntime ? path.join('/tmp', 'fleetgate-db.json') : localDbPath;
  return new JsonDatabaseStore({ filePath: targetPath, seedPath: localDbPath });
}
