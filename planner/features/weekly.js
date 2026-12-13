// planner/features/weekly.js — STUB (contract placeholder). Replaced by the real feature.
export const feature = {
  id: "weekly",
  title: "แพลนรายสัปดาห์",
  group: "plan",
  icon: "./planner/art/weekly.webp",
  emoji: "🗓️",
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
    el.textContent = "แพลนรายสัปดาห์";
    return () => {};
  },
};
