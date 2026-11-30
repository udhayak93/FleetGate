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
    name: 'Blue',
    label: '1st Trip',
    badge: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800/80',
    text: 'text-blue-600 dark:text-blue-400',
    border: 'border-blue-200 dark:border-blue-800/70',
    cardBg: 'bg-blue-50/50 dark:bg-blue-950/30',
    rgb: [37, 99, 235],
    textRgb: [29, 78, 216]
  },
  2: {
    name: 'Green',
    label: '2nd Trip',
    badge: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800/80',
    text: 'text-emerald-600 dark:text-emerald-400',
    border: 'border-emerald-200 dark:border-emerald-800/70',
    cardBg: 'bg-emerald-50/50 dark:bg-emerald-950/30',
    rgb: [16, 185, 129],
    textRgb: [4, 120, 87]
  },
  3: {
    name: 'Purple',
    label: '3rd Trip',
    badge: 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/60 dark:text-purple-300 dark:border-purple-800/80',
    text: 'text-purple-600 dark:text-purple-400',
    border: 'border-purple-200 dark:border-purple-800/70',
    cardBg: 'bg-purple-50/50 dark:bg-purple-950/30',
    rgb: [147, 51, 234],
    textRgb: [126, 34, 206]
  },
  4: {
    name: 'Orange',
    label: '4th Trip',
    badge: 'bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-950/60 dark:text-orange-300 dark:border-orange-800/80',
    text: 'text-orange-600 dark:text-orange-400',
    border: 'border-orange-200 dark:border-orange-800/70',
    cardBg: 'bg-orange-50/50 dark:bg-orange-950/30',
    rgb: [249, 115, 22],
    textRgb: [194, 65, 12]
  },
  5: {
    name: 'Teal',
    label: '5th Trip',
    badge: 'bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-950/60 dark:text-teal-300 dark:border-teal-800/80',
    text: 'text-teal-600 dark:text-teal-400',
    border: 'border-teal-200 dark:border-teal-800/70',
    cardBg: 'bg-teal-50/50 dark:bg-teal-950/30',
    rgb: [20, 184, 166],
    textRgb: [15, 118, 110]
  },
  6: {
    name: 'Cyan',
    label: '6th Trip',
    badge: 'bg-cyan-50 text-cyan-700 border-cyan-200 dark:bg-cyan-950/60 dark:text-cyan-300 dark:border-cyan-800/80',
    text: 'text-cyan-600 dark:text-cyan-400',
    border: 'border-cyan-200 dark:border-cyan-800/70',
    cardBg: 'bg-cyan-50/50 dark:bg-cyan-950/30',
    rgb: [6, 182, 212],
    textRgb: [14, 116, 144]
  },
  7: {
    name: 'Indigo',
    label: '7th Trip',
    badge: 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800/80',
    text: 'text-indigo-600 dark:text-indigo-400',
    border: 'border-indigo-200 dark:border-indigo-800/70',
    cardBg: 'bg-indigo-50/50 dark:bg-indigo-950/30',
    rgb: [99, 102, 241],
    textRgb: [67, 56, 202]
  },
  8: {
    name: 'Rose',
    label: '8th Trip',
    badge: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800/80',
    text: 'text-rose-600 dark:text-rose-400',
    border: 'border-rose-200 dark:border-rose-800/70',
    cardBg: 'bg-rose-50/50 dark:bg-rose-950/30',
    rgb: [244, 63, 94],
    textRgb: [190, 18, 60]
  },
  9: {
    name: 'Amber',
    label: '9th Trip',
    badge: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800/80',
    text: 'text-amber-600 dark:text-amber-400',
    border: 'border-amber-200 dark:border-amber-800/70',
    cardBg: 'bg-amber-50/50 dark:bg-amber-950/30',
    rgb: [245, 158, 11],
    textRgb: [180, 83, 9]
  },
  10: {
    name: 'Fuchsia',
    label: '10th Trip',
    badge: 'bg-fuchsia-50 text-fuchsia-700 border-fuchsia-200 dark:bg-fuchsia-950/60 dark:text-fuchsia-300 dark:border-fuchsia-800/80',
    text: 'text-fuchsia-600 dark:text-fuchsia-400',
    border: 'border-fuchsia-200 dark:border-fuchsia-800/70',
    cardBg: 'bg-fuchsia-50/50 dark:bg-fuchsia-950/30',
    rgb: [217, 70, 239],
    textRgb: [162, 28, 175]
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
  const clean = plate.toUpperCase().replace(/\s+/g, '');
  const m = clean.match(/(\d{4})$/);
  return m ? m[1] : null;
}

/**
 * Checks if the user is typing the trailing 4 digits of a vehicle number
 * (e.g. typing "4231" or "TN 4231" without series letters).
 * If a matching known vehicle is found, returns the match details.
 */
export function findMatchingVehicleByLastDigits(input, knownVehicles = [], preferredState = 'TN') {
  if (!input) return { is4DigitQuery: false, matches: [] };
  
  // Strip optional 2-letter state prefix and whitespace
  const withoutState = input.toUpperCase().replace(/^[A-Z]{2}\s*/, '').trim();
  
  // If the user has typed letters after the state, they are typing a full plate manually
  if (/[A-Z]/.test(withoutState)) {
    return { is4DigitQuery: false, matches: [] };
  }
  
  // Extract strictly the digits entered
  const digits = withoutState.replace(/[^0-9]/g, '');
  
  // If exactly 4 digits entered without letters, this is a 4-digit vehicle lookup!
  if (digits.length === 4) {
    const matches = (knownVehicles || []).filter(v => v.digits === digits);
    
    // Sort matches:
    // 1. Same preferredState + active today
    // 2. Active today
    // 3. Same preferredState
    // 4. Most recently seen
    const sorted = [...matches].sort((a, b) => {
      const aToday = a.isToday ? 1 : 0;
      const bToday = b.isToday ? 1 : 0;
      if (aToday !== bToday) return bToday - aToday;

      const aPref = a.state === preferredState ? 1 : 0;
      const bPref = b.state === preferredState ? 1 : 0;
      if (aPref !== bPref) return bPref - aPref;

      const tA = a.lastSeen ? new Date(a.lastSeen).getTime() : 0;
      const tB = b.lastSeen ? new Date(b.lastSeen).getTime() : 0;
      return tB - tA;
    });

    return {
      is4DigitQuery: true,
      digits,
      bestMatch: sorted[0] || null,
      allMatches: sorted
    };
  }
  
  // If 3 digits entered, provide partial suggestions
  if (digits.length === 3) {
    const partials = (knownVehicles || []).filter(v => 
      v.digits && (v.digits.endsWith(digits) || v.digits.startsWith(digits))
    );
    return {
      is4DigitQuery: false,
      isPartialQuery: true,
      digits,
      matches: partials.slice(0, 4)
    };
  }

  return { is4DigitQuery: false, matches: [] };
}
