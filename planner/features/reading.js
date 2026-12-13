// planner/features/reading.js — STUB (contract placeholder). Replaced by the real feature.
export const feature = {
  id: "reading",
  title: "บันทึกการอ่าน",
  group: "note",
  icon: "./planner/art/reading.webp",
  emoji: "📚",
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
    el.textContent = "บันทึกการอ่าน";
    return () => {};
  },
};
