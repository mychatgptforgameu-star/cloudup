import test from "node:test";
import assert from "node:assert/strict";
import {
  ACCOUNT_KEY,
  PROFILE_SECTION,
  AUTO_BACKUP_EVERY_MS,
  readAccount,
  writeAccount,
  autoBackupDue,
  lastLine,
  modeLabel,
  modeInfo,
  normalizeProfile,
  backupName,
} from "../planner/account.js";
import { todayIso, thaiDate } from "../planner/util.js";

function memStorage(initial = {}) {
  const m = new Map(Object.entries(initial));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    m,
  };
}

const fixedBytes = () => Uint8Array.from({ length: 16 }, (_, i) => i);

test("account constants", () => {
  assert.equal(ACCOUNT_KEY, "cloudup.account.v1");
  assert.equal(PROFILE_SECTION, "profile");
  assert.equal(AUTO_BACKUP_EVERY_MS, 86400000);
});

test("readAccount creates, saves and persists a 32-char lowercase hex deviceId", () => {
  const storage = memStorage();
  const first = readAccount(storage, fixedBytes);
  assert.equal(first.deviceId, "000102030405060708090a0b0c0d0e0f");
  assert.match(first.deviceId, /^[a-f0-9]{32}$/);
  assert.deepEqual(first, { deviceId: first.deviceId, autoBackup: false, lastBackupAt: null, lastBackupWhere: null, lastAutoAt: null });
  const saved = JSON.parse(storage.getItem(ACCOUNT_KEY));
  assert.equal(saved.deviceId, first.deviceId);
  // Persisted: a second read keeps the same id even with other bytes.
  const second = readAccount(storage, () => new Uint8Array(16).fill(255));
  assert.equal(second.deviceId, first.deviceId);
});

test("readAccount default bytes give a valid random deviceId", () => {
  const a = readAccount(memStorage());
  const b = readAccount(memStorage());
  assert.match(a.deviceId, /^[a-f0-9]{32}$/);
  assert.match(b.deviceId, /^[a-f0-9]{32}$/);
  assert.notEqual(a.deviceId, b.deviceId);
});

test("readAccount falling back when randomBytes throws or is short", () => {
  const storage = memStorage();
  const acc = readAccount(storage, () => {
    throw new Error("boom");
  });
  assert.match(acc.deviceId, /^[a-f0-9]{32}$/);
  const short = readAccount(memStorage(), () => new Uint8Array(3));
  assert.match(short.deviceId, /^[a-f0-9]{32}$/);
});

test("readAccount bad JSON gives defaults and never throws", () => {
  const storage = memStorage({ [ACCOUNT_KEY]: "{not json" });
  const acc = readAccount(storage, fixedBytes);
  assert.equal(acc.deviceId, "000102030405060708090a0b0c0d0e0f");
  assert.equal(acc.autoBackup, false);
  assert.equal(acc.lastBackupAt, null);
  assert.equal(acc.lastBackupWhere, null);
  assert.equal(acc.lastAutoAt, null);
  assert.equal(JSON.parse(storage.getItem(ACCOUNT_KEY)).deviceId, acc.deviceId);
});

test("readAccount wrong shapes give defaults", () => {
  for (const raw of ["null", "42", "[]", "\"x\""]) {
    const acc = readAccount(memStorage({ [ACCOUNT_KEY]: raw }), fixedBytes);
    assert.equal(acc.deviceId, "000102030405060708090a0b0c0d0e0f");
    assert.equal(acc.autoBackup, false);
  }
});

test("readAccount survives a throwing or missing storage", () => {
  const throwing = {
    getItem() {
      throw new Error("blocked");
    },
    setItem() {
      throw new Error("blocked");
    },
  };
  const acc = readAccount(throwing, fixedBytes);
  assert.equal(acc.deviceId, "000102030405060708090a0b0c0d0e0f");
  assert.equal(acc.autoBackup, false);
  assert.match(readAccount(null).deviceId, /^[a-f0-9]{32}$/);
  assert.match(readAccount(undefined).deviceId, /^[a-f0-9]{32}$/);
});

test("readAccount normalizes fields and keeps valid ones", () => {
  const storage = memStorage({
    [ACCOUNT_KEY]: JSON.stringify({
      deviceId: "ABCDEF".repeat(5) + "ab",
      autoBackup: "yes",
      lastBackupAt: "100",
      lastBackupWhere: "cloud",
      lastAutoAt: -5,
    }),
  });
  const acc = readAccount(storage, fixedBytes);
  // Invalid deviceId -> fresh one; bad fields -> defaults.
  assert.equal(acc.deviceId, "000102030405060708090a0b0c0d0e0f");
  assert.equal(acc.autoBackup, false);
  assert.equal(acc.lastBackupAt, null);
  assert.equal(acc.lastBackupWhere, null);
  assert.equal(acc.lastAutoAt, null);

  const good = {
    deviceId: "a".repeat(32),
    autoBackup: true,
    lastBackupAt: 1000,
    lastBackupWhere: "file",
    lastAutoAt: 2000,
  };
  const s2 = memStorage({ [ACCOUNT_KEY]: JSON.stringify(good) });
  assert.deepEqual(readAccount(s2, fixedBytes), good);
});

test("writeAccount saves the normalized account and never throws", () => {
  const storage = memStorage();
  const saved = writeAccount(storage, {
    deviceId: "b".repeat(32),
    autoBackup: true,
    lastBackupAt: 123,
    lastBackupWhere: "drive",
    lastAutoAt: 456,
  });
  assert.deepEqual(saved, { deviceId: "b".repeat(32), autoBackup: true, lastBackupAt: 123, lastBackupWhere: "drive", lastAutoAt: 456 });
  assert.deepEqual(JSON.parse(storage.getItem(ACCOUNT_KEY)), saved);
  const fresh = writeAccount(storage, { deviceId: "bad" });
  assert.match(fresh.deviceId, /^[a-f0-9]{32}$/);
  assert.equal(fresh.autoBackup, false);
  const throwing = {
    setItem() {
      throw new Error("blocked");
    },
  };
  assert.equal(writeAccount(throwing, { deviceId: "c".repeat(32) }).deviceId, "c".repeat(32));
  assert.equal(writeAccount(null, { deviceId: "c".repeat(32) }).deviceId, "c".repeat(32));
});

test("autoBackupDue: edges at 86 399 999 ms and 86 400 000 ms", () => {
  const base = 1000000;
  const on = { autoBackup: true, lastAutoAt: base };
  assert.equal(autoBackupDue(on, base + 86399999), false);
  assert.equal(autoBackupDue(on, base + 86400000), true);
  assert.equal(autoBackupDue(on, base + 86400001), true);
  assert.equal(autoBackupDue(on, base), false);
});

test("autoBackupDue: off, never run, bad input", () => {
  assert.equal(autoBackupDue({ autoBackup: false, lastAutoAt: null }, 5000), false);
  assert.equal(autoBackupDue({ autoBackup: false, lastAutoAt: 1 }, 999999999999), false);
  assert.equal(autoBackupDue({ autoBackup: true, lastAutoAt: null }, 5000), true);
  assert.equal(autoBackupDue({ autoBackup: true, lastAutoAt: 0 }, 5000), true);
  assert.equal(autoBackupDue({ autoBackup: true }, 5000), true);
  assert.equal(autoBackupDue(null, 5000), false);
  assert.equal(autoBackupDue(undefined, 5000), false);
  assert.equal(autoBackupDue({ autoBackup: true, lastAutoAt: 10 }, NaN), false);
});

test("lastLine: never backed up", () => {
  assert.equal(lastLine(null), "ยังไม่เคยสำรอง");
  assert.equal(lastLine({ lastBackupAt: null }), "ยังไม่เคยสำรอง");
  assert.equal(lastLine({}), "ยังไม่เคยสำรอง");
  assert.equal(lastLine({ lastBackupAt: "x", lastBackupWhere: "drive" }), "ยังไม่เคยสำรอง");
});

test("lastLine: Google Drive and file forms in phone-local time", () => {
  const at = new Date(2026, 11, 16, 9, 5, 0, 0).getTime();
  const date = thaiDate(todayIso(new Date(at)), false);
  assert.equal(lastLine({ lastBackupAt: at, lastBackupWhere: "drive" }), `สำรองล่าสุด ${date} 09:05 · Google Drive`);
  assert.equal(lastLine({ lastBackupAt: at, lastBackupWhere: "file" }), `สำรองล่าสุด ${date} 09:05 · ไฟล์`);
  // Unknown "where" falls back to ไฟล์.
  assert.equal(lastLine({ lastBackupAt: at, lastBackupWhere: null }), `สำรองล่าสุด ${date} 09:05 · ไฟล์`);
});

test("lastLine: zero-padded hours and minutes", () => {
  const at = new Date(2026, 0, 2, 0, 7, 0, 0).getTime();
  const date = thaiDate(todayIso(new Date(at)), false);
  assert.equal(lastLine({ lastBackupAt: at, lastBackupWhere: "drive" }), `สำรองล่าสุด ${date} 00:07 · Google Drive`);
});

test("modeLabel both states", () => {
  assert.equal(modeLabel({ autoBackup: false }), "โหมดใช้งานในเครื่อง");
  assert.equal(modeLabel({ autoBackup: true }), "ในเครื่อง + สำรองอัตโนมัติ");
  assert.equal(modeLabel(null), "โหมดใช้งานในเครื่อง");
  assert.equal(modeLabel({}), "โหมดใช้งานในเครื่อง");
});

test("modeInfo both states", () => {
  assert.equal(modeInfo({ autoBackup: false }), "ตอนนี้แอปทำงานแบบเก็บข้อมูลในเครื่อง ข้อมูลจะถูกบันทึกและใช้งานบนอุปกรณ์นี้เท่านั้น");
  assert.equal(modeInfo({ autoBackup: true }), "ข้อมูลเก็บในเครื่องนี้ และสำรองขึ้น Google Drive อัตโนมัติวันละครั้งเมื่อเปิดแอป");
  assert.equal(modeInfo(null), "ตอนนี้แอปทำงานแบบเก็บข้อมูลในเครื่อง ข้อมูลจะถูกบันทึกและใช้งานบนอุปกรณ์นี้เท่านั้น");
});

test("normalizeProfile trims, cuts to 40 chars and accepts a data:image avatar", () => {
  assert.deepEqual(normalizeProfile(undefined), { name: "", avatar: null });
  assert.deepEqual(normalizeProfile(null), { name: "", avatar: null });
  assert.deepEqual(normalizeProfile("x"), { name: "", avatar: null });
  assert.deepEqual(normalizeProfile([]), { name: "", avatar: null });
  assert.deepEqual(normalizeProfile({ name: "  ต้น  ", avatar: null }), { name: "ต้น", avatar: null });
  const long = "ก".repeat(45);
  assert.equal(normalizeProfile({ name: long }).name, "ก".repeat(40));
  assert.equal(normalizeProfile({ name: `  ${"a".repeat(39)}  ` }).name, "a".repeat(39));
  assert.deepEqual(normalizeProfile({ name: 123, avatar: "data:image/jpeg;base64,AAAA" }), { name: "", avatar: "data:image/jpeg;base64,AAAA" });
});

test("normalizeProfile rejects bad avatars", () => {
  assert.equal(normalizeProfile({ avatar: "https://example.com/a.jpg" }).avatar, null);
  assert.equal(normalizeProfile({ avatar: "javascript:alert(1)" }).avatar, null);
  assert.equal(normalizeProfile({ avatar: 12 }).avatar, null);
  assert.equal(normalizeProfile({ avatar: "data:text/html;base64,AAAA" }).avatar, null);
  const ok = "data:image/jpeg;base64," + "A".repeat(80000 - 23);
  assert.equal(ok.length, 80000);
  assert.equal(normalizeProfile({ avatar: ok }).avatar, ok);
  const tooLong = ok + "A";
  assert.equal(normalizeProfile({ avatar: tooLong }).avatar, null);
});

test("backupName", () => {
  assert.equal(backupName("2026-12-16"), "cloudup-backup-2026-12-16.json");
  assert.equal(backupName("2027-01-01"), "cloudup-backup-2027-01-01.json");
});
