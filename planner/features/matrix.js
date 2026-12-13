// planner/features/matrix.js — STUB (contract placeholder). Replaced by the real feature.
export const feature = {
  id: "matrix",
  title: "ตารางความสำคัญ",
  group: "plan",
  icon: "./planner/art/matrix.webp",
  emoji: "🎯",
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
    el.textContent = "ตารางความสำคัญ";
    return () => {};
  },
};
