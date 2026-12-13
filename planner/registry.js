// planner/registry.js — every planner feature, in the order the plan grid shows them.
import { feature as matrix } from "./features/matrix.js";
import { feature as routine } from "./features/routine.js";
import { feature as bills } from "./features/bills.js";
import { feature as weekly } from "./features/weekly.js";
import { feature as reading } from "./features/reading.js";
import { feature as savings } from "./features/savings.js";
import { feature as diary } from "./features/diary.js";
import { feature as notes } from "./features/notes.js";
import { feature as events } from "./features/events.js";

export const FEATURES = [matrix, routine, bills, weekly, reading, savings, diary, notes, events];
export const FEATURE_CSS = [...FEATURES.map((f) => `./planner/features/${f.id}.css`), "./planner/features/diary-editor.css", "./planner/features/diary-tools.css"];
export function featureById(id) {
  return FEATURES.find((f) => f.id === id) || null;
}
