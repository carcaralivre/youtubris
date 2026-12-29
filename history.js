// The background script is the only writer of the legacy watched map.
const VIDEO_ID = /^[\w-]{11}$/;
const GUIDE_DATA = ["websiteContent", "websiteActivity"];
let historyWrites = Promise.resolve();

function saveHistory(entries, keepExisting) {
  const write = historyWrites.then(async () => {
    const { watched } = await browser.storage.local.get({ watched: {} });
    let changed = 0;
    for (const [id, title] of entries) {
      const exists = Object.hasOwn(watched, id);
      if (exists && (keepExisting || watched[id]?.title === title || title === "YouTube")) continue;
      watched[id] = { title };
      changed++;
    }
    if (changed) await browser.storage.local.set({ watched });
    return changed;
  });
  historyWrites = write.catch(() => {});
  return write;
}

browser.runtime.onMessage.addListener((message, sender) => {
  if (sender.id !== browser.runtime.id) return;
  const youtube = sender.tab && sender.frameId === 0 &&
    sender.url?.startsWith("https://www.youtube.com/");

  if (message?.type === "record-video" && youtube && !sender.tab.incognito &&
      typeof message.id === "string" && VIDEO_ID.test(message.id) &&
      typeof message.title === "string") {
    return saveHistory([[message.id, message.title]], false);
  }

  if (message?.type === "import-history" && sender.url === browser.runtime.getURL("options.html")) {
    const entries = Object.entries(message.watched ?? {})
      .filter(([id, entry]) => VIDEO_ID.test(id) && typeof entry?.title === "string")
      .map(([id, entry]) => [id, entry.title]);
    return saveHistory(entries, true);
  }

  if (message?.type === "guide-consent" && youtube) {
    return browser.permissions.contains({ data_collection: GUIDE_DATA }).then(granted => {
      if (!granted) browser.runtime.openOptionsPage();
      return granted;
    });
  }
});
