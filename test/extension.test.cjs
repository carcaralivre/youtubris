const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const test = require("node:test");
const vm = require("node:vm");
const { webcrypto } = require("node:crypto");

function load(script, globals) {
  const context = vm.createContext(globals);
  vm.runInContext(readFileSync(new URL(script, `file://${__filename}`), "utf8"), context);
  return context;
}

function historyFixture(data = {}) {
  const root = "moz-extension://test/";
  const fixture = { data, rejectWrite: false, writes: 0, incognito: false };
  let handle;
  const pick = keys => keys === null ? data : Object.fromEntries([keys].flat().filter(key => Object.hasOwn(data, key)).map(key => [key, data[key]]));
  load("../history.js", {
    console: { warn() {} },
    browser: {
      storage: { local: {
        get: async keys => structuredClone(pick(keys)),
        set: async changes => {
          if (fixture.rejectWrite) throw new Error("Disk error");
          Object.assign(data, structuredClone(changes));
          fixture.writes++;
        },
        remove: async key => { delete data[key]; },
        clear: async () => { for (const key of Object.keys(data)) delete data[key]; },
      } },
      runtime: { id: "test", getURL: path => root + path, onMessage: { addListener: callback => { handle = callback; } } },
    },
  });
  fixture.options = (type, extra) => handle({ type, ...extra }, { id: "test", url: root + "options.html" });
  fixture.record = (id, title = id) => handle({ type: "record-video", id, title }, {
    id: "test", tab: { incognito: fixture.incognito }, frameId: 0, url: "https://www.youtube.com/watch",
  });
  fixture.page = type => handle({ type }, { id: "test", tab: {}, frameId: 0, url: "https://www.youtube.com/watch" });
  return fixture;
}
const id = letter => letter.repeat(11);

test("history serializes tabs and imports, preserves existing titles and recovers from write errors", async () => {
  const history = historyFixture({ "w:D": { [id("D")]: "Existing" }, "w:E": { [id("E")]: "YouTube" } });
  const [, , result] = await Promise.all([
    history.record(id("A")),
    history.record(id("B")),
    history.options("import-history", { watched: {
      [id("C")]: { title: "Imported" }, [id("D")]: { title: "Duplicate" }, [id("E")]: { title: "Named" }, undefined: { title: "x" },
    } }),
  ]);
  assert.deepEqual({ ...result }, { added: 1, valid: 3, skipped: 1 });
  assert.equal(await history.options("count-history"), 5);
  assert.equal(history.data["w:D"][id("D")], "Existing");
  assert.equal(history.data["w:E"][id("E")], "Named");
  const before = history.writes;
  await history.record(id("D"), "Existing");
  await history.record(id("D"), "YouTube");
  assert.equal(history.writes, before);
  history.rejectWrite = true;
  await assert.rejects(history.record(id("F")), /Disk error/);
  history.rejectWrite = false;
  await history.record(id("G"));
  assert.equal(history.data["w:G"][id("G")], id("G"));
  history.incognito = true;
  await history.record(id("H"));
  assert.equal(Object.hasOwn(history.data, "w:H"), false);
});

test("history moves the single map of older versions into slices", async () => {
  const history = historyFixture({
    "w:A": { [id("A")]: "Newer" },
    watched: { [id("A")]: { title: "Older" }, [id("B")]: { title: "B" }, [id("C")]: {}, constructor: { title: "Id" }, undefined: { title: "x" } },
  });
  assert.equal(await history.options("count-history"), 4);
  assert.deepEqual(history.data, {
    "w:A": { [id("A")]: "Newer" }, "w:B": { [id("B")]: "B" }, "w:C": { [id("C")]: "YouTube" }, "w:c": { constructor: "Id" },
  });
});

test("history keeps the old map when the move fails", async () => {
  const watched = { [id("A")]: { title: "A" } };
  const history = historyFixture({ watched });
  history.rejectWrite = true;
  assert.equal(await history.options("count-history"), 0);
  assert.deepEqual(history.data, { watched });
});

test("history export can be cleared and imported back, only from the options page", async () => {
  const history = historyFixture({ "w:A": { [id("A")]: "A" }, "w:B": { [id("B")]: "B" } });
  assert.equal(history.page("clear-history"), undefined);
  assert.equal(history.page("export-history"), undefined);
  const before = structuredClone(history.data);
  const copy = JSON.parse(JSON.stringify(await history.options("export-history")));
  assert.deepEqual(copy, { watched: { [id("A")]: { title: "A" }, [id("B")]: { title: "B" } } });
  await history.options("clear-history");
  assert.deepEqual(history.data, {});
  await history.options("import-history", copy);
  assert.deepEqual(history.data, before);
});

function pageFixture(url, title) {
  const location = new URL(url);
  const listeners = {};
  const messages = [];
  const timers = new Map();
  let next = 1;
  const document = { title, documentElement: { dataset: {}, toggleAttribute() {} }, querySelectorAll: () => [] };
  load("../content.js", {
    location, document, URLSearchParams,
    window: { addEventListener: (name, callback) => { (listeners[name] ??= []).push(callback); } },
    MutationObserver: class { observe() {} },
    browser: { runtime: { sendMessage: ({ id, title }) => { messages.push([id[0], title]); return Promise.resolve(); } } },
    setTimeout: callback => { timers.set(next, callback); return next++; },
    clearTimeout: timer => { timers.delete(timer); },
  });
  return {
    location, document, messages,
    fire: name => listeners[name].forEach(callback => callback()),
    tick: () => { const due = [...timers.values()]; timers.clear(); due.forEach(callback => callback()); },
  };
}

test("history waits for the new page's title and drops the notification count", () => {
  const page = pageFixture(`https://www.youtube.com/watch?v=${id("A")}`, "(3) Video A - YouTube");
  page.fire("DOMContentLoaded");
  page.fire("yt-navigate-start");
  page.location.search = `?v=${id("B")}`;
  page.document.title = "(4) Video A - YouTube";
  page.fire("yt-navigate-finish");
  page.tick();
  page.document.title = "(4) Video B - YouTube";
  page.tick();
  assert.deepEqual(page.messages, [["A", "Video A - YouTube"], ["B", "YouTube"], ["B", "Video B - YouTube"]]);
});

test("history never saves the previous video's title, even when the new one doesn't come", () => {
  const page = pageFixture(`https://www.youtube.com/watch?v=${id("A")}`, "Video A - YouTube");
  page.fire("yt-navigate-start");
  page.location.search = `?v=${id("B")}`;
  page.fire("yt-navigate-finish");
  for (let i = 0; i < 9; i++) page.tick();
  assert.deepEqual(page.messages, [["B", "YouTube"]]);
});

test("history saves a title that arrived just before leaving the video", () => {
  const page = pageFixture(`https://www.youtube.com/watch?v=${id("A")}`, "Video A - YouTube");
  page.fire("yt-navigate-start");
  page.location.search = `?v=${id("B")}`;
  page.fire("yt-navigate-finish");
  page.document.title = "Video B - YouTube";
  page.fire("yt-navigate-start");
  assert.deepEqual(page.messages, [["B", "YouTube"], ["B", "Video B - YouTube"]]);
});

test("history records a video even if YouTube doesn't announce the end of the navigation", () => {
  const page = pageFixture("https://www.youtube.com/@channel", "Channel - YouTube");
  page.fire("yt-navigate-start");
  page.location.href = `https://www.youtube.com/watch?v=${id("A")}`;
  page.document.title = "Video A - YouTube";
  page.tick();
  assert.deepEqual(page.messages, [["A", "Video A - YouTube"]]);
});

test("history records shared livestream links", () => {
  const page = pageFixture(`https://www.youtube.com/live/${id("A")}?si=x`, "Live A - YouTube");
  page.fire("DOMContentLoaded");
  assert.deepEqual(page.messages, [["A", "Live A - YouTube"]]);
});

test("history ignores malformed video URLs and drops stale title updates", () => {
  const page = pageFixture(`https://www.youtube.com/watch?v=${id("A")}x`, "YouTube");
  page.fire("DOMContentLoaded");
  page.location.href = "https://www.youtube.com/live/short";
  page.fire("yt-navigate-finish");
  assert.equal(page.messages.length, 0);
  page.location.href = `https://www.youtube.com/watch?v=${id("A")}`;
  page.fire("yt-navigate-finish");
  assert.deepEqual(page.messages, [["A", "YouTube"]]);
  page.location.pathname = `/shorts/${id("A")}`;
  page.document.title = "Another page";
  page.tick();
  assert.equal(page.messages.length, 1);
});

function guideFixture({ consent = true, blockedStatus, failId, slowId, clock, layout = "classic", lag = 0, failures = Infinity } = {}) {
  const newStyle = "GUIDE_ENTRY_PRESENTATION_STYLE_NEW_CONTENT";
  const entries = ["A", "B", "C"].map(letter => ({
    presentationStyle: newStyle,
    navigationEndpoint: {
      browseEndpoint: { browseId: "UC" + letter.repeat(22), params: letter },
      clickTrackingParams: letter,
    },
  }));
  const items = () => [
    { guideEntryRenderer: entries[0] },
    { guideCollapsibleEntryRenderer: { expandableItems: entries.slice(1).map(guideEntryRenderer => ({ guideEntryRenderer })) } },
  ];
  const header = { guideEntryRenderer: { navigationEndpoint: { browseEndpoint: { browseId: "FEsubscriptions" } } } };
  const other = { guideEntryRenderer: {
    presentationStyle: newStyle,
    navigationEndpoint: { browseEndpoint: { browseId: "UC" + "Z".repeat(22), params: "Z" } },
  } };
  const menus = {
    classic: () => [{ guideSubscriptionsSectionRenderer: { items: items() } }],
    // Everything in one section, subscriptions in a collapsible group.
    unified: () => [{ guideSectionRenderer: { items: [
      { guideEntryRenderer: { navigationEndpoint: { browseEndpoint: { browseId: "FEwhat_to_watch" } } } },
      { guideCollapsibleSectionEntryRenderer: { headerEntry: header, sectionItems: items() } },
      { guideCollapsibleSectionEntryRenderer: { headerEntry: { guideEntryRenderer: {} }, sectionItems: [other] } },
    ] } }],
    unknown: () => [{ guideSectionRenderer: { items: [other] } }],
  };
  const store = data => layout === "classic" ? { data } : { polymerController: { data } };
  const group = { wrappedJSObject: store(structuredClone(items()[1].guideCollapsibleEntryRenderer)) };
  // The newer menu draws the first channels from a list of its own.
  const list = { wrappedJSObject: store({ sectionItems: structuredClone(items()) }) };
  const row = { wrappedJSObject: store(structuredClone(entries[0])) };
  const dataOf = element => (element.wrappedJSObject.polymerController ?? element.wrappedJSObject).data;
  const calls = [];
  const timers = [];
  const seen = [];
  let guides = 0;
  const status = {};
  const button = { dataset: {} };
  const states = [];
  const actions = { toggleAttribute: (name, value) => { button.nothingNew = value; }, querySelector: selector => {
    if (selector.includes("status")) return status;
    return button;
  } };
  Object.defineProperty(button.dataset, "ytbCheck", { get: () => states.at(-1), set: state => states.push(state) });
  const config = {
    INNERTUBE_CONTEXT: { client: { clientVersion: "fixture" } }, LOGGED_IN: true,
  };
  const context = load("../guide.js", {
    window: { wrappedJSObject: { ytcfg: { get: key => config[key] } } },
    location: { origin: "https://www.youtube.com" },
    document: { documentElement: {}, cookie: "SAPISID=fixture", querySelector: () => null, querySelectorAll: selector =>
      selector.includes("guide-actions") ? [actions] :
      selector.includes("collapsible") ? [list, group] :
      selector.includes("guide-entry") ? [row] : [] },
    MutationObserver: class { observe() {} },
    browser: { runtime: { sendMessage: async () => consent } },
    TextEncoder, crypto: webcrypto, AbortSignal, cloneInto: structuredClone,
    console: { warn() {} },
    // Pauses end at once; the timer that brings the check back is kept.
    setTimeout: (callback, ms) => { if (ms === 2500) timers.push(callback); else queueMicrotask(callback); },
    Date: clock ? { now: clock } : Date,
    fetch: async (address, options) => {
      const url = address.split("?")[0];
      assert.match(address, /[?&]fields=./);
      const body = JSON.parse(options.body);
      calls.push([url, body]);
      if (url.endsWith("/guide")) {
        guides++;
        for (const visit of seen) if (guides > visit.guides + lag) visit.entry.presentationStyle = "GUIDE_ENTRY_PRESENTATION_STYLE_NONE";
        return { ok: true, json: async () => structuredClone({ items: menus[layout]() }) };
      }
      if (body.params === slowId && failures-- > 0) throw new DOMException("Timed out", "TimeoutError");
      if (body.params === failId && failures-- > 0) return { ok: false, status: blockedStatus };
      const matched = entries.find(entry => entry.navigationEndpoint.browseEndpoint.browseId === body.browseId);
      seen.push({ entry: matched, guides });
      return { ok: true, json: async () => ({}) };
    },
  });
  const requests = () => calls.map(([url, body]) => body.params ?? url.split("/").at(-1));
  return { calls, requests, timers, status, states, button, group, list, row, dataOf, run: () => context.markGuide(), repaint: () => context.paintGuideButton(actions) };
}

test("guide requires consent before making requests", async () => {
  const guide = guideFixture({ consent: false });
  await guide.run();
  assert.equal(guide.calls.length, 0);
  assert.match(guide.status.textContent, /Allow this/);
});

const NEW = "GUIDE_ENTRY_PRESENTATION_STYLE_NEW_CONTENT";
const SEEN = "GUIDE_ENTRY_PRESENTATION_STYLE_NONE";
const groupStyles = guide => guide.dataOf(guide.group).expandableItems.map(item => item.guideEntryRenderer.presentationStyle);

test("guide includes collapsed channels and refreshes only confirmed entries", async () => {
  const guide = guideFixture({ blockedStatus: 503, failId: "C" });
  const data = guide.dataOf(guide.group);
  await guide.run();
  assert.deepEqual(guide.requests(), ["guide", "A", "B", "C", "guide", "C", "C"]);
  assert.equal(guide.calls[2][1].context.clickTracking.clickTrackingParams, "B");
  assert.deepEqual(groupStyles(guide), [SEEN, NEW]);
  // Replacing the group's data would leave the menu half expanded.
  assert.equal(guide.dataOf(guide.group), data);
  assert.equal(guide.status.textContent, "1 channel is still marked as new. Click to try again.");
  assert.equal(guide.button.ariaDisabled, "false");
});

test("guide reads subscriptions from the unified menu and refreshes controller data", async () => {
  const guide = guideFixture({ layout: "unified" });
  await guide.run();
  assert.deepEqual(guide.requests(), ["guide", "A", "B", "C", "guide"]);
  assert.equal(guide.status.textContent, "All channels marked as seen.");
  assert.equal(guide.dataOf(guide.row).presentationStyle, SEEN);
  assert.deepEqual(groupStyles(guide), [SEEN, SEEN]);
  // The list behind the rows too, or the dots would come back.
  const [first, more] = guide.dataOf(guide.list).sectionItems;
  assert.equal(first.guideEntryRenderer.presentationStyle, SEEN);
  assert.equal(more.guideCollapsibleEntryRenderer.expandableItems[1].guideEntryRenderer.presentationStyle, SEEN);
});

test("guide shows its progress in the button and ignores clicks meanwhile", async () => {
  const guide = guideFixture();
  const first = guide.run();
  assert.equal(guide.button.dataset.ytbCheck, "busy");
  assert.equal(guide.button.ariaDisabled, "true");
  await Promise.all([first, guide.run()]);
  assert.deepEqual(guide.requests(), ["guide", "A", "B", "C", "guide"]);
  assert.deepEqual(guide.states, ["busy", "done"]);
  guide.timers.forEach(callback => callback());
  assert.equal(guide.button.dataset.ytbCheck, "");
  assert.equal(guide.button.title, "Mark all as seen");
});

test("guide offers the button only when there are new videos, even in closed lists", async () => {
  const guide = guideFixture({ failId: "C", blockedStatus: 503, failures: 1 });
  const running = guide.run();
  assert.equal(guide.button.nothingNew, false);
  await running;
  assert.equal(guide.button.nothingNew, true);
  guide.dataOf(guide.group).expandableItems[1].guideEntryRenderer.presentationStyle = NEW;
  guide.repaint();
  assert.equal(guide.button.nothingNew, false);
});

test("guide goes back to a channel whose visit failed", async () => {
  const guide = guideFixture({ slowId: "A", failures: 1 });
  await guide.run();
  assert.deepEqual(guide.requests(), ["guide", "A", "B", "C", "guide", "A", "guide"]);
  assert.equal(guide.status.textContent, "All channels marked as seen.");
});

test("guide waits for YouTube to register the visits", async () => {
  const guide = guideFixture({ lag: 1 });
  await guide.run();
  // It checks again instead of repeating the visits.
  assert.deepEqual(guide.requests(), ["guide", "A", "B", "C", "guide", "guide"]);
  assert.equal(guide.status.textContent, "All channels marked as seen.");
  assert.deepEqual(groupStyles(guide), [SEEN, SEEN]);
});

test("guide clears dots YouTube already considers seen", async () => {
  const guide = guideFixture();
  await guide.run();
  guide.dataOf(guide.row).presentationStyle = NEW;
  await guide.run();
  assert.equal(guide.dataOf(guide.row).presentationStyle, SEEN);
  assert.equal(guide.status.textContent, "All channels marked as seen.");
});

test("guide confirms the visited channels when time runs out", async () => {
  let now = 0;
  const guide = guideFixture({ clock: () => (now += 30000) });
  await guide.run();
  assert.equal(guide.requests().at(-1), "guide");
  assert.match(guide.status.textContent, /still marked as new/);
});

test("guide keeps problems on the button", async () => {
  const done = guideFixture();
  await done.run();
  done.timers.forEach(callback => callback());
  assert.equal(done.status.textContent, "");
  const failed = guideFixture({ slowId: "A" });
  await failed.run();
  assert.equal(failed.timers.length, 0);
  assert.equal(failed.button.dataset.ytbCheck, "problem");
});

test("guide says so when YouTube changes the menu again", async () => {
  const guide = guideFixture({ layout: "unknown" });
  await guide.run();
  assert.equal(guide.calls.length, 1);
  assert.match(guide.status.textContent, /changed its menu/);
  assert.equal(guide.button.ariaDisabled, "false");
});

test("guide stops on authorization errors and rate limits", async () => {
  for (const blockedStatus of [401, 403, 429]) {
    const guide = guideFixture({ blockedStatus, failId: "B" });
    await guide.run();
    assert.deepEqual(guide.requests(), ["guide", "A", "B", "C"]);
    assert.match(guide.status.textContent, blockedStatus === 429 ? /limiting requests/ : /Sign in/);
    assert.equal(guide.button.ariaDisabled, "false");
  }
});

test("options explain import problems, confirm before clearing and revoke consent", async () => {
  const fields = new Map();
  const document = { getElementById(id) {
    if (!fields.has(id)) {
      fields.set(id, { focus() {}, addEventListener(name, handler) { this[name] = handler; } });
    }
    return fields.get(id);
  } };
  const sent = [];
  let reply = async () => 0;
  load("../options.js", {
    document,
    browser: {
      storage: { onChanged: { addListener() {} } },
      runtime: { sendMessage: message => { sent.push(message.type); return reply(message); } },
      permissions: { contains: async () => true, remove: async () => true },
    },
  });
  const file = fields.get("file");
  const status = fields.get("status");
  const choose = async text => { file.files = [{ size: text.length, text: async () => text }]; await file.change(); };
  await choose("{");
  assert.match(status.textContent, /valid JSON/);
  assert.equal(sent.includes("import-history"), false);
  reply = async () => ({ added: 0, valid: 0, skipped: 0 });
  await choose('{"watched":[]}');
  assert.match(status.textContent, /no watched videos/);
  reply = async () => { throw new Error("Disk error"); };
  await choose('{"watched":{}}');
  assert.match(status.textContent, /save the imported/);
  assert.equal(fields.get("import").disabled, false);
  reply = async () => ({ added: 1, valid: 1, skipped: 1 });
  await choose('{"watched":{}}');
  assert.match(status.textContent, /Imported 1 new video\. Skipped 1 invalid item\./);

  sent.length = 0;
  fields.get("clear").click();
  assert.equal(fields.get("clear-confirm").hidden, false);
  assert.equal(sent.length, 0);
  await fields.get("clear-yes").click();
  assert.deepEqual(sent, ["clear-history"]);

  assert.equal(fields.get("guide-consent").hidden, true);
  await fields.get("guide-revoke").click();
  assert.equal(fields.get("guide-consent").hidden, false);
  assert.match(fields.get("guide-status").textContent, /No longer allowed/);
});

test("Shorts filter detects a chip inserted as the root of a mutation", () => {
  const observers = [];
  let hidden = false;
  load("../content.js", {
    location: new URL("https://www.youtube.com/"),
    document: { documentElement: { dataset: {}, toggleAttribute() {} } },
    window: { addEventListener() {} },
    MutationObserver: class {
      constructor(callback) { observers.push(callback); }
      observe() {}
    },
  });
  const chip = {
    nodeType: 1,
    textContent: "Shorts",
    matches: selector => selector.split(", ").includes("chip-view-model"),
    querySelectorAll: () => [],
    toggleAttribute: (name, value) => { hidden = name === "data-ytb-shorts" && value; },
  };
  observers[0]([{ target: { nodeType: 1, closest: () => null }, addedNodes: [chip] }]);
  assert.equal(hidden, true);
});

test("previews that start are muted and paused, unless a video is being opened", () => {
  const observers = [];
  const listeners = {};
  let timer;
  load("../content.js", {
    location: new URL("https://www.youtube.com/"),
    document: { documentElement: { dataset: {}, toggleAttribute() {} }, title: "", querySelectorAll: () => [] },
    window: { addEventListener: (name, callback) => { (listeners[name] ??= []).push(callback); } },
    URLSearchParams, setTimeout: callback => { timer = callback; }, clearTimeout() {},
    MutationObserver: class {
      constructor(callback) { observers.push(callback); }
      observe() {}
    },
  });
  const fire = (name, path = []) => listeners[name].forEach(callback => callback({ composedPath: () => path }));
  const handlers = {};
  let inPreview = true;
  const video = {
    nodeType: 1, nodeName: "VIDEO", muted: false, paused: true,
    closest: selector => inPreview && selector.includes("#video-preview") ? {} : null,
    addEventListener: (name, callback) => { handlers[name] = callback; },
    pause() { this.paused = true; },
    play() { this.paused = false; handlers.play(); },
  };
  observers.at(-1)([{ type: "childList", addedNodes: [video] }]);
  assert.equal(video.muted, true);
  video.play();
  assert.equal(video.paused, true);
  fire("pointerdown");
  video.play();
  assert.equal(video.paused, true);
  fire("pointerdown", [{ matches: selector => selector === "a[href]" }]);
  video.play();
  assert.equal(video.paused, false);
  timer();
  video.play();
  assert.equal(video.paused, true);
  inPreview = false;
  video.play();
  assert.equal(video.paused, false);
});

test("Shorts stay on channel pages and in the history", () => {
  let keep;
  const visit = path => load("../content.js", {
    location: new URL(path, "https://www.youtube.com"),
    document: { documentElement: { dataset: {}, toggleAttribute: (name, value) => { if (name === "data-ytb-keep-shorts") keep = value; } } },
    window: { addEventListener() {} },
    MutationObserver: class { observe() {} },
  }) && keep;
  for (const path of ["/@channel", "/@channel/shorts", "/channel/UCx/videos", "/c/name", "/user/name", "/feed/history"]) assert.equal(visit(path), true, path);
  for (const path of ["/", "/watch?v=a", "/results?search_query=a", "/feed/subscriptions", "/feed/trending", "/shorts/a"]) assert.equal(visit(path), false, path);
});
