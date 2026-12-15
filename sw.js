// sw.js — app-shell cache only. Same-origin files, never Google hosts.
const CACHE = "cloudup-v36";
const SHELL = [
  "./",
  "./index.html",
  "./style.css",
  "./config.js",
  "./app.js",
  "./server.js",
  "./browse.js",
  "./uploader.js",
  "./resume.js",
  "./drive.js",
  "./mock.js",
  "./manifest.webmanifest",
  "./icon.svg",
  "./apple-touch-icon.png",
  "./privacy.html",
  "./planner/dom.js",
  "./planner/util.js",
  "./planner/store.js",
  "./planner/registry.js",
  "./planner/shell.js",
  "./planner/base.css",
  "./planner/shell.css",
  "./planner/account.js",
  "./planner/account.css",
  "./planner/features/matrix.js",
  "./planner/features/matrix.css",
  "./planner/art/matrix.webp",
  "./planner/features/routine.js",
  "./planner/features/routine.css",
  "./planner/art/routine.webp",
  "./planner/features/bills.js",
  "./planner/features/bills.css",
  "./planner/art/bills.webp",
  "./planner/features/weekly.js",
  "./planner/features/weekly.css",
  "./planner/art/weekly.webp",
  "./planner/features/reading.js",
  "./planner/features/reading.css",
  "./planner/art/reading.webp",
  "./planner/features/savings.js",
  "./planner/features/savings.css",
  "./planner/media.js",
  "./planner/features/diary-const.js",
  "./planner/features/diary.js",
  "./planner/features/diary.css",
  "./planner/features/diary-list.js",
  "./planner/features/diary-editor.js",
  "./planner/features/diary-editor.css",
  "./planner/features/diary-tools.js",
  "./planner/features/diary-tools.css",
  "./planner/art/savings.webp",
  "./planner/features/notes.js",
  "./planner/features/notes.css",
  "./planner/art/notes.webp",
  "./planner/features/events.js",
  "./planner/features/events.css",
  "./planner/art/events.webp",
  "./planner/art/tab-calendar.webp",
  "./planner/art/tab-plan.webp",
  "./planner/art/tab-notes.webp",
  "./planner/art/tab-menu.webp",
  "./planner/art/up-media.webp",
  "./planner/art/up-files.webp",
  "./planner/art/up-browse.webp",
  "./planner/art/empty-pets.webp",
  "./planner/art/meadow-pets.webp",
  "./planner/art/pet-duo.webp",
  "./planner/art/pet-duo-hat.webp",
  "./planner/art/st-miso.webp",
  "./planner/art/st-sarang.webp",
  "./planner/art/st-pets.webp",
  "./planner/art/st-pets-hat.webp",
  "./planner/art/menu-backup.webp",
  "./planner/art/menu-cloud.webp",
  "./planner/art/menu-restore.webp",
  "./planner/art/menu-clear.webp",
  "./planner/art/diary.webp",
  "./planner/art/mood-happy.webp",
  "./planner/art/mood-good.webp",
  "./planner/art/mood-meh.webp",
  "./planner/art/mood-sad.webp",
  "./planner/art/mood-angry.webp",
  "./planner/art/st-heart.webp",
  "./planner/art/st-star.webp",
  "./planner/art/st-sun.webp",
  "./planner/art/st-rain.webp",
  "./planner/art/st-flower.webp",
  "./planner/art/st-coffee.webp",
  "./planner/art/st-cake.webp",
  "./planner/art/st-cat.webp",
  "./planner/art/st-dog.webp",
  "./planner/art/st-gift.webp",
  "./planner/art/st-music.webp",
  "./planner/art/st-rainbow.webp",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => cached);
      return network.then((response) => response || cached);  // network first: updates (e.g. CLIENT_ID) show at once
    })
  );
});
