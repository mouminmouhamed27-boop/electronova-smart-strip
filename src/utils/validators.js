/**
 * Shared input & telemetry parsing validators.
 */

function toFiniteNumber(val) {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  return Number.isFinite(num) ? num : null;
}

function parseBooleanStrict(val) {
  if (typeof val === 'boolean') return val;
  if (val === 1) return true;
  if (val === 0) return false;
  if (typeof val === 'string') {
    const norm = val.trim().toLowerCase();
    if (['true', '1', 'on'].includes(norm)) return true;
    if (['false', '0', 'off'].includes(norm)) return false;
  }
  return null;
}

function parseOutletId(rawId) {
  const str = String(rawId || '').trim();
  if (!/^[1-4]$/.test(str)) return null;
  return parseInt(str, 10);
}

function isValidTimeHHMM(val) {
  return typeof val === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(val.trim());
}

const ALL_WEEKDAYS = [0, 1, 2, 3, 4, 5, 6];
const WEEKDAY_NAME_MAP = {
  '0': 0, sun: 0, sunday: 0,
  '1': 1, mon: 1, monday: 1,
  '2': 2, tue: 2, tues: 2, tuesday: 2,
  '3': 3, wed: 3, wednesday: 3,
  '4': 4, thu: 4, thur: 4, thurs: 4, thursday: 4,
  '5': 5, fri: 5, friday: 5,
  '6': 6, sat: 6, saturday: 6
};

function normalizeScheduleDays(rawDays) {
  if (rawDays === undefined || rawDays === null) {
    return { valid: true, provided: false, days: [...ALL_WEEKDAYS] };
  }
  if (!Array.isArray(rawDays)) {
    return { valid: false, provided: true, days: null };
  }
  const normalized = new Set();
  for (const item of rawDays) {
    if (typeof item === 'number' && Number.isInteger(item) && item >= 0 && item <= 6) {
      normalized.add(item);
      continue;
    }
    if (typeof item === 'string') {
      const key = item.trim().toLowerCase();
      if (Object.prototype.hasOwnProperty.call(WEEKDAY_NAME_MAP, key)) {
        normalized.add(WEEKDAY_NAME_MAP[key]);
        continue;
      }
    }
    return { valid: false, provided: true, days: null };
  }
  return {
    valid: true,
    provided: true,
    days: Array.from(normalized).sort((a, b) => a - b)
  };
}

function isValidEmail(val) {
  return typeof val === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val.trim());
}

module.exports = {
  ALL_WEEKDAYS,
  toFiniteNumber,
  parseBooleanStrict,
  parseOutletId,
  isValidTimeHHMM,
  normalizeScheduleDays,
  isValidEmail
};
