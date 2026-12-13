// planner/shell.js — STUB with the real signatures (see SPEC.md "Shell API"). Replaced by piece "shell".
export function parseRoute(hash) {
  const h = String(hash || "");
  if (h === "#files") return { name: "files" };
  if (h === "#/upload") return { name: "upload" };
  if (h === "#/calendar") return { name: "calendar" };
  if (h === "#/notes") return { name: "notes" };
  if (h === "#/menu") return { name: "menu" };
  const m = /^#\/f\/([a-z]+)$/.exec(h);
  if (m) return { name: "feature", id: m[1] };
  return { name: "plan" };
}

export function createPlanner({ root }) {
  return {
    render(route) {
      root.hidden = false;
      root.textContent = "planner: " + route.name;
    },
    hide() {
      root.hidden = true;
    },
    setActive() {},
  };
}
