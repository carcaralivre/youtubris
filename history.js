// The background script is the only one that touches the stored history: one
// "v:<id>" key per video holding its title, so a visit writes a single entry.
const VIDEO_ID = /^[\w-]{11}$/;
const VIDEO_KEY = "v:";
const UNTITLED = "YouTube";
const GUIDE_DATA = ["websiteContent", "websiteActivity"];
const storage = browser.storage.local;

// One operation at a time; a failed one doesn't block the next.
let queue = Promise.resolve();
function enqueue(operation) {
  const result = queue.then(operation);
  queue = result.catch(() => {});
  return result;
}

async function videoKeys() {
  // storage.local.getKeys() only exists from Firefox 143 on.
  const keys = storage.getKeys ? await storage.getKeys() : Object.keys(await storage.get(null));
  return keys.filter(key => key.startsWith(VIDEO_KEY));
}

// Versions up to 2.1 kept every video in a single "watched" map. It is only
// removed once all of its videos are confirmed under their own keys.
async function migrate() {
  const { watched } = await storage.get("watched");
  if (!watched) return;
  const videos = Object.entries(watched)
    .filter(([id]) => VIDEO_ID.test(id))
    .map(([id, entry]) => [VIDEO_KEY + id, typeof entry?.title === "string" ? entry.title : UNTITLED]);
  const keys = videos.map(([key]) => key);
  const existing = await storage.get(keys);
  await storage.set(Object.fromEntries(videos.filter(([key]) => !Object.hasOwn(existing, key))));
  const saved = await storage.get(keys);
  if (Object.keys(saved).length !== keys.length) throw new Error("Incomplete migration");
  await storage.remove("watched");
}

async function recordVideo(id, title) {
  const key = VIDEO_KEY + id;
  const { [key]: saved } = await storage.get(key);
  if (saved === title || (saved !== undefined && title === UNTITLED)) return;
  await storage.set({ [key]: title });
}

// Accepts ImprovedTube's export and ours. Saved titles win over imported ones.
async function importHistory(watched) {
  const entries = watched && typeof watched === "object" && !Array.isArray(watched) ? Object.entries(watched) : [];
  const valid = entries.filter(([id, entry]) => VIDEO_ID.test(id) && typeof entry?.title === "string");
  const existing = await storage.get(valid.map(([id]) => VIDEO_KEY + id));
  const changes = {};
  let added = 0;
  for (const [id, { title }] of valid) {
    const key = VIDEO_KEY + id;
    const saved = existing[key];
    if (saved === undefined) added++;
    else if (saved !== UNTITLED || title === UNTITLED) continue;
    changes[key] = title;
  }
  if (Object.keys(changes).length) await storage.set(changes);
  return { added, valid: valid.length, skipped: entries.length - valid.length };
}

async function exportHistory() {
  const videos = Object.entries(await storage.get(null)).filter(([key]) => key.startsWith(VIDEO_KEY));
  return { watched: Object.fromEntries(videos.map(([key, title]) => [key.slice(VIDEO_KEY.length), { title }])) };
}

enqueue(migrate).catch(() => console.warn("Youtubris: não foi possível converter o histórico."));

browser.runtime.onMessage.addListener((message, sender) => {
  if (sender.id !== browser.runtime.id) return;
  const youtube = sender.tab && sender.frameId === 0 &&
    sender.url?.startsWith("https://www.youtube.com/");

  if (message?.type === "record-video" && youtube && !sender.tab.incognito &&
      typeof message.id === "string" && VIDEO_ID.test(message.id) &&
      typeof message.title === "string") {
    return enqueue(() => recordVideo(message.id, message.title));
  }

  if (sender.url === browser.runtime.getURL("options.html")) {
    switch (message?.type) {
      case "count-history": return enqueue(async () => (await videoKeys()).length);
      case "import-history": return enqueue(() => importHistory(message.watched));
      case "export-history": return enqueue(exportHistory);
      case "clear-history": return enqueue(async () => storage.remove(["watched", ...await videoKeys()]));
    }
  }

  if (message?.type === "guide-consent" && youtube) {
    return browser.permissions.contains({ data_collection: GUIDE_DATA }).then(granted => {
      if (!granted) browser.runtime.openOptionsPage();
      return granted;
    });
  }
});
