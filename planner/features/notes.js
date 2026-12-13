// planner/features/notes.js — STUB (contract placeholder). Replaced by the real feature.
export const feature = {
  id: "notes",
  title: "โน้ตด่วน",
  group: "tab",
  icon: "./planner/art/notes.webp",
  emoji: "📝",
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
    el.textContent = "โน้ตด่วน";
    return () => {};
  },
};
