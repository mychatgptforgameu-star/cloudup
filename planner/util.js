// planner/util.js — dates (local time, ISO "YYYY-MM-DD"), Thai labels, money, ids. Pure; safe in node tests.
const pad = (n) => String(n).padStart(2, "0");

export function isoOf(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
export function todayIso(now = new Date()) {
  return isoOf(now);
}
export function isIso(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && isoOf(parseIso(value)) === value;
}
// Local-noon Date for an ISO day (noon avoids DST edges).
export function parseIso(iso) {
  const [y, m, d] = String(iso).split("-").map(Number);
  return new Date(y, m - 1, d, 12, 0, 0, 0);
}
export function addDays(iso, n) {
  const d = parseIso(iso);
  d.setDate(d.getDate() + n);
  return isoOf(d);
}
// 0 = Monday ... 6 = Sunday
export function weekday(iso) {
  return (parseIso(iso).getDay() + 6) % 7;
}
export function weekStart(iso) {
  return addDays(iso, -weekday(iso));
}
export function weekDays(iso) {
  const start = weekStart(iso);
  return [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(start, i));
}
export function monthKey(iso) {
  return String(iso).slice(0, 7);
}
export function addMonths(key, n) {
  const [y, m] = key.split("-").map(Number);
  const d = new Date(y, m - 1 + n, 1, 12);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}
export function daysInMonth(key) {
  const [y, m] = key.split("-").map(Number);
  return new Date(y, m, 0).getDate();
}
// Day `day` of month `key`, clamped to the month's length (bill due on 31 -> 30 Apr).
export function dayInMonth(key, day) {
  const d = Math.min(Math.max(1, Math.round(Number(day) || 1)), daysInMonth(key));
  return `${key}-${pad(d)}`;
}
export function daysBetween(fromIso, toIso) {
  return Math.round((parseIso(toIso) - parseIso(fromIso)) / 86400000);
}

export const TH_DAYS_SHORT = ["จ.", "อ.", "พ.", "พฤ.", "ศ.", "ส.", "อา."];
export const TH_DAYS = ["จันทร์", "อังคาร", "พุธ", "พฤหัสบดี", "ศุกร์", "เสาร์", "อาทิตย์"];
export const TH_MONTHS = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];
export const TH_MONTHS_SHORT = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];

// "14 ธ.ค. 69" (short) or "14 ธันวาคม 2569" (long); Buddhist year.
export function thaiDate(iso, long = false) {
  const [y, m, d] = String(iso).split("-").map(Number);
  if (long) return `${d} ${TH_MONTHS[m - 1]} ${y + 543}`;
  return `${d} ${TH_MONTHS_SHORT[m - 1]} ${String(y + 543).slice(-2)}`;
}
// "ธันวาคม 2569"
export function thaiMonth(key) {
  const [y, m] = String(key).split("-").map(Number);
  return `${TH_MONTHS[m - 1]} ${y + 543}`;
}

// 1234.5 -> "1,234.50"; whole numbers -> "1,234"
export function money(n) {
  const v = Number(n) || 0;
  const whole = Math.abs(v - Math.round(v)) < 0.005;
  return v.toLocaleString("en-US", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 });
}
// Parse user money text "1,200.5" -> 1200.5; bad -> NaN
export function parseMoney(text) {
  const clean = String(text ?? "").replace(/[,\s฿]/g, "");
  if (clean === "" || !/^-?\d*\.?\d+$/.test(clean)) return NaN;
  return Math.round(Number(clean) * 100) / 100;
}

let counter = 0;
export function uid() {
  counter = (counter + 1) % 1296;
  return Date.now().toString(36) + counter.toString(36).padStart(2, "0") + Math.random().toString(36).slice(2, 6);
}

export function clamp(n, lo, hi) {
  return Math.min(hi, Math.max(lo, n));
}
