// planner/features/diary-tools.js — media tools of the diary editor: images, stickers, emoji,
// voice, drawing, media rendering. Pure helpers stay node-safe; DOM only inside the functions.
import { h } from "../dom.js";
import { uid } from "../util.js";
import { STICKERS, EMOJIS, INK, MAX_IMAGES_PER_PICK, MAX_RECORD_SECONDS } from "./diary-const.js";
import { compressImage } from "../media.js";

const MIC_TOAST = "ใช้ไมโครโฟนไม่ได้ ตรวจสิทธิ์ไมค์ของเบราว์เซอร์";
const AUDIO_MIMES = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm"];

// seconds -> "m:ss" (floor); bad input -> "0:00"
export function formatDuration(sec) {
  const s = Number(sec);
  if (!Number.isFinite(s) || s < 0) return "0:00";
  const total = Math.floor(s);
  const m = Math.floor(total / 60);
  return `${m}:${String(total % 60).padStart(2, "0")}`;
}

// first recording type this browser supports, "" when none (or no tester given)
export function pickMime(isTypeSupported) {
  if (typeof isTypeSupported !== "function") return "";
  for (const type of AUDIO_MIMES) {
    let ok = false;
    try {
      ok = Boolean(isTypeSupported(type));
    } catch {
      ok = false;
    }
    if (ok) return type;
  }
  return "";
}

// STICKERS + their art file name, for the sticker picker
export function stickerItems() {
  return STICKERS.map((s) => ({ name: s.name, emoji: s.emoji, art: "st-" + s.name }));
}

export function stickerEmoji(name) {
  const found = STICKERS.find((s) => s.name === name);
  return found ? found.emoji : "💗";
}

// ---- overlay shell: dim area + bottom panel with a title row. close(value) removes it and resolves. ----
function openOverlay(title) {
  const id = "dt-" + uid();
  const root = h("div", { class: "dt-overlay" });
  const panel = h("div", {
    class: "dt-panel",
    role: "dialog",
    "aria-modal": "true",
    "aria-labelledby": id,
  });
  const body = h("div", { class: "dt-body" });
  const head = h(
    "div",
    { class: "dt-head" },
    h("h2", { class: "dt-title", id }, title),
    h("button", { class: "p-btn ghost dt-cancel", type: "button" }, "ยกเลิก"),
  );
  panel.append(head, body);
  root.append(panel);
  let onClose = () => {};
  const close = (value) => {
    root.remove();
    onClose(value);
  };
  head.querySelector(".dt-cancel").addEventListener("click", () => close(null));
  root.addEventListener("click", (e) => {
    if (e.target === root) close(null);
  });
  document.body.appendChild(root);
  return { root, panel, body, close, set onclose(fn) { onClose = fn; } };
}

// ---- 1. images ----
export function pickImages(ctx) {
  return new Promise((resolve) => {
    const input = h("input", { type: "file", accept: "image/*", multiple: true, class: "dt-input" });
    let settled = false;
    let picked = false;
    let timer = 0;
    const done = (list) => {
      if (settled) return;
      settled = true;
      window.removeEventListener("focus", onFocus);
      if (timer) clearTimeout(timer);
      input.remove();
      resolve(list);
    };
    // browsers without the input "cancel" event: an empty pick after focus means cancel
    const onFocus = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        if (!picked) done([]);
      }, 1000);
    };
    input.addEventListener("cancel", () => done([]));
    input.addEventListener("change", async () => {
      picked = true;
      const files = Array.from(input.files || []).slice(0, MAX_IMAGES_PER_PICK);
      if (files.length === 0) {
        done([]);
        return;
      }
      const out = [];
      for (const file of files) {
        try {
          const blob = await compressImage(file);
          const ref = await ctx.media.put(blob);
          out.push({ id: "a_" + uid(), kind: "image", ref });
        } catch {
          ctx.toast("เพิ่มรูปไม่ได้ 1 รูป");
        }
      }
      done(out);
    });
    document.body.appendChild(input);
    window.addEventListener("focus", onFocus);
    input.click();
  });
}

// ---- 2. stickers ----
export function pickSticker(ctx) {
  return new Promise((resolve) => {
    const o = openOverlay("สติกเกอร์");
    o.onclose = resolve;
    const grid = h("div", { class: "dt-grid dt-stickers" });
    for (const s of stickerItems()) {
      grid.append(
        h(
          "button",
          {
            class: "dt-cell dt-sticker-cell",
            type: "button",
            "aria-label": s.name,
            onclick: () => o.close(s.name),
          },
          ctx.art(s.art, s.emoji, "dt-sticker"),
        ),
      );
    }
    o.body.append(grid);
  });
}

// ---- 3. emoji ----
export function pickEmoji(ctx) {
  return new Promise((resolve) => {
    const o = openOverlay("อีโมจิ");
    o.onclose = resolve;
    const grid = h("div", { class: "dt-grid dt-emojis" });
    for (const emoji of EMOJIS) {
      grid.append(
        h(
          "button",
          {
            class: "dt-cell dt-emoji-cell",
            type: "button",
            "aria-label": emoji,
            onclick: () => o.close(emoji),
          },
          emoji,
        ),
      );
    }
    o.body.append(grid);
  });
}

// ---- 4. voice recording ----
export function recordVoice(ctx) {
  return new Promise((resolve) => {
    const nav = typeof navigator === "undefined" ? null : navigator;
    if (!nav || !nav.mediaDevices || typeof nav.mediaDevices.getUserMedia !== "function" || typeof window.MediaRecorder !== "function") {
      ctx.toast(MIC_TOAST);
      resolve(null);
      return;
    }
    const o = openOverlay("อัดเสียง");
    let stream = null;
    let rec = null;
    let chunks = [];
    let tick = 0;
    let url = "";
    let startedAt = 0;
    let dur = 0;
    let blob = null;
    let state = "idle";

    const timerEl = h("div", { class: "dt-timer" }, "0:00");
    const micBtn = h("button", { class: "dt-mic", type: "button", "aria-label": "เริ่มอัด" }, "🎙️");
    const hint = h("p", { class: "p-sub dt-hint" }, "กดปุ่มเพื่อเริ่มอัดเสียง");
    const stage = h("div", { class: "dt-voice" }, micBtn, timerEl, hint);
    const actions = h("div", { class: "dt-actions" });
    o.body.append(stage, actions);

    const stopTracks = () => {
      if (!stream) return;
      for (const track of stream.getTracks()) track.stop();
      stream = null;
    };
    const stopTick = () => {
      if (tick) clearInterval(tick);
      tick = 0;
    };
    const cleanup = () => {
      stopTick();
      if (state === "starting" || state === "recording" || state === "stopping") state = "cancelled";
      if (rec && rec.state !== "inactive") {
        try {
          rec.stop();
        } catch {
          /* already stopped */
        }
      }
      stopTracks();
      if (url) {
        URL.revokeObjectURL(url);
        url = "";
      }
    };
    o.onclose = (result) => {
      cleanup();
      resolve(result);
    };

    async function start() {
      if (state === "starting" || state === "recording") return;
      state = "starting";
      try {
        stream = await nav.mediaDevices.getUserMedia({ audio: true });
      } catch {
        if (state === "cancelled") return;
        state = "idle";
        ctx.toast(MIC_TOAST);
        o.close(null);
        return;
      }
      if (state === "cancelled") {
        stopTracks();
        return;
      }
      const mime = pickMime(
        typeof window.MediaRecorder.isTypeSupported === "function"
          ? window.MediaRecorder.isTypeSupported.bind(window.MediaRecorder)
          : undefined,
      );
      try {
        rec = mime ? new window.MediaRecorder(stream, { mimeType: mime }) : new window.MediaRecorder(stream);
      } catch {
        rec = new window.MediaRecorder(stream);
      }
      chunks = [];
      blob = null;
      dur = 0;
      state = "recording";
      startedAt = Date.now();
      timerEl.textContent = "0:00";
      hint.textContent = "กำลังอัด ...";
      micBtn.classList.add("on");
      micBtn.setAttribute("aria-label", "หยุดอัด");
      rec.addEventListener("dataavailable", (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      });
      rec.addEventListener("stop", onStop);
      tick = setInterval(() => {
        const secs = Math.floor((Date.now() - startedAt) / 1000);
        timerEl.textContent = formatDuration(Math.min(secs, MAX_RECORD_SECONDS));
        if (secs >= MAX_RECORD_SECONDS) stop();
      }, 250);
      rec.start();
    }

    function stop() {
      if (state !== "recording" || !rec) return;
      state = "stopping";
      try {
        rec.stop();
      } catch {
        /* ignore */
      }
    }

    function onStop() {
      stopTick();
      stopTracks();
      if (state === "cancelled") return;
      state = "done";
      dur = Math.min(Math.max(1, Math.round((Date.now() - startedAt) / 1000)), MAX_RECORD_SECONDS);
      blob = new Blob(chunks, { type: rec && rec.mimeType ? rec.mimeType : "audio/webm" });
      timerEl.textContent = formatDuration(dur);
      micBtn.classList.remove("on");
      micBtn.setAttribute("aria-label", "อัดใหม่");
      hint.hidden = true;
      if (url) URL.revokeObjectURL(url);
      url = URL.createObjectURL(blob);
      stage.append(h("audio", { class: "dt-preview", controls: true, src: url }));
      actions.replaceChildren(
        h("button", { class: "p-btn", type: "button", onclick: restart }, "อัดใหม่"),
        h(
          "button",
          {
            class: "p-btn primary",
            type: "button",
            onclick: async () => {
              try {
                const ref = await ctx.media.put(blob);
                o.close({ id: "a_" + uid(), kind: "audio", ref, dur });
              } catch {
                ctx.toast("บันทึกเสียงไม่ได้");
              }
            },
          },
          "ใช้เสียงนี้",
        ),
      );
    }

    function restart() {
      actions.replaceChildren();
      const preview = stage.querySelector("audio");
      if (preview) preview.remove();
      if (url) {
        URL.revokeObjectURL(url);
        url = "";
      }
      state = "idle";
      timerEl.textContent = "0:00";
      start();
    }

    micBtn.addEventListener("click", () => {
      if (state === "recording") stop();
      else if (state === "idle" || state === "done") restart();
    });
  });
}

// ---- 5. finger drawing ----
export function drawPad(ctx) {
  return new Promise((resolve) => {
    const o = openOverlay("วาดรูป");
    o.onclose = resolve;

    const wrap = h("div", { class: "dt-canvas-wrap" });
    const canvas = h("canvas", { class: "dt-canvas" });
    const cssW = Math.max(240, Math.min(480, window.innerWidth - 48));
    const cssH = Math.round((cssW * 3) / 4);
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    canvas.style.width = cssW + "px";
    canvas.style.height = cssH + "px";
    wrap.append(canvas);
    const c2d = canvas.getContext("2d");
    c2d.scale(dpr, dpr);

    let ink = INK[0].value;
    let size = 6;
    let eraser = false;
    let strokes = [];
    let current = null;

    function drawStroke(st) {
      const pts = st.points;
      c2d.lineCap = "round";
      c2d.lineJoin = "round";
      c2d.strokeStyle = st.color;
      c2d.fillStyle = st.color;
      c2d.lineWidth = st.size;
      if (pts.length === 1) {
        c2d.beginPath();
        c2d.arc(pts[0].x, pts[0].y, st.size / 2, 0, Math.PI * 2);
        c2d.fill();
        return;
      }
      c2d.beginPath();
      c2d.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length - 1; i++) {
        const mx = (pts[i].x + pts[i + 1].x) / 2;
        const my = (pts[i].y + pts[i + 1].y) / 2;
        c2d.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
      }
      const last = pts[pts.length - 1];
      c2d.lineTo(last.x, last.y);
      c2d.stroke();
    }

    function paint() {
      c2d.save();
      c2d.setTransform(1, 0, 0, 1, 0, 0);
      c2d.fillStyle = "#fff";
      c2d.fillRect(0, 0, canvas.width, canvas.height);
      c2d.restore();
      for (const st of strokes) drawStroke(st);
      if (current) drawStroke(current);
    }

    const posOf = (e) => {
      const rect = canvas.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    };
    canvas.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      current = { color: eraser ? "#ffffff" : ink, size, points: [posOf(e)] };
      paint();
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!current) return;
      current.points.push(posOf(e));
      paint();
    });
    const endStroke = () => {
      if (!current) return;
      strokes.push(current);
      current = null;
      paint();
    };
    canvas.addEventListener("pointerup", endStroke);
    canvas.addEventListener("pointercancel", endStroke);

    // controls
    const colorRow = h("div", { class: "dt-draw-row" });
    const colorBtns = [];
    for (const c of INK) {
      const dot = h("button", {
        class: "dt-dot",
        type: "button",
        "aria-label": c.label,
        "aria-pressed": String(c.value === ink && !eraser),
        style: `background:${c.value}`,
        onclick: () => {
          ink = c.value;
          eraser = false;
          markColors();
        },
      });
      colorBtns.push(dot);
      colorRow.append(dot);
    }
    const markColors = () => {
      colorBtns.forEach((b, i) => b.setAttribute("aria-pressed", String(INK[i].value === ink && !eraser)));
      eraserBtn.setAttribute("aria-pressed", String(eraser));
    };

    const sizeRow = h("div", { class: "dt-draw-row" });
    const sizeBtns = [];
    for (const px of [3, 6, 12]) {
      const b = h(
        "button",
        {
          class: "dt-size",
          type: "button",
          "aria-label": "ขนาด " + px,
          "aria-pressed": String(px === size),
          onclick: () => {
            size = px;
            sizeBtns.forEach((x) => x.setAttribute("aria-pressed", "false"));
            b.setAttribute("aria-pressed", "true");
          },
        },
        h("i", { style: `width:${px}px;height:${px}px` }),
      );
      sizeBtns.push(b);
      sizeRow.append(b);
    }

    const eraserBtn = h(
      "button",
      {
        class: "p-btn small dt-eraser",
        type: "button",
        "aria-pressed": "false",
        onclick: () => {
          eraser = true;
          markColors();
        },
      },
      "ยางลบ",
    );

    const toolsRow = h(
      "div",
      { class: "dt-draw-row" },
      eraserBtn,
      h(
        "button",
        {
          class: "p-btn small",
          type: "button",
          onclick: () => {
            strokes.pop();
            paint();
          },
        },
        "ย้อนกลับ",
      ),
      h(
        "button",
        {
          class: "p-btn small",
          type: "button",
          onclick: () => {
            strokes = [];
            current = null;
            paint();
          },
        },
        "ล้าง",
      ),
    );

    const useBtn = h(
      "button",
      {
        class: "p-btn primary dt-use",
        type: "button",
        onclick: () => {
          if (strokes.length === 0) {
            ctx.toast("ยังไม่ได้วาด");
            return;
          }
          canvas.toBlob(async (b) => {
            if (!b) {
              ctx.toast("บันทึกรูปไม่ได้");
              return;
            }
            try {
              const ref = await ctx.media.put(b);
              o.close({ id: "a_" + uid(), kind: "drawing", ref });
            } catch {
              ctx.toast("บันทึกรูปไม่ได้");
            }
          }, "image/png");
        },
      },
      "ใช้รูปนี้",
    );

    o.body.append(wrap, colorRow, sizeRow, toolsRow, h("div", { class: "dt-actions" }, useBtn));
    paint();
  });
}

// ---- 6. rendering ----
function openViewer(url) {
  const ov = h("div", { class: "dt-overlay dt-viewer" }, h("img", { class: "dt-viewer-img", src: url, alt: "" }));
  ov.addEventListener("click", () => ov.remove());
  document.body.appendChild(ov);
}

export function renderMedia(item, ctx, { onRemove } = {}) {
  const kind = item.kind;
  const root = h("div", { class: "dt-media dt-" + kind });
  root._urls = [];
  root._alive = true;

  if (kind === "image" || kind === "drawing") {
    const img = h("img", { class: "dt-media-img", alt: kind === "drawing" ? "รูปวาด" : "รูป" });
    const note = h("span", { class: "p-sub dt-media-note" }, "…");
    root.append(img, note);
    (async () => {
      try {
        const blob = await ctx.media.get(item.ref);
        if (!blob) throw new Error("missing");
        const url = URL.createObjectURL(blob);
        if (!root._alive) {
          URL.revokeObjectURL(url);
          return;
        }
        root._urls.push(url);
        img.src = url;
        img.addEventListener("click", () => openViewer(url));
        note.remove();
      } catch {
        note.textContent = "ไม่พบไฟล์";
      }
    })();
  } else if (kind === "audio") {
    const total = formatDuration(item.dur);
    const time = h("span", { class: "dt-audio-time" }, `0:00 / ${total}`);
    const play = h("button", { class: "dt-audio-play", type: "button", "aria-label": "เล่น" }, "▶");
    const audio = h("audio", { preload: "metadata" });
    root._audio = audio;
    (async () => {
      try {
        const blob = await ctx.media.get(item.ref);
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        if (!root._alive) {
          URL.revokeObjectURL(url);
          return;
        }
        root._urls.push(url);
        audio.src = url;
      } catch {
        /* silent: row still shows the duration */
      }
    })();
    play.addEventListener("click", () => {
      if (audio.paused) audio.play().catch(() => {});
      else audio.pause();
    });
    audio.addEventListener("play", () => {
      play.textContent = "⏸";
      play.setAttribute("aria-label", "หยุด");
    });
    audio.addEventListener("pause", () => {
      play.textContent = "▶";
      play.setAttribute("aria-label", "เล่น");
    });
    audio.addEventListener("ended", () => {
      play.textContent = "▶";
      time.textContent = `0:00 / ${total}`;
    });
    audio.addEventListener("timeupdate", () => {
      time.textContent = `${formatDuration(audio.currentTime)} / ${total}`;
    });
    root.append(h("div", { class: "dt-audio-row" }, play, time, audio));
  } else if (kind === "sticker") {
    root.append(ctx.art("st-" + item.ref, stickerEmoji(item.ref), "dt-sticker-big"));
  }

  if (typeof onRemove === "function") {
    root.append(h("button", { class: "dt-remove", type: "button", "aria-label": "ลบ", onclick: () => onRemove(item) }, "×"));
  }
  return root;
}

// revoke every object URL renderMedia made on el or inside it
export function releaseMedia(el) {
  if (!el) return;
  const all = [el, ...el.querySelectorAll("*")];
  for (const node of all) {
    node._alive = false;
    if (node._audio && typeof node._audio.pause === "function") {
      try {
        node._audio.pause();
      } catch {
        /* ignore */
      }
    }
    if (Array.isArray(node._urls)) {
      for (const url of node._urls) URL.revokeObjectURL(url);
      node._urls = [];
    }
  }
}
