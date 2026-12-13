// planner/features/routine.js — STUB (contract placeholder). Replaced by the real feature.
export const feature = {
  id: "routine",
  title: "รูทีนเป้าหมายเล็กๆ",
  group: "plan",
  icon: "./planner/art/routine.webp",
  emoji: "🌱",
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
    el.textContent = "รูทีนเป้าหมายเล็กๆ";
    return () => {};
  },
};
