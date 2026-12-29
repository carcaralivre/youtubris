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
  const document = { title, documentElement: { dataset: {} }, querySelectorAll: () => [] };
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

function guideFixture({ consent = true, blockedStatus, failId, slowId, clock, layout = "classic" } = {}) {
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
  const row = { wrappedJSObject: store(structuredClone(entries[0])) };
  const dataOf = element => (element.wrappedJSObject.polymerController ?? element.wrappedJSObject).data;
  const calls = [];
  const timers = [];
  const config = {
    INNERTUBE_CONTEXT: { client: { clientVersion: "fixture" } }, LOGGED_IN: true,
  };
  const context = load("../guide.js", {
    window: { wrappedJSObject: { ytcfg: { get: key => config[key] } } },
    location: { origin: "https://www.youtube.com" },
    document: { documentElement: {}, cookie: "SAPISID=fixture", querySelectorAll: () => [] },
    MutationObserver: class { observe() {} },
    browser: { runtime: { sendMessage: async () => consent } },
    TextEncoder, crypto: webcrypto, AbortSignal, cloneInto: structuredClone,
    console: { warn() {} },
    setTimeout: callback => { timers.push(callback); },
    Date: clock ? { now: clock } : Date,
    fetch: async (url, options) => {
      const body = JSON.parse(options.body);
      calls.push([url, body]);
      if (url.endsWith("/guide")) {
        return { ok: true, json: async () => structuredClone({ items: menus[layout]() }) };
      }
      if (body.params === slowId) throw new DOMException("Timed out", "TimeoutError");
      if (body.params === failId) return { ok: false, status: blockedStatus };
      const matched = entries.find(entry => entry.navigationEndpoint.browseEndpoint.browseId === body.browseId);
      matched.presentationStyle = "GUIDE_ENTRY_PRESENTATION_STYLE_NONE";
      return { ok: true, json: async () => ({}) };
    },
  });
  const status = {};
  const button = {};
  const section = { querySelectorAll: selector => selector.includes("collapsible") ? [group] : [row] };
  return { calls, timers, status, button, group, row, dataOf, run: () => context.markGuide(button, status, section) };
}

test("guide requires consent before making requests", async () => {
  const guide = guideFixture({ consent: false });
  await guide.run();
  assert.equal(guide.calls.length, 0);
  assert.match(guide.status.textContent, /Autorize/);
});

test("guide includes collapsed channels and refreshes only confirmed entries", async () => {
  const guide = guideFixture({ blockedStatus: 503, failId: "C" });
  await guide.run();
  assert.deepEqual(guide.calls.map(([url, body]) => body.params ?? url), ["/youtubei/v1/guide", "A", "B", "C", "/youtubei/v1/guide"]);
  assert.equal(guide.calls[2][1].context.clickTracking.clickTrackingParams, "B");
  const entries = guide.group.wrappedJSObject.data.expandableItems;
  assert.equal(entries[0].guideEntryRenderer.presentationStyle, "GUIDE_ENTRY_PRESENTATION_STYLE_NONE");
  assert.equal(entries[1].guideEntryRenderer.presentationStyle, "GUIDE_ENTRY_PRESENTATION_STYLE_NEW_CONTENT");
  assert.match(guide.status.textContent, /1 de 3/);
  assert.equal(guide.button.ariaDisabled, "false");
});

test("guide reads subscriptions from the unified menu and refreshes controller data", async () => {
  const guide = guideFixture({ layout: "unified" });
  await guide.run();
  assert.deepEqual(guide.calls.map(([url, body]) => body.params ?? url), ["/youtubei/v1/guide", "A", "B", "C", "/youtubei/v1/guide"]);
  assert.equal(guide.status.textContent, "Canais marcados como vistos.");
  const seen = "GUIDE_ENTRY_PRESENTATION_STYLE_NONE";
  assert.equal(guide.dataOf(guide.row).presentationStyle, seen);
  assert.deepEqual(guide.dataOf(guide.group).expandableItems.map(item => item.guideEntryRenderer.presentationStyle), [seen, seen]);
});

test("guide skips a channel that hangs and still confirms the others", async () => {
  const guide = guideFixture({ slowId: "A" });
  await guide.run();
  assert.deepEqual(guide.calls.map(([url, body]) => body.params ?? url), ["/youtubei/v1/guide", "A", "B", "C", "/youtubei/v1/guide"]);
  assert.match(guide.status.textContent, /1 de 3/);
});

test("guide confirms the visited channels when the batch runs out of time", async () => {
  let now = 0;
  const guide = guideFixture({ clock: () => (now += 50000) });
  await guide.run();
  assert.equal(guide.calls.at(-1)[0], "/youtubei/v1/guide");
  assert.ok(guide.calls.length < 5);
  assert.match(guide.status.textContent, /^Faltam \d de 3 canais\. Clique de novo/);
});

test("guide clears the success message but keeps problems on screen", async () => {
  const done = guideFixture();
  await done.run();
  done.timers.forEach(callback => callback());
  assert.equal(done.status.textContent, "");
  const failed = guideFixture({ slowId: "A" });
  await failed.run();
  assert.equal(failed.timers.length, 0);
});

test("guide says so when YouTube changes the menu again", async () => {
  const guide = guideFixture({ layout: "unknown" });
  await guide.run();
  assert.equal(guide.calls.length, 1);
  assert.match(guide.status.textContent, /mudou o menu lateral/);
  assert.equal(guide.button.ariaDisabled, "false");
});

test("guide stops on authorization errors and rate limits", async () => {
  for (const blockedStatus of [401, 403, 429]) {
    const guide = guideFixture({ blockedStatus, failId: "B" });
    await guide.run();
    assert.deepEqual(guide.calls.map(([url, body]) => body.params ?? url), ["/youtubei/v1/guide", "A", "B"]);
    assert.match(guide.status.textContent, /lote foi interrompido/);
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
  assert.match(status.textContent, /JSON válido/);
  assert.equal(sent.includes("import-history"), false);
  reply = async () => ({ added: 0, valid: 0, skipped: 0 });
  await choose('{"watched":[]}');
  assert.match(status.textContent, /histórico inválido/);
  reply = async () => { throw new Error("Disk error"); };
  await choose('{"watched":{}}');
  assert.match(status.textContent, /gravar o histórico/);
  assert.equal(fields.get("import").disabled, false);
  reply = async () => ({ added: 1, valid: 1, skipped: 1 });
  await choose('{"watched":{}}');
  assert.match(status.textContent, /1 vídeo importado.*ignoradas: 1/);

  sent.length = 0;
  fields.get("clear").click();
  assert.equal(fields.get("clear-confirm").hidden, false);
  assert.equal(sent.length, 0);
  await fields.get("clear-yes").click();
  assert.deepEqual(sent, ["clear-history"]);

  assert.equal(fields.get("guide-consent").hidden, true);
  await fields.get("guide-revoke").click();
  assert.equal(fields.get("guide-consent").hidden, false);
  assert.match(fields.get("guide-status").textContent, /revogada/);
});

test("Shorts filter detects a chip inserted as the root of a mutation", () => {
  const observers = [];
  let hidden = false;
  load("../content.js", {
    location: new URL("https://www.youtube.com/"),
    document: { documentElement: { dataset: {} } },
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
    document: { documentElement: { dataset: {} }, title: "", querySelectorAll: () => [] },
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
