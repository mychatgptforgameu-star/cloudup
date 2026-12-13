// planner/features/savings.js — STUB (contract placeholder). Replaced by the real feature.
export const feature = {
  id: "savings",
  title: "ตารางออมเงิน",
  group: "note",
  icon: "./planner/art/savings.webp",
  emoji: "🐷",
  empty() {
    return { items: [] };
  },
  normalize(raw) {
    return raw && Array.isArray(raw.items) ? raw : this.empty();
  },
  onDate() {
    return [];
  },
  mount(el) {
    el.textContent = "ตารางออมเงิน";
    return () => {};
  },
};
