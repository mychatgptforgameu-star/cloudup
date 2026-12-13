// planner/features/bills.js — STUB (contract placeholder). Replaced by the real feature.
export const feature = {
  id: "bills",
  title: "บิลค่าใช้จ่ายรายเดือน",
  group: "plan",
  icon: "./planner/art/bills.webp",
  emoji: "🧾",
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
    el.textContent = "บิลค่าใช้จ่ายรายเดือน";
    return () => {};
  },
};
