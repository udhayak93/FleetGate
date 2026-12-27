/**
 * Retrieves the list of available states from local storage cache,
 * defaulting to Tamil Nadu (TN) and Andhra Pradesh (AP).
 */
export function getAvailableStatesList() {
  try {
    const cached = typeof localStorage !== 'undefined' ? localStorage.getItem('fleetgate_cached_states') : null;
    if (cached) {
      const parsed = JSON.parse(cached);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    }
  } catch (e) {
    // fallback
  }
  return [
    { code: 'TN', name: 'Tamil Nadu', is_default: true, is_active: true, description: 'Default Operating State' },
    { code: 'AP', name: 'Andhra Pradesh', is_default: false, is_active: true, description: 'Neighboring Transit State' },
  ];
}

/**
 * Extracts the 2-letter state code from a plate string, or returns defaultState.
 */
export function extractStateFromPlate(plate, defaultState = 'TN') {
  if (!plate) return defaultState;
  const raw = plate.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (raw.length >= 2) {
    const prefix = raw.slice(0, 2);
    if (/^[A-Z]{2}$/.test(prefix)) {
      return prefix;
    }
  }
  return defaultState;
}

/**
 * Replaces the state code in an existing plate string with a new state code.
 * e.g. replaceStateInPlate('TN 20 BV 4231', 'AP') -> 'AP 20 BV 4231'
 */
export function replaceStateInPlate(plate, newState = 'TN') {
  if (!plate || !plate.trim()) return `${newState} `;
  const state = newState.toUpperCase().trim();
  const raw = plate.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  
  // If plate only had state or empty
  if (raw.length <= 2) {
    return `${state} `;
  }

  // Remove existing leading 2 letters if they exist
  let rest = raw;
  if (/^[A-Z]{2}/.test(raw)) {
    rest = raw.slice(2);
  }

  return formatStrictLorryNumber(state + rest, state);
}

/**
 * Strict Lorry Number Formatter:
 * Enforces Indian registration format strictly (PAN card style):
 * 1. State: 2 uppercase letters (default 'TN', or 'AP', or user selected state)
 * 2. RTO: strictly 2 digits (e.g. '20', '21')
 * 3. Series: strictly 1 or 2 alphabets (letters only, e.g. 'H', 'BV')
 * 4. Number: strictly up to 4 digits (e.g. '4231')
 */
export function formatStrictLorryNumber(value, selectedState = 'TN') {
  const fallbackState = (selectedState || 'TN').toUpperCase().trim();
  if (!value) return `${fallbackState} `;
  const raw = value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!raw) return `${fallbackState} `;

  // Get active registered state codes
  const registeredStates = getAvailableStatesList()
    .filter(s => s.is_active !== false)
    .map(s => s.code.toUpperCase());
  if (!registeredStates.includes('TN')) registeredStates.push('TN');
  if (!registeredStates.includes('AP')) registeredStates.push('AP');
  if (fallbackState && !registeredStates.includes(fallbackState)) registeredStates.push(fallbackState);

  let state = fallbackState;
  let rest = raw;

  // Check if raw explicitly starts with one of our registered state codes
  let matchedState = null;
  for (const s of registeredStates) {
    if (raw.startsWith(s)) {
      matchedState = s;
      break;
    }
  }

  if (matchedState) {
    state = matchedState;
    rest = raw.slice(matchedState.length);
  } else if (/^[A-Z]{2}/.test(raw)) {
    // If starts with 2 uppercase letters followed by a digit or end, treat as state
    if (raw.length === 2 || (raw.length >= 3 && /[0-9]/.test(raw[2]))) {
      state = raw.slice(0, 2);
      rest = raw.slice(2);
    }
  }

  let rto = '';
  let series = '';
  let number = '';
  let i = 0;

  // 1. RTO code: strictly up to 2 DIGITS
  while (i < rest.length && rto.length < 2) {
    if (/[0-9]/.test(rest[i])) {
      rto += rest[i];
    }
    i++;
  }

  // 2. Series: strictly 1 or 2 ALPHABETS (must be letters, not digits)
  // Only accept letters once RTO has reached 2 digits
  if (rto.length === 2) {
    while (i < rest.length && series.length < 2) {
      if (/[A-Z]/.test(rest[i])) {
        series += rest[i];
        i++;
      } else {
        break;
      }
    }
  }

  // 3. Vehicle number: strictly up to 4 DIGITS
  // Only accept digits once at least 1 alphabet is present in series
  if (series.length >= 1) {
    while (i < rest.length && number.length < 4) {
      if (/[0-9]/.test(rest[i])) {
        number += rest[i];
      }
      i++;
    }
  }

  const parts = [state, rto, series, number].filter(Boolean);
  return parts.join(' ');
}

/**
 * Validates if the lorry plate strictly matches:
 * State (TN, AP, or allowed states) + 2 digits + 1 or 2 letters + 4 digits
 * e.g. "TN 20 BV 4231" or "AP 21 H 1234"
 */
export function isValidLorryNumber(value, allowedStates = null) {
  if (!value) return false;
  let states = allowedStates;
  if (!states || states.length === 0) {
    states = getAvailableStatesList()
      .filter(s => s.is_active !== false)
      .map(s => s.code.toUpperCase());
    if (!states.includes('TN')) states.push('TN');
    if (!states.includes('AP')) states.push('AP');
  }
  const regex = new RegExp(`^(${states.join('|')}) \\d{2} [A-Z]{1,2} \\d{4}$`);
  return regex.test(value.trim());
}

/**
 * Utility to format Indian vehicle registration numbers with auto-spacing.
 * Pattern: State (2 letters) + RTO (2 digits) + Series (1 or 2 letters) + Number (up to 4 digits)
 * Examples:
 *   "tn21bv1234" -> "TN 21 BV 1234"
 *   "tn21h1234"  -> "TN 21 H 1234"
 */
export function formatLorryNumber(value) {
  if (!value) return '';
  const raw = value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!raw) return '';

  let state = '';
  let rto = '';
  let series = '';
  let number = '';

  let i = 0;
  // 1. State code: up to 2 uppercase letters (e.g. TN, KA, MH)
  while (i < raw.length && state.length < 2) {
    if (/[A-Z]/.test(raw[i])) {
      state += raw[i];
    }
    i++;
  }

  // 2. RTO code: up to 2 digits (e.g. 21, 01, 69)
  while (i < raw.length && rto.length < 2) {
    if (/[0-9]/.test(raw[i])) {
      rto += raw[i];
    }
    i++;
  }

  // 3. Series: 1 or 2 uppercase letters (e.g. BV or H)
  // Stops as soon as a digit is encountered
  while (i < raw.length && series.length < 2) {
    if (/[A-Z]/.test(raw[i])) {
      series += raw[i];
      i++;
    } else {
      break;
    }
  }

  // 4. Vehicle number: up to 4 digits (e.g. 1234)
  while (i < raw.length && number.length < 4) {
    if (/[0-9]/.test(raw[i])) {
      number += raw[i];
    }
    i++;
  }

  return [state, rto, series, number].filter(Boolean).join(' ');
}

/**
 * Helper to get English ordinal suffix for any number: 1 -> "st", 2 -> "nd", 3 -> "rd", etc.
 */
export function getTripOrdinal(tripNumber) {
  const n = parseInt(tripNumber, 10);
  if (!n) return 'th';
  const j = n % 10;
  const k = n % 100;
  if (j === 1 && k !== 11) return 'st';
  if (j === 2 && k !== 12) return 'nd';
  if (j === 3 && k !== 13) return 'rd';
  return 'th';
}

/**
 * Helper to get ordinal trip label: 1 -> "1st Trip", 2 -> "2nd Trip", 3 -> "3rd Trip", etc.
 */
export function getTripLabel(tripNumber) {
  const n = parseInt(tripNumber, 10);
  if (!n || n <= 1) return '1st Trip';
  const j = n % 10;
  const k = n % 100;
  if (j === 1 && k !== 11) return `${n}st Trip`;
  if (j === 2 && k !== 12) return `${n}nd Trip`;
  if (j === 3 && k !== 13) return `${n}rd Trip`;
  return `${n}th Trip`;
}

/**
 * Standard Trip Color Scheme:
 * Trip 1 – Blue
 * Trip 2 – Green
 * Trip 3 – Purple
 * Trip 4 – Orange
 * Trip 5 (and above) – Teal
 */
export const TRIP_COLORS = {
  1: {
    name: 'Orange',
    label: '1st Trip',
    hex: '#F07835',
    badge: 'bg-[#F07835]/15 text-[#C95516] border-[#F07835]/35 dark:bg-[#F07835]/20 dark:text-[#FF9B62] dark:border-[#F07835]/45',
    text: 'text-[#D15B1B] dark:text-[#FF9B62]',
    border: 'border-[#F07835]/40',
    cardBg: 'bg-[#F07835]/12 dark:bg-[#F07835]/18',
    card: 'bg-gradient-to-br from-[#F07835]/15 via-white to-[#F07835]/5 dark:from-[#F07835]/22 dark:via-[#131C31] dark:to-[#131C31] border-[#F07835]/40 text-[#C95516] dark:text-[#FF9B62]',
    rgb: [240, 120, 53],
    textRgb: [194, 65, 12]
  },
  2: {
    name: 'Royal Blue',
    label: '2nd Trip',
    hex: '#3478E5',
    badge: 'bg-[#3478E5]/15 text-[#235FC2] border-[#3478E5]/35 dark:bg-[#3478E5]/20 dark:text-[#7AB0FF] dark:border-[#3478E5]/45',
    text: 'text-[#235FC2] dark:text-[#7AB0FF]',
    border: 'border-[#3478E5]/40',
    cardBg: 'bg-[#3478E5]/12 dark:bg-[#3478E5]/18',
    card: 'bg-gradient-to-br from-[#3478E5]/15 via-white to-[#3478E5]/5 dark:from-[#3478E5]/22 dark:via-[#131C31] dark:to-[#131C31] border-[#3478E5]/40 text-[#235FC2] dark:text-[#7AB0FF]',
    rgb: [52, 120, 229],
    textRgb: [29, 78, 216]
  },
  3: {
    name: 'Purple',
    label: '3rd Trip',
    hex: '#B44BC2',
    badge: 'bg-[#B44BC2]/15 text-[#9636A3] border-[#B44BC2]/35 dark:bg-[#B44BC2]/20 dark:text-[#DC84E8] dark:border-[#B44BC2]/45',
    text: 'text-[#9636A3] dark:text-[#DC84E8]',
    border: 'border-[#B44BC2]/40',
    cardBg: 'bg-[#B44BC2]/12 dark:bg-[#B44BC2]/18',
    card: 'bg-gradient-to-br from-[#B44BC2]/15 via-white to-[#B44BC2]/5 dark:from-[#B44BC2]/22 dark:via-[#131C31] dark:to-[#131C31] border-[#B44BC2]/40 text-[#9636A3] dark:text-[#DC84E8]',
    rgb: [180, 75, 194],
    textRgb: [126, 34, 206]
  },
  4: {
    name: 'Rose',
    label: '4th Trip',
    hex: '#E65372',
    badge: 'bg-[#E65372]/15 text-[#C23654] border-[#E65372]/35 dark:bg-[#E65372]/20 dark:text-[#FF85A0] dark:border-[#E65372]/45',
    text: 'text-[#C23654] dark:text-[#FF85A0]',
    border: 'border-[#E65372]/40',
    cardBg: 'bg-[#E65372]/12 dark:bg-[#E65372]/18',
    card: 'bg-gradient-to-br from-[#E65372]/15 via-white to-[#E65372]/5 dark:from-[#E65372]/22 dark:via-[#131C31] dark:to-[#131C31] border-[#E65372]/40 text-[#C23654] dark:text-[#FF85A0]',
    rgb: [230, 83, 114],
    textRgb: [190, 18, 60]
  },
  5: {
    name: 'Teal',
    label: '5th Trip',
    hex: '#12A89A',
    badge: 'bg-[#12A89A]/15 text-[#0E8378] border-[#12A89A]/35 dark:bg-[#12A89A]/20 dark:text-[#4AE0D2] dark:border-[#12A89A]/45',
    text: 'text-[#0E8378] dark:text-[#4AE0D2]',
    border: 'border-[#12A89A]/40',
    cardBg: 'bg-[#12A89A]/12 dark:bg-[#12A89A]/18',
    card: 'bg-gradient-to-br from-[#12A89A]/15 via-white to-[#12A89A]/5 dark:from-[#12A89A]/22 dark:via-[#131C31] dark:to-[#131C31] border-[#12A89A]/40 text-[#0E8378] dark:text-[#4AE0D2]',
    rgb: [18, 168, 154],
    textRgb: [15, 118, 110]
  },
  6: {
    name: 'Emerald',
    label: '6th Trip',
    hex: '#35A66F',
    badge: 'bg-[#35A66F]/15 text-[#227D51] border-[#35A66F]/35 dark:bg-[#35A66F]/20 dark:text-[#5EE0A0] dark:border-[#35A66F]/45',
    text: 'text-[#227D51] dark:text-[#5EE0A0]',
    border: 'border-[#35A66F]/40',
    cardBg: 'bg-[#35A66F]/12 dark:bg-[#35A66F]/18',
    card: 'bg-gradient-to-br from-[#35A66F]/15 via-white to-[#35A66F]/5 dark:from-[#35A66F]/22 dark:via-[#131C31] dark:to-[#131C31] border-[#35A66F]/40 text-[#227D51] dark:text-[#5EE0A0]',
    rgb: [53, 166, 111],
    textRgb: [4, 120, 87]
  },
  7: {
    name: 'Violet',
    label: '7th Trip',
    hex: '#6555D9',
    badge: 'bg-[#6555D9]/15 text-[#5243C2] border-[#6555D9]/35 dark:bg-[#6555D9]/20 dark:text-[#A599FF] dark:border-[#6555D9]/45',
    text: 'text-[#5243C2] dark:text-[#A599FF]',
    border: 'border-[#6555D9]/40',
    cardBg: 'bg-[#6555D9]/12 dark:bg-[#6555D9]/18',
    card: 'bg-gradient-to-br from-[#6555D9]/15 via-white to-[#6555D9]/5 dark:from-[#6555D9]/22 dark:via-[#131C31] dark:to-[#131C31] border-[#6555D9]/40 text-[#5243C2] dark:text-[#A599FF]',
    rgb: [101, 85, 217],
    textRgb: [67, 56, 202]
  },
  8: {
    name: 'Cyan',
    label: '8th Trip',
    hex: '#28A6C5',
    badge: 'bg-[#28A6C5]/15 text-[#1A849E] border-[#28A6C5]/35 dark:bg-[#28A6C5]/20 dark:text-[#63D2EE] dark:border-[#28A6C5]/45',
    text: 'text-[#1A849E] dark:text-[#63D2EE]',
    border: 'border-[#28A6C5]/40',
    cardBg: 'bg-[#28A6C5]/12 dark:bg-[#28A6C5]/18',
    card: 'bg-gradient-to-br from-[#28A6C5]/15 via-white to-[#28A6C5]/5 dark:from-[#28A6C5]/22 dark:via-[#131C31] dark:to-[#131C31] border-[#28A6C5]/40 text-[#1A849E] dark:text-[#63D2EE]',
    rgb: [40, 166, 197],
    textRgb: [14, 116, 144]
  },
  9: {
    name: 'Gold',
    label: '9th Trip',
    hex: '#D7A52E',
    badge: 'bg-[#D7A52E]/15 text-[#A87D16] border-[#D7A52E]/35 dark:bg-[#D7A52E]/20 dark:text-[#F4CB62] dark:border-[#D7A52E]/45',
    text: 'text-[#A87D16] dark:text-[#F4CB62]',
    border: 'border-[#D7A52E]/40',
    cardBg: 'bg-[#D7A52E]/12 dark:bg-[#D7A52E]/18',
    card: 'bg-gradient-to-br from-[#D7A52E]/15 via-white to-[#D7A52E]/5 dark:from-[#D7A52E]/22 dark:via-[#131C31] dark:to-[#131C31] border-[#D7A52E]/40 text-[#A87D16] dark:text-[#F4CB62]',
    rgb: [215, 165, 46],
    textRgb: [180, 83, 9]
  },
  10: {
    name: 'Signal Red',
    label: '10th Trip',
    hex: '#E34B3F',
    badge: 'bg-[#E34B3F]/15 text-[#C93B30] border-[#E34B3F]/35 dark:bg-[#E34B3F]/20 dark:text-[#FF786E] dark:border-[#E34B3F]/45',
    text: 'text-[#C93B30] dark:text-[#FF786E]',
    border: 'border-[#E34B3F]/40',
    cardBg: 'bg-[#E34B3F]/12 dark:bg-[#E34B3F]/18',
    card: 'bg-gradient-to-br from-[#E34B3F]/15 via-white to-[#E34B3F]/5 dark:from-[#E34B3F]/22 dark:via-[#131C31] dark:to-[#131C31] border-[#E34B3F]/40 text-[#C93B30] dark:text-[#FF786E]',
    rgb: [227, 75, 63],
    textRgb: [190, 18, 60]
  }
};

/**
 * Returns color configuration object for any trip number
 */
export function getTripColorConfig(tripNumber) {
  const n = parseInt(tripNumber, 10);
  if (!n || n <= 1) return TRIP_COLORS[1];
  if (TRIP_COLORS[n]) return TRIP_COLORS[n];
  const cycle = ((n - 1) % 10) + 1;
  return {
    ...TRIP_COLORS[cycle],
    label: `${n}th Trip`
  };
}

/**
 * Returns consistent Tailwind badge class string for trip number
 */
export function getTripBadgeStyle(tripNumber) {
  const config = getTripColorConfig(tripNumber);
  return `px-2 py-0.5 rounded text-[10px] font-mono font-extrabold tracking-tight border ${config.badge}`;
}

/**
 * Extracts the trailing 4 digits from any vehicle plate number.
 * e.g. "TN 20 BV 4231" -> "4231"
 */
export function extractTrailingDigits(plate) {
  if (!plate) return null;
  const clean = String(plate).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const m = clean.match(/(\d{4})$/);
  return m ? m[1] : null;
}

function getISTDateStringFast(dateInput) {
  if (!dateInput) return '';
  const ms = typeof dateInput === 'number' ? dateInput : Date.parse(dateInput);
  if (isNaN(ms)) return '';
  const ist = new Date(ms + 19800000);
  const y = ist.getUTCFullYear();
  const m = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const d = String(ist.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Builds deduplicated known vehicles with exact distinct IN/entry visit counts.
 * An IN and its corresponding OUT on the same movement count as 1 visit (never 2).
 */
export function buildKnownVehiclesList(movementRecords = [], todayIST = '', registeredVehicles = []) {
  const map = new Map();
  const seenGlobalVisitKeys = new Set();

  for (let i = 0; i < (movementRecords || []).length; i++) {
    const m = movementRecords[i];
    if (!m || m.is_deleted) continue;

    // Require IN/entry timestamp; ignore standalone OUT-only rows lacking entry timestamps
    const entryTime = m.entry_time || m.in_time || (!m.exit_time && !m.out_time ? m.created_at : null);
    if (!entryTime) continue;

    const plate = (m.plate_number || m.vehicle_number || '').trim();
    if (!plate) continue;
    const rawCompact = m.compact_plate;
    const compact = rawCompact && /^[A-Z0-9]+$/.test(rawCompact)
      ? rawCompact
      : (rawCompact || plate).toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!compact || compact.length < 4) continue;

    const entryMs = typeof m._entryMs === 'number' && m._entryMs > 0
      ? m._entryMs
      : (typeof entryTime === 'number' ? entryTime : Date.parse(entryTime));
    const visitKey = m.id
      ? `${compact}:${m.id}`
      : (m.client_op_id
          ? `${compact}:op:${m.client_op_id}`
          : (!isNaN(entryMs) ? `${compact}:ts:${entryMs}` : `${compact}:i:${i}`));

    const entryDate = m._istDate || getISTDateStringFast(entryTime);
    const isTodayMov = Boolean(todayIST && entryDate === todayIST);

    let existing = map.get(compact);
    if (!existing) {
      const prefix = compact.slice(0, 2);
      existing = {
        plate,
        compact,
        digits: extractTrailingDigits(compact) || '',
        state: /^[A-Z]{2}$/.test(prefix) ? prefix : 'TN',
        isToday: false,
        totalTripsToday: 0,
        totalVisits: 0,
        lastSeen: entryTime,
        _lastSeenMs: isNaN(entryMs) ? 0 : entryMs,
        transporter: m.transporter || m.transporter_name || ''
      };
      map.set(compact, existing);
    } else if (!isNaN(entryMs) && entryMs > existing._lastSeenMs) {
      existing._lastSeenMs = entryMs;
      existing.lastSeen = entryTime;
      existing.plate = plate;
    }

    if (!seenGlobalVisitKeys.has(visitKey)) {
      seenGlobalVisitKeys.add(visitKey);
      existing.totalVisits += 1;
      if (isTodayMov) {
        existing.isToday = true;
        existing.totalTripsToday += 1;
      }
    }
  }

  // Enrich metadata for known historical vehicles without counting 0-visit registry items as visits
  for (let i = 0; i < (registeredVehicles || []).length; i++) {
    const v = registeredVehicles[i];
    const plate = (v?.plate_number || '').trim();
    if (!plate) continue;
    const compact = plate.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const existing = map.get(compact);
    if (existing && !existing.transporter && v.transporter) {
      existing.transporter = v.transporter;
    }
  }

  return Array.from(map.values());
}

/**
 * Returns deduplicated vehicle suggestions for vehicles recorded at least once (>= minVisits, default 1),
 * supporting full, partial, and last-4-digit searches while ignoring spaces, hyphens, and letter case.
 */
export function getLast4VehicleSuggestions(input = '', knownVehicles = [], preferredState = 'TN', options = {}) {
  const minVisits = typeof options?.minVisits === 'number' ? options.minVisits : 1;
  const maxItems = typeof options?.limit === 'number' ? options.limit : 16;
  const dismissedSet = options?.dismissedPlates instanceof Set
    ? options.dismissedPlates
    : (Array.isArray(options?.dismissedPlates) ? new Set(options.dismissedPlates) : null);

  const rawInput = String(input || '').trim().toUpperCase();
  const compactQuery = rawInput.replace(/[^A-Z0-9]/g, '');
  const withoutState = rawInput.replace(/^[A-Z]{2}[\s-]*/, '').trim();
  const withoutStateCompact = withoutState.replace(/[^A-Z0-9]/g, '');
  const isOnlyStatePrefix = /^[A-Z]{0,2}$/.test(compactQuery);
  const isDigitOnlyAfterState = !/[A-Z]/.test(withoutState);
  const digitsQuery = isDigitOnlyAfterState ? withoutState.replace(/[^0-9]/g, '') : '';

  const isEligible = (v) => {
    if (!v || !v.compact) return false;
    const visits = typeof v.totalVisits === 'number' ? v.totalVisits : 0;
    if (visits < minVisits) return false;
    if (dismissedSet) {
      const compactKey = (v.compact || v.plate || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (dismissedSet.has(compactKey)) return false;
    }
    if (isOnlyStatePrefix) return true;
    if (isDigitOnlyAfterState) {
      if (!digitsQuery) return true;
      if (digitsQuery.length === 4) {
        return v.digits === digitsQuery || v.compact.endsWith(digitsQuery) || v.compact.includes(digitsQuery);
      }
      return (v.digits && v.digits.includes(digitsQuery)) || v.compact.includes(digitsQuery);
    }
    // Partial or full alphanumeric plate search (ignoring spaces, hyphens, and letter-case)
    if (v.compact.includes(compactQuery)) return true;
    if (withoutStateCompact.length >= 2 && v.compact.includes(withoutStateCompact)) return true;
    return false;
  };

  const sortMatches = (list) => [...list].sort((a, b) => {
    // Prioritize exact full plate or exact 4-digit match first
    if (!isOnlyStatePrefix && compactQuery) {
      const aExact = a.compact === compactQuery || (digitsQuery.length === 4 && a.digits === digitsQuery) ? 1 : 0;
      const bExact = b.compact === compactQuery || (digitsQuery.length === 4 && b.digits === digitsQuery) ? 1 : 0;
      if (aExact !== bExact) return bExact - aExact;

      const aFullHit = a.compact.includes(compactQuery) ? 1 : 0;
      const bFullHit = b.compact.includes(compactQuery) ? 1 : 0;
      if (aFullHit !== bFullHit) return bFullHit - aFullHit;
    }

    const aToday = a.isToday ? 1 : 0;
    const bToday = b.isToday ? 1 : 0;
    if (aToday !== bToday) return bToday - aToday;

    const aPref = a.state === preferredState ? 1 : 0;
    const bPref = b.state === preferredState ? 1 : 0;
    if (aPref !== bPref) return bPref - aPref;

    const vA = typeof a.totalVisits === 'number' ? a.totalVisits : 0;
    const vB = typeof b.totalVisits === 'number' ? b.totalVisits : 0;
    if (vA !== vB) return vB - vA;

    const tA = typeof a._lastSeenMs === 'number' ? a._lastSeenMs : (a.lastSeen ? Date.parse(a.lastSeen) || 0 : 0);
    const tB = typeof b._lastSeenMs === 'number' ? b._lastSeenMs : (b.lastSeen ? Date.parse(b.lastSeen) || 0 : 0);
    return tB - tA;
  });

  const sorted = sortMatches((knownVehicles || []).filter(isEligible));
  const seenCompact = new Set();
  const deduped = [];
  for (let i = 0; i < sorted.length; i++) {
    const item = sorted[i];
    if (!item?.compact || seenCompact.has(item.compact)) continue;
    seenCompact.add(item.compact);
    deduped.push(item);
  }

  const limitedItems = deduped.slice(0, maxItems);
  const byDigits = new Map();
  for (let i = 0; i < deduped.length; i++) {
    const item = deduped[i];
    const key = item.digits || item.compact;
    let group = byDigits.get(key);
    if (!group) {
      group = { digits: item.digits || key, bestMatch: item, allMatches: [item] };
      byDigits.set(key, group);
    } else {
      group.allMatches.push(item);
    }
  }

  const groups = Array.from(byDigits.values()).slice(0, maxItems);
  return {
    isDigitContext: isDigitOnlyAfterState || isOnlyStatePrefix,
    isSuggestionContext: true,
    digitsQuery,
    compactQuery,
    items: limitedItems,
    groups,
    flatMatches: deduped
  };
}

/**
 * Checks if the user is typing the trailing digits of a vehicle number
 * (e.g. typing "4231" or "TN 4231" without series letters).
 * Filters to vehicles with >= minVisits distinct IN records (default 1) and excludes dismissedPlates.
 */
export function findMatchingVehicleByLastDigits(input, knownVehicles = [], preferredState = 'TN', options = {}) {
  if (!input) return { is4DigitQuery: false, matches: [] };

  const minVisits = typeof options?.minVisits === 'number' ? options.minVisits : 1;
  const dismissedSet = options?.dismissedPlates instanceof Set
    ? options.dismissedPlates
    : (Array.isArray(options?.dismissedPlates) ? new Set(options.dismissedPlates) : null);

  // Strip optional 2-letter state prefix, spaces, and hyphens
  const withoutState = String(input).toUpperCase().replace(/^[A-Z]{2}[\s-]*/, '').trim();

  // If the user has typed letters after the state, they are typing a partial/full plate manually
  if (/[A-Z]/.test(withoutState)) {
    return { is4DigitQuery: false, matches: [] };
  }

  // Extract strictly the digits entered
  const digits = withoutState.replace(/[^0-9]/g, '');

  const isEligibleVehicle = (v) => {
    if (!v) return false;
    const visits = typeof v.totalVisits === 'number' ? v.totalVisits : 0;
    if (visits < minVisits) return false;
    if (dismissedSet) {
      const compactKey = (v.compact || v.plate || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (dismissedSet.has(compactKey)) return false;
    }
    return true;
  };

  const sortMatches = (list) => [...list].sort((a, b) => {
    const aToday = a.isToday ? 1 : 0;
    const bToday = b.isToday ? 1 : 0;
    if (aToday !== bToday) return bToday - aToday;

    const aPref = a.state === preferredState ? 1 : 0;
    const bPref = b.state === preferredState ? 1 : 0;
    if (aPref !== bPref) return bPref - aPref;

    const vA = typeof a.totalVisits === 'number' ? a.totalVisits : 0;
    const vB = typeof b.totalVisits === 'number' ? b.totalVisits : 0;
    if (vA !== vB) return vB - vA;

    const tA = typeof a._lastSeenMs === 'number' ? a._lastSeenMs : (a.lastSeen ? Date.parse(a.lastSeen) || 0 : 0);
    const tB = typeof b._lastSeenMs === 'number' ? b._lastSeenMs : (b.lastSeen ? Date.parse(b.lastSeen) || 0 : 0);
    return tB - tA;
  });

  // If exactly 4 digits entered without letters, return all matching eligible vehicles
  if (digits.length === 4) {
    const matches = (knownVehicles || []).filter(v => v.digits === digits && isEligibleVehicle(v));
    const sorted = sortMatches(matches);

    return {
      is4DigitQuery: true,
      digits,
      bestMatch: sorted[0] || null,
      allMatches: sorted
    };
  }

  // If 1..3 digits entered, provide partial suggestions for eligible vehicles
  if (digits.length >= 1 && digits.length <= 3) {
    const partials = sortMatches(
      (knownVehicles || []).filter(v =>
        isEligibleVehicle(v) && v.digits && (v.digits.includes(digits) || (v.compact && v.compact.includes(digits)))
      )
    );
    return {
      is4DigitQuery: false,
      isPartialQuery: true,
      digits,
      matches: partials.slice(0, 8)
    };
  }

  return { is4DigitQuery: false, matches: [] };
}

/**
 * Normalizes vehicle-plate keystrokes WITHOUT re-bucketing or dropping digits/letters mid-string.
 * Only uppercases ASCII letters and strips disallowed symbols during live editing.
 */
export function normalizeVehicleTyping(rawValue) {
  if (!rawValue) return '';
  return String(rawValue)
    .toUpperCase()
    .replace(/-/g, ' ')
    .replace(/[^A-Z0-9\s]/g, '');
}

/**
 * Cursor-safe strict plate live formatter enforcing:
 * [2 Letters State] [2 Digits RTO] [1-2 Letters Series] [4 Digits Number]
 * - Automatically inserts spaces at letter/digit slot transitions (e.g. TN20BV4231 -> TN 20 BV 4231).
 * - Prevents invalid characters or overflow in any slot while typing forward.
 * - Preserves existing middle/trailing segments when deleting or inserting characters in the middle.
 * - Optionally preserves 1..4 digit partial/last-4 queries when allow4DigitQuery is true.
 */
export function normalizeStrictPlateTyping(rawValue, options = {}) {
  if (!rawValue) return '';
  const defaultState = String(options?.defaultState || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 2);
  const allow4DigitQuery = Boolean(options?.allow4DigitQuery);
  const rawStr = String(rawValue).toUpperCase().replace(/-/g, ' ');
  const hasTrailingSpace = /\s$/.test(rawStr);
  const cleaned = rawStr.replace(/[^A-Z0-9\s]/g, '');
  const spaceGroups = cleaned.trim().split(/\s+/).filter(Boolean);
  if (spaceGroups.length === 0) return '';

  if (allow4DigitQuery && spaceGroups.length === 1 && /^\d{1,4}$/.test(spaceGroups[0])) {
    return spaceGroups[0];
  }

  const tokens = [];
  for (let g = 0; g < spaceGroups.length; g++) {
    const chunks = spaceGroups[g].match(/[A-Z]+|\d+/g);
    if (chunks) {
      for (let c = 0; c < chunks.length; c++) tokens.push(chunks[c]);
    }
  }
  if (tokens.length === 0) return '';

  let idx = 0;
  let state = '';
  let rto = '';
  let series = '';
  let number = '';

  if (/^[A-Z]+$/.test(tokens[0])) {
    state = tokens[0].slice(0, 2);
    const leftover = tokens[0].slice(2);
    idx = 1;
    if (leftover && tokens.slice(1).length > 0) {
      tokens.splice(1, 0, leftover);
    }
  } else {
    state = defaultState;
  }

  const restTokens = tokens.slice(idx);
  if (allow4DigitQuery && restTokens.length === 1 && /^\d{1,4}$/.test(restTokens[0])) {
    return state ? `${state} ${restTokens[0]}` : restTokens[0];
  }

  const hasTrailingDigitAfterLetters =
    restTokens.length >= 2 &&
    restTokens.some((t, pos) => pos > 0 && /^\d+$/.test(t));

  if (idx < tokens.length) {
    if (/^\d+$/.test(tokens[idx])) {
      if (spaceGroups.length >= 3 && /^\d{1,2}$/.test(tokens[idx]) && idx + 1 < tokens.length && /^\d{1,4}$/.test(tokens[idx + 1])) {
        rto = tokens[idx];
        number = tokens[idx + 1].slice(0, 4);
        const midOut = [state, rto, number].filter(Boolean).join(' ');
        return hasTrailingSpace && !number ? `${midOut} ` : midOut;
      }
      rto = tokens[idx].slice(0, 2);
      idx++;
    } else if (/^[A-Z]+$/.test(tokens[idx]) && hasTrailingDigitAfterLetters) {
      rto = '';
    } else {
      return state ? (spaceGroups.length > 1 || hasTrailingSpace ? `${state} ` : state) : '';
    }
  }

  if (idx < tokens.length) {
    if (/^[A-Z]+$/.test(tokens[idx])) {
      series = tokens[idx].slice(0, 2);
      idx++;
    } else if (/^\d+$/.test(tokens[idx]) && spaceGroups.length >= 3) {
      number = tokens[idx].slice(0, 4);
      idx++;
    }
  }

  if (idx < tokens.length && /^\d+$/.test(tokens[idx])) {
    number = tokens[idx].slice(0, 4);
  }

  const out = [state, rto, series, number].filter(Boolean).join(' ');
  const shouldKeepSpace = hasTrailingSpace && out.length > 0 && !number;
  return shouldKeepSpace ? `${out} ` : out;
}

/**
 * React-controlled cursor-preserving input handler for vehicle plate inputs.
 * Prevents React caret jumps to the end when inserting, backspacing, deleting,
 * selecting/replacing, or pasting anywhere inside the plate string.
 */
export function applyCursorSafePlateInput(e, onUpdateValue, transformFn = normalizeVehicleTyping) {
  const input = e?.target;
  const rawVal = input?.value ?? '';
  const selStart = typeof input?.selectionStart === 'number' ? input.selectionStart : rawVal.length;
  const selEnd = typeof input?.selectionEnd === 'number' ? input.selectionEnd : selStart;

  const normalize = typeof transformFn === 'function' ? transformFn : normalizeVehicleTyping;
  const nextVal = normalize(rawVal);

  const beforeCursor = rawVal.slice(0, selStart);
  const keptBefore = normalize(beforeCursor);
  const targetStart = Math.min(nextVal.length, keptBefore.length);
  const selectionSpan = Math.max(0, selEnd - selStart);
  const targetEnd = Math.min(nextVal.length, targetStart + selectionSpan);

  onUpdateValue(nextVal, { nextVal, rawVal, targetStart, targetEnd });

  if (input && typeof input.setSelectionRange === 'function' && typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => {
      try {
        if (typeof document !== 'undefined' && document.activeElement === input) {
          input.setSelectionRange(targetStart, targetEnd);
        }
      } catch (_) {}
    });
  }
}
