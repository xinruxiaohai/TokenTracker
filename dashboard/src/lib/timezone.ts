// A local display preference. Never use it to rewrite stored UTC logs.
export const DISPLAY_TIMEZONE_KEY = "tokentracker.display_timezone";
export const SYSTEM_TIMEZONE = "system";
export const DISPLAY_TIMEZONE_CHANGED = "tt:display-timezone-changed";

export function getSystemTimeZone() {
  if (typeof Intl === "undefined" || !Intl.DateTimeFormat) return null;
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return tz || null;
  } catch (_e) {
    return null;
  }
}

export function getDisplayTimeZonePreference() {
  try {
    const value = globalThis.window?.localStorage?.getItem(DISPLAY_TIMEZONE_KEY);
    if (value && value !== SYSTEM_TIMEZONE) {
      return new Intl.DateTimeFormat("en", { timeZone: value }).resolvedOptions().timeZone;
    }
  } catch { /* invalid or unavailable local storage */ }
  return SYSTEM_TIMEZONE;
}

export function setDisplayTimeZonePreference(value: string) {
  try {
    const normalized = value === SYSTEM_TIMEZONE ? SYSTEM_TIMEZONE
      : new Intl.DateTimeFormat("en", { timeZone: value }).resolvedOptions().timeZone;
    globalThis.window.localStorage.setItem(DISPLAY_TIMEZONE_KEY, normalized);
    globalThis.window.dispatchEvent(new Event(DISPLAY_TIMEZONE_CHANGED));
    return true;
  } catch { return false; }
}

export function getBrowserTimeZone() {
  const preference = getDisplayTimeZonePreference();
  return preference === SYSTEM_TIMEZONE ? getSystemTimeZone() : preference;
}

export function getSupportedDisplayTimeZones() {
  const intl = Intl as typeof Intl & { supportedValuesOf?: (key: string) => string[] };
  const available = intl.supportedValuesOf?.("timeZone") || ["America/New_York", "America/Los_Angeles", "Europe/London", "Europe/Berlin", "Asia/Singapore", "Asia/Shanghai", "Asia/Kolkata", "Asia/Tokyo", "Australia/Sydney"];
  return [...new Set(["UTC", getSystemTimeZone(), getDisplayTimeZonePreference(), ...available].filter((z): z is string => Boolean(z) && z !== SYSTEM_TIMEZONE))].sort();
}

const dateFormatters = new Map<string, Intl.DateTimeFormat>();
const dayStarts = new Map<string, number>();
function dayFormatter(timeZone: string) {
  let formatter = dateFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    });
    if (dateFormatters.size >= 32) dateFormatters.delete(dateFormatters.keys().next().value!);
    dateFormatters.set(timeZone, formatter);
  }
  return formatter;
}

function zonedClockParts(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(date);
  return Object.fromEntries(parts.map(part => [part.type, Number(part.value)]));
}

export function getZoneOffsetMinutes(date: Date, timeZone: string) {
  const p = zonedClockParts(date, timeZone);
  const wall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((wall - Math.floor(date.getTime() / 1000) * 1000) / 60000);
}

export function shiftDayKey(day: string, days: number) {
  const date = new Date(day + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

// Get the beginning of a local calendar day in epoch milliseconds. Searching
// day keys rather than subtracting today's offset handles DST gap/fold days.
export function zonedDayStartMs(day: string, timeZone = getBrowserTimeZone() || "UTC") {
  const nominal = Date.parse(day + "T00:00:00Z");
  if (!Number.isFinite(nominal) || new Date(nominal).toISOString().slice(0, 10) !== day) return NaN;
  const cacheKey = `${timeZone}|${day}`;
  const cached = dayStarts.get(cacheKey);
  if (cached !== undefined) return cached;
  let lo = nominal - 36 * 3600000;
  let hi = nominal + 36 * 3600000;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (getLocalDayKey({ date: new Date(mid), timeZone }) < day) lo = mid + 1;
    else hi = mid;
  }
  if (dayStarts.size >= 512) dayStarts.delete(dayStarts.keys().next().value!);
  dayStarts.set(cacheKey, lo);
  return lo;
}

// Form fields are local wall-clock values. Convert using historical offsets;
// reject nonexistent DST-gap times, use the earlier instant for a repeated
// wall time unless a previously stored matching instant is supplied.
export function displayWallTime(date: Date, timeZone = getBrowserTimeZone() || "UTC") {
  if (!Number.isFinite(date.getTime())) return "";
  const p = zonedClockParts(date, timeZone);
  const pad = (v: number) => String(v).padStart(2, "0");
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

export function parseDisplayWallTime(value: string, timeZone = getBrowserTimeZone() || "UTC", previousMs?: number) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return NaN;
  if (Number.isFinite(previousMs) && displayWallTime(new Date(previousMs!), timeZone) === value) return previousMs!;
  const nominal = Date.parse(value + ":00Z");
  if (!Number.isFinite(nominal) || new Date(nominal).toISOString().slice(0,16) !== value) return NaN;
  const offsets = new Set([-36, -12, 0, 12, 36].map(h => getZoneOffsetMinutes(new Date(nominal + h * 3600000), timeZone)));
  const candidates = [...offsets].map(offset => nominal - offset * 60000)
    .filter(ms => displayWallTime(new Date(ms), timeZone) === value).sort((a,b) => a-b);
  return candidates[0] ?? NaN;
}

export function displayDayKey(date = new Date()) {
  return getLocalDayKey({ date, timeZone: getBrowserTimeZone() || undefined });
}

export function getBrowserTimeZoneOffsetMinutes(date: any = new Date()) {
  const dt = date instanceof Date ? date : new Date(date);
  if (!Number.isFinite(dt.getTime())) return 0;
  const timeZone = getBrowserTimeZone();
  if (timeZone) {
    try { return getZoneOffsetMinutes(dt, timeZone); } catch { /* system fallback */ }
  }
  const offset = dt.getTimezoneOffset();
  if (!Number.isFinite(offset)) return 0;
  return -offset;
}

type TimeZoneOptions = {
  timeZone?: string;
  offsetMinutes?: number;
  date?: Date;
};

function formatUtcOffset(offsetMinutes: any) {
  if (!Number.isFinite(offsetMinutes) || offsetMinutes === 0) return "UTC";
  const sign = offsetMinutes >= 0 ? "+" : "-";
  const abs = Math.abs(offsetMinutes);
  const hh = String(Math.floor(abs / 60)).padStart(2, "0");
  const mm = String(abs % 60).padStart(2, "0");
  return `UTC${sign}${hh}:${mm}`;
}

export function formatTimeZoneLabel({ timeZone, offsetMinutes }: TimeZoneOptions = {}) {
  const offsetLabel = formatUtcOffset(offsetMinutes);
  if (timeZone && timeZone !== "UTC") return `${timeZone} (${offsetLabel})`;
  return offsetLabel;
}

export function formatTimeZoneShortLabel({ timeZone, offsetMinutes }: TimeZoneOptions = {}) {
  if (Number.isFinite(offsetMinutes)) return formatUtcOffset(offsetMinutes);
  if (timeZone) return timeZone;
  return "UTC";
}

export function getLocalDayKey({
  timeZone,
  offsetMinutes,
  date = new Date(),
}: TimeZoneOptions = {}) {
  const dt = date instanceof Date ? date : new Date(date);
  if (!Number.isFinite(dt.getTime())) return "";

  if (timeZone && typeof Intl !== "undefined" && Intl.DateTimeFormat) {
    try {
      const formatter = dayFormatter(timeZone);
      const parts = formatter.formatToParts(dt);
      const values = parts.reduce(
        (acc: Record<string, string>, part) => {
          if (part.type && part.value) acc[part.type] = part.value;
          return acc;
        },
        {} as Record<string, string>,
      );
      const year = values.year;
      const month = values.month;
      const day = values.day;
      if (year && month && day) return `${year}-${month}-${day}`;
    } catch (_e) {
      // fallback below
    }
  }

  if (typeof offsetMinutes === "number" && Number.isFinite(offsetMinutes)) {
    const shifted = new Date(dt.getTime() + offsetMinutes * 60000);
    return formatUtcDateKey(shifted);
  }

  return formatLocalDateKey(dt);
}

export function getLocalDateParts({
  timeZone,
  offsetMinutes,
  date = new Date(),
}: TimeZoneOptions = {}) {
  const dt = date instanceof Date ? date : new Date(date);
  if (!Number.isFinite(dt.getTime())) return null;

  if (timeZone && typeof Intl !== "undefined" && Intl.DateTimeFormat) {
    try {
      const formatter = dayFormatter(timeZone);
      const parts = formatter.formatToParts(dt);
      const values = parts.reduce(
        (acc: Record<string, string>, part) => {
          if (part.type && part.value) acc[part.type] = part.value;
          return acc;
        },
        {} as Record<string, string>,
      );
      const year = Number(values.year);
      const month = Number(values.month);
      const day = Number(values.day);
      if (Number.isFinite(year) && Number.isFinite(month) && Number.isFinite(day)) {
        return { year, month, day };
      }
    } catch (_e) {
      // fallback below
    }
  }

  if (typeof offsetMinutes === "number" && Number.isFinite(offsetMinutes)) {
    const shifted = new Date(dt.getTime() + offsetMinutes * 60000);
    return {
      year: shifted.getUTCFullYear(),
      month: shifted.getUTCMonth() + 1,
      day: shifted.getUTCDate(),
    };
  }

  return { year: dt.getFullYear(), month: dt.getMonth() + 1, day: dt.getDate() };
}

export function getTimeZoneCacheKey({ timeZone, offsetMinutes }: TimeZoneOptions = {}) {
  if (timeZone) return `tz:${timeZone}`;
  if (typeof offsetMinutes === "number" && Number.isFinite(offsetMinutes)) {
    return `offset:${Math.trunc(offsetMinutes)}`;
  }
  return "utc";
}

function formatUtcDateKey(date: Date) {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatLocalDateKey(date: Date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
