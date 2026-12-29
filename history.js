// The background script is the only one that touches the stored history. It is
// split by the first character of the video id into up to 64 "w:<character>"
// keys, each a { id: title } map: a visit rewrites a small slice, and reading
// or converting everything stays fast (one key per video took 13 s for 50,000).
const VIDEO_ID = /^[\w-]{11}$/;
const SLICE = "w:";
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

async function readHistory() {
  const slices = Object.entries(await storage.get(null)).filter(([key]) => key.startsWith(SLICE));
  return slices.flatMap(([, videos]) => Object.entries(videos));
}

// Saves [id, title] pairs. An existing title is only replaced when `replace` is
// set or it is still missing. Returns how many videos are new.
async function saveVideos(videos, replace) {
  const slices = await storage.get([...new Set(videos.map(([id]) => SLICE + id[0]))]);
  const changed = {};
  let added = 0;
  for (const [id, title] of videos) {
    const key = SLICE + id[0];
    const slice = slices[key] ??= {};
    const saved = Object.hasOwn(slice, id) ? slice[id] : undefined;
    if (saved === undefined) added++;
    else if (saved === title || title === UNTITLED || !(replace || saved === UNTITLED)) continue;
    slice[id] = title;
    changed[key] = slice;
  }
  if (Object.keys(changed).length) await storage.set(changed);
  return added;
}

// Versions up to 2.1 kept everything in a single "watched" map. It is only
// removed once all of its videos are confirmed in the new place.
async function migrate() {
  const { watched } = await storage.get("watched");
  if (!watched) return;
  const videos = Object.entries(watched)
    .filter(([id]) => VIDEO_ID.test(id))
    .map(([id, entry]) => [id, typeof entry?.title === "string" ? entry.title : UNTITLED]);
  await saveVideos(videos, false);
  const saved = new Set((await readHistory()).map(([id]) => id));
  if (!videos.every(([id]) => saved.has(id))) throw new Error("Incomplete migration");
  await storage.remove("watched");
}

// Accepts ImprovedTube's export and ours. Saved titles win over imported ones.
async function importHistory(watched) {
  const entries = watched && typeof watched === "object" && !Array.isArray(watched) ? Object.entries(watched) : [];
  const valid = entries.filter(([id, entry]) => VIDEO_ID.test(id) && typeof entry?.title === "string");
  const added = await saveVideos(valid.map(([id, { title }]) => [id, title]), false);
  return { added, valid: valid.length, skipped: entries.length - valid.length };
}

async function exportHistory() {
  return { watched: Object.fromEntries((await readHistory()).map(([id, title]) => [id, { title }])) };
}

enqueue(migrate).catch(() => console.warn("Youtubris: não foi possível converter o histórico."));

browser.runtime.onMessage.addListener((message, sender) => {
  if (sender.id !== browser.runtime.id) return;
  const youtube = sender.tab && sender.frameId === 0 &&
    sender.url?.startsWith("https://www.youtube.com/");

  if (message?.type === "record-video" && youtube && !sender.tab.incognito &&
      typeof message.id === "string" && VIDEO_ID.test(message.id) &&
      typeof message.title === "string") {
    return enqueue(() => saveVideos([[message.id, message.title]], true));
  }

  if (sender.url === browser.runtime.getURL("options.html")) {
    switch (message?.type) {
      case "count-history": return enqueue(async () => (await readHistory()).length);
      case "import-history": return enqueue(() => importHistory(message.watched));
      case "export-history": return enqueue(exportHistory);
      case "clear-history": return enqueue(() => storage.clear());
    }
  }

  if (message?.type === "guide-consent" && youtube) {
    return browser.permissions.contains({ data_collection: GUIDE_DATA }).then(granted => {
      if (!granted) browser.runtime.openOptionsPage();
      return granted;
    });
  }
});
