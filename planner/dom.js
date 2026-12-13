// planner/dom.js — tiny element builder shared by the planner screens.
// h("div", { class: "p-card", onclick: fn, dataset: { id: "a" }, style: "..." }, "text", child, [more], null)
// Props: class, text, html (trusted strings only), dataset, style, on<event> (function), any other key -> attribute
// (true -> empty attribute, false/null/undefined -> skipped). Children: string/number -> text node, Node, array (flattened), null/false skipped.
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value === undefined || value === null || value === false) continue;
      if (key === "class") el.className = String(value);
      else if (key === "text") el.textContent = String(value);
      else if (key === "html") el.innerHTML = String(value);
      else if (key === "dataset") Object.assign(el.dataset, value);
      else if (key === "style") el.setAttribute("style", String(value));
      else if (key.startsWith("on") && typeof value === "function") el.addEventListener(key.slice(2).toLowerCase(), value);
      else if (key === "value" && "value" in el) el.value = value;
      else if (key === "checked" && "checked" in el) el.checked = Boolean(value);
      else el.setAttribute(key, value === true ? "" : String(value));
    }
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const child of children) {
    if (child === null || child === undefined || child === false || child === true) continue;
    if (Array.isArray(child)) append(el, child);
    else if (typeof child === "string" || typeof child === "number") el.appendChild(document.createTextNode(String(child)));
    else el.appendChild(child);
  }
}

// Replace all children of el.
export function clear(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
  return el;
}
