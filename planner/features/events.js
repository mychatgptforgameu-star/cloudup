// planner/features/events.js — STUB (contract placeholder). Replaced by the real feature.
export const feature = {
  id: "events",
  title: "ปฏิทิน",
  group: "tab",
  icon: "./planner/art/events.webp",
  emoji: "📅",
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
    el.textContent = "ปฏิทิน";
    return () => {};
  },
};
