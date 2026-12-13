import test from "node:test";
import assert from "node:assert/strict";
import {
  formatDuration,
  pickMime,
  stickerItems,
  stickerEmoji,
  pickImages,
  pickSticker,
  pickEmoji,
  recordVoice,
  drawPad,
  renderMedia,
  releaseMedia,
} from "../planner/features/diary-tools.js";
import { STICKERS, EMOJIS, MAX_RECORD_SECONDS, MAX_IMAGES_PER_PICK, INK } from "../planner/features/diary-const.js";

test("formatDuration counts minutes and seconds", () => {
  assert.equal(formatDuration(0), "0:00");
  assert.equal(formatDuration(5), "0:05");
  assert.equal(formatDuration(65), "1:05");
  assert.equal(formatDuration(3599), "59:59");
  assert.equal(formatDuration(MAX_RECORD_SECONDS), "5:00");
});

test("formatDuration floors and guards bad input", () => {
  assert.equal(formatDuration(65.9), "1:05");
  assert.equal(formatDuration("60"), "1:00");
  assert.equal(formatDuration(NaN), "0:00");
  assert.equal(formatDuration(-3), "0:00");
  assert.equal(formatDuration(undefined), "0:00");
  assert.equal(formatDuration(Infinity), "0:00");
});

test("pickMime returns the first supported type", () => {
  assert.equal(pickMime((t) => t === "audio/mp4"), "audio/mp4");
  assert.equal(pickMime((t) => t === "audio/webm;codecs=opus"), "audio/webm;codecs=opus");
  assert.equal(pickMime((t) => t === "audio/webm"), "audio/webm");
});

test("pickMime prefers mp4 over webm", () => {
  assert.equal(pickMime(() => true), "audio/mp4");
});

test("pickMime falls back to empty string", () => {
  assert.equal(pickMime(() => false), "");
  assert.equal(pickMime(), "");
  assert.equal(pickMime("not a function"), "");
});

test("pickMime survives a throwing tester", () => {
  assert.equal(
    pickMime((t) => {
      if (t === "audio/mp4") throw new Error("no");
      return t === "audio/webm";
    }),
    "audio/webm",
  );
});

test("module imports in node without a DOM", () => {
  assert.equal(typeof document, "undefined");
  for (const fn of [pickImages, pickSticker, pickEmoji, recordVoice, drawPad, renderMedia, releaseMedia]) {
    assert.equal(typeof fn, "function");
  }
});

test("stickerItems mirrors STICKERS with art names", () => {
  const items = stickerItems();
  assert.equal(items.length, STICKERS.length);
  assert.deepEqual(
    items,
    STICKERS.map((s) => ({ name: s.name, emoji: s.emoji, art: "st-" + s.name })),
  );
});

test("stickerEmoji finds the emoji and falls back", () => {
  assert.equal(stickerEmoji("heart"), "💗");
  assert.equal(stickerEmoji("unknown"), "💗");
});

test("emoji and ink plates match the constants", () => {
  assert.equal(EMOJIS.length, 40);
  assert.ok(EMOJIS.every((e) => typeof e === "string" && e !== ""));
  assert.equal(INK.length, 6);
  assert.ok(INK.every((c) => /^#[0-9a-f]{6}$/i.test(c.value)));
  assert.equal(MAX_IMAGES_PER_PICK, 10);
  assert.equal(MAX_RECORD_SECONDS, 300);
});
