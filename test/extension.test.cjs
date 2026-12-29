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

test("history serializes tabs and imports, preserves existing titles and recovers from write errors", async () => {
  let handle;
  let watched = { DDDDDDDDDDD: { title: "Existing" } };
  let rejectWrite = false;
  let writes = 0;
  const root = "moz-extension://test/";
  load("../history.js", {
    browser: {
      storage: { local: {
        get: async () => ({ watched: structuredClone(watched) }),
        set: async data => {
          if (rejectWrite) throw new Error("Disk error");
          watched = structuredClone(data.watched);
          writes++;
        },
      } },
      runtime: {
        id: "test",
        getURL: path => root + path,
        onMessage: { addListener: callback => { handle = callback; } },
      },
    },
  });
  let incognito = false;
  const record = (id, title = id) => handle({ type: "record-video", id, title }, {
    id: "test", tab: { incognito }, frameId: 0, url: "https://www.youtube.com/watch",
  });
  await Promise.all([
    record("AAAAAAAAAAA"),
    record("BBBBBBBBBBB"),
    handle({ type: "import-history", watched: {
      CCCCCCCCCCC: { title: "Imported" },
      DDDDDDDDDDD: { title: "Duplicate" },
    } }, { id: "test", url: root + "options.html" }),
  ]);
  assert.deepEqual(Object.keys(watched).sort(), ["AAAAAAAAAAA", "BBBBBBBBBBB", "CCCCCCCCCCC", "DDDDDDDDDDD"]);
  assert.equal(watched.DDDDDDDDDDD.title, "Existing");
  const before = writes;
  assert.equal(await record("DDDDDDDDDDD", "Existing"), 0);
  assert.equal(await record("DDDDDDDDDDD", "YouTube"), 0);
  assert.equal(writes, before);
  rejectWrite = true;
  await assert.rejects(record("EEEEEEEEEEE"), /Disk error/);
  rejectWrite = false;
  await record("FFFFFFFFFFF");
  assert.equal(watched.FFFFFFFFFFF.title, "FFFFFFFFFFF");
  incognito = true;
  await record("GGGGGGGGGGG");
  assert.equal(Object.hasOwn(watched, "GGGGGGGGGGG"), false);
});

test("history waits for the new page's title and drops the notification count", () => {
  const location = new URL("https://www.youtube.com/watch?v=AAAAAAAAAAA");
  const listeners = {};
  const messages = [];
  let timer;
  const document = { title: "(3) Video A - YouTube", documentElement: { dataset: {} }, querySelectorAll: () => [] };
  load("../content.js", {
    location, document, URLSearchParams,
    window: { addEventListener: (name, callback) => { (listeners[name] ??= []).push(callback); } },
    MutationObserver: class { observe() {} },
    browser: { runtime: { sendMessage: message => { messages.push(message); return Promise.resolve(); } } },
    setTimeout: callback => { timer = callback; },
    clearTimeout: () => { timer = null; },
  });
  listeners.DOMContentLoaded.forEach(callback => callback());
  listeners["yt-navigate-start"].forEach(callback => callback());
  location.search = "?v=BBBBBBBBBBB";
  document.title = "(4) Video A - YouTube";
  listeners["yt-navigate-finish"].forEach(callback => callback());
  timer();
  document.title = "(4) Video B - YouTube";
  timer();
  assert.deepEqual(messages.map(({ id, title }) => [id[0], title]), [
    ["A", "Video A - YouTube"], ["B", "YouTube"], ["B", "Video B - YouTube"],
  ]);
});

test("history ignores malformed video URLs and drops stale title updates", () => {
  const location = new URL("https://www.youtube.com/watch?v=AAAAAAAAAAAx");
  const listeners = {};
  const messages = [];
  let timer;
  const document = { title: "YouTube", documentElement: { dataset: {} }, querySelectorAll: () => [] };
  load("../content.js", {
    location, document, URLSearchParams,
    window: { addEventListener: (name, callback) => { (listeners[name] ??= []).push(callback); } },
    MutationObserver: class { observe() {} },
    browser: { runtime: { sendMessage: message => { messages.push(message); return Promise.resolve(); } } },
    setTimeout: callback => { timer = callback; },
    clearTimeout: () => { timer = null; },
  });

  listeners.DOMContentLoaded.forEach(callback => callback());
  assert.equal(messages.length, 0);
  location.search = "?v=AAAAAAAAAAA";
  listeners["yt-navigate-finish"].forEach(callback => callback());
  assert.equal(messages[0].id, "AAAAAAAAAAA");
  location.pathname = "/shorts/AAAAAAAAAAA";
  document.title = "Another page";
  timer();
  assert.equal(messages.length, 1);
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
  assert.equal(guide.button.disabled, false);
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
  assert.match(guide.status.textContent, /^Sem confirmação para/);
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
  assert.equal(guide.button.disabled, false);
});

test("guide stops on authorization errors and rate limits", async () => {
  for (const blockedStatus of [401, 403, 429]) {
    const guide = guideFixture({ blockedStatus, failId: "B" });
    await guide.run();
    assert.deepEqual(guide.calls.map(([url, body]) => body.params ?? url), ["/youtubei/v1/guide", "A", "B"]);
    assert.match(guide.status.textContent, /lote foi interrompido/);
    assert.equal(guide.button.disabled, false);
  }
});

test("options reject malformed imports and distinguish storage failure", async () => {
  const fields = new Map();
  const document = { getElementById(id) {
    if (!fields.has(id)) {
      fields.set(id, { addEventListener(name, handler) { this[name] = handler; } });
    }
    return fields.get(id);
  } };
  let writes = 0;
  let imported;
  let failing = true;
  load("../options.js", {
    document,
    browser: {
      storage: { local: { get: async () => ({ watched: {} }) }, onChanged: { addListener() {} } },
      runtime: { sendMessage: async message => {
        writes++;
        if (failing) throw new Error("Disk error");
        imported = Object.keys(message.watched);
        return imported.length;
      } },
      permissions: { contains: async () => true },
    },
  });
  const file = fields.get("file");
  file.files = [{ size: 12, text: async () => '{"watched":[]}' }];
  await file.change();
  assert.equal(writes, 0);
  assert.match(fields.get("status").textContent, /histórico inválido/);
  file.files = [{ size: 64, text: async () => '{"watched":{"AAAAAAAAAAA":{"title":"Video"}}}' }];
  await file.change();
  assert.equal(writes, 1);
  assert.match(fields.get("status").textContent, /gravar o histórico/);
  assert.equal(fields.get("import").disabled, false);
  failing = false;
  file.files = [{ size: 64, text: async () => '{"watched":{"AAAAAAAAAAA":{"title":"Video"},"undefined":{"title":"x"}}}' }];
  await file.change();
  assert.equal(imported.join(), "AAAAAAAAAAA");
  assert.match(fields.get("status").textContent, /1 vídeo importado.*ignoradas: 1/);
  assert.equal(fields.get("guide-consent").hidden, true);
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
