export function toISODate(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** Tower Arctic LTD. ops day, same on server and browser (avoids SSR hydration mismatches). */
export const CREW_TIME_ZONE = "America/Iqaluit";

export function todayInZone(timeZone = CREW_TIME_ZONE, at = new Date()) {
  const parts = formatterFor("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(at);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "01";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function parseISODate(iso: string) {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(year, (month ?? 1) - 1, day ?? 1);
}

export function addDays(iso: string, days: number) {
  const date = parseISODate(iso);
  date.setDate(date.getDate() + days);
  return toISODate(date);
}

export function daysBetween(from: string, to: string) {
  const ms = parseISODate(to).getTime() - parseISODate(from).getTime();
  return Math.round(ms / 86_400_000);
}

/** "1 day" / "3 days"  -  never "1 days". */
export function dayCountLabel(count: number, word = "day") {
  const n = Math.abs(Math.trunc(count));
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/**
 * Building an Intl date formatter is slow (toLocaleDateString builds a new one on
 * every call), and the calendar formats thousands of dates per screen. Keep one
 * formatter per style and remember each date's text.
 */
const formatters = new Map<string, Intl.DateTimeFormat>();
const formatted = new Map<string, string>();

function formatterFor(locale: string, options: Intl.DateTimeFormatOptions) {
  const key = `${locale}|${JSON.stringify(options)}`;
  let formatter = formatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, options);
    formatters.set(key, formatter);
  }
  return formatter;
}

function formatCached(style: string, iso: string, locale: string, options: Intl.DateTimeFormatOptions) {
  const key = `${style}|${iso}`;
  let text = formatted.get(key);
  if (text === undefined) {
    text = formatterFor(locale, options).format(parseISODate(iso));
    if (formatted.size > 20_000) formatted.clear();
    formatted.set(key, text);
  }
  return text;
}

/** Format any Date with a shared, cached formatter (same output as toLocaleDateString). */
export function formatDate(date: Date, locale: string, options: Intl.DateTimeFormatOptions) {
  return formatterFor(locale, options).format(date);
}

export function formatLong(iso: string) {
  return formatCached("long", iso, "en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

export function formatMedium(iso: string) {
  return formatCached("medium", iso, "en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/** "6 Nov" */
export function formatShort(iso: string) {
  return formatCached("short", iso, "en-GB", { day: "numeric", month: "short" });
}

/** "M", "T", ... */
export function formatWeekdayNarrow(iso: string) {
  return formatCached("weekday", iso, "en-US", { weekday: "narrow" });
}

/** Monday–Sunday week containing `iso` (local). */
export function weekBounds(iso: string) {
  const date = parseISODate(iso);
  const day = date.getDay(); // 0 Sun … 6 Sat
  const mondayOffset = day === 0 ? -6 : 1 - day;
  const start = addDays(iso, mondayOffset);
  const end = addDays(start, 6);
  return { start, end };
}

export function shiftWeek(iso: string, weeks: number) {
  return addDays(iso, weeks * 7);
}
