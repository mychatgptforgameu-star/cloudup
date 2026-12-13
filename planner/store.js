// planner/store.js — all planner data in one localStorage key, one section per feature id.
// Storage may be missing or throw (private mode): the store then keeps data in memory only.
export const STORE_KEY = "cloudup.planner.v1";
export const EXPORT_APP = "cloudup-planner";

export function createStore(storage) {
  let sections = {};
  const listeners = new Set();
  try {
    const raw = storage && storage.getItem(STORE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.sections === "object" && parsed.sections) sections = parsed.sections;
    }
  } catch {
    sections = {};
  }

  function save() {
    try {
      if (storage) storage.setItem(STORE_KEY, JSON.stringify({ v: 1, sections }));
      return true;
    } catch {
      return false;
    }
  }
  function emit(section) {
    for (const fn of [...listeners]) {
      try {
        fn(section);
      } catch {
        /* a broken listener must not stop the others */
      }
    }
  }

  return {
    // Deep copy: callers may mutate the result freely.
    get(section) {
      const value = sections[section];
      return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
    },
    // Returns false when storage refused the write (data kept in memory).
    set(section, value) {
      sections[section] = JSON.parse(JSON.stringify(value));
      const ok = save();
      emit(section);
      return ok;
    },
    update(section, fn) {
      return this.set(section, fn(this.get(section)));
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    exportAll(now = new Date()) {
      return { app: EXPORT_APP, v: 1, exportedAt: now.toISOString(), sections: JSON.parse(JSON.stringify(sections)) };
    },
    // Replaces everything. Throws Error("bad-backup") on a wrong file; nothing changes then.
    importAll(obj) {
      if (!obj || obj.app !== EXPORT_APP || typeof obj.sections !== "object" || !obj.sections || Array.isArray(obj.sections)) {
        throw new Error("bad-backup");
      }
      sections = JSON.parse(JSON.stringify(obj.sections));
      save();
      emit(null);
    },
    clearAll() {
      sections = {};
      save();
      emit(null);
    },
  };
}
