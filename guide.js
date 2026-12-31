// Use the guide's channel browse commands without rendering channel pages.
const GUIDE_NEW = "GUIDE_ENTRY_PRESENTATION_STYLE_NEW_CONTENT";
const GUIDE_SECTION = "ytd-guide-section-renderer, ytd-guide-subscriptions-section-renderer";
const GUIDE_GROUP = "ytd-guide-collapsible-section-entry-renderer, ytd-guide-collapsible-entry-renderer";
const GUIDE_SEEN = "GUIDE_ENTRY_PRESENTATION_STYLE_NONE";
const GUIDE_LABEL = "Mark all as seen";
const GUIDE_BATCH_MS = 120000;
const GUIDE_PARALLEL = 4;
const GUIDE_ROUNDS = 3;
const GUIDE_CHECKS = 3;
const GUIDE_SETTLE_MS = 2000;
const GUIDE_DONE_MS = 2500;

// YouTube serves two menus: the classic one gives subscriptions their own
// section, the newer one nests them in a collapsible group of the only section.
function subscriptionItems(items) {
  for (const item of items ?? []) {
    if (item.guideSubscriptionsSectionRenderer) return item.guideSubscriptionsSectionRenderer.items;
    const group = item.guideCollapsibleSectionEntryRenderer;
    const header = group?.headerEntry?.guideEntryRenderer?.navigationEndpoint?.browseEndpoint?.browseId;
    if (header === "FEsubscriptions" && group.sectionItems) return group.sectionItems;
    const nested = subscriptionItems(item.guideSectionRenderer?.items);
    if (nested) return nested;
  }
}

function guideChannels(guide) {
  const subscriptions = subscriptionItems(guide.items);
  const channels = new Map();

  function collect(items) {
    for (const item of items ?? []) {
      const entry = item.guideEntryRenderer;
      const endpoint = entry?.navigationEndpoint;
      const id = endpoint?.browseEndpoint?.browseId;
      if (typeof id === "string" && /^UC[\w-]{22}$/.test(id)) {
        channels.set(id, entry);
      }
      collect(item.guideCollapsibleEntryRenderer?.expandableItems);
    }
  }

  if (!subscriptions) {
    const error = new Error("Missing subscriptions section");
    error.layout = true;
    throw error;
  }
  collect(subscriptions);
  return channels;
}

async function guideClient() {
  const config = window.wrappedJSObject?.ytcfg;
  const context = JSON.parse(JSON.stringify(config?.get("INNERTUBE_CONTEXT") ?? null));
  const sid = document.cookie.match(/(?:^|;\s*)SAPISID=([^;]+)/)?.[1]
    ?? document.cookie.match(/(?:^|;\s*)__Secure-3PAPISID=([^;]+)/)?.[1];
  if (!context || !sid || !config.get("LOGGED_IN")) {
    const error = new Error("Missing YouTube session");
    error.status = 401;
    throw error;
  }

  const timestamp = Math.floor(Date.now() / 1000);
  const input = new TextEncoder().encode(`${timestamp} ${sid} ${location.origin}`);
  const digest = await crypto.subtle.digest("SHA-1", input);
  const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  const headers = {
    "Authorization": `SAPISIDHASH ${timestamp}_${hash}`,
    "Content-Type": "application/json",
    "X-Goog-AuthUser": String(config.get("SESSION_INDEX") ?? 0),
    "X-Youtube-Client-Name": String(config.get("INNERTUBE_CONTEXT_CLIENT_NAME") ?? 1),
    "X-Youtube-Client-Version": context.client.clientVersion,
    "X-Origin": location.origin,
  };
  const visitorId = context.client.visitorData;
  if (visitorId) headers["X-Goog-Visitor-Id"] = visitorId;
  const pageId = config.get("DELEGATED_SESSION_ID");
  if (pageId) headers["X-Goog-PageId"] = pageId;

  // `fields` leaves the rest of the answer out: a visit takes a few bytes instead of
  // the 1.6 MB of a channel page, and YouTube counts it just the same.
  return async (path, fields, args = {}, tracking) => {
    const response = await fetch(`/youtubei/v1/${path}?prettyPrint=false&fields=${fields}`, {
      method: "POST",
      credentials: "same-origin",
      redirect: "error",
      cache: "no-store",
      headers,
      body: JSON.stringify({
        ...args,
        context: tracking ? { ...context, clickTracking: { clickTrackingParams: tracking } } : context,
      }),
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) {
      const error = new Error(`YouTube ${path}: ${response.status}`);
      error.status = response.status;
      throw error;
    }
    return response.json();
  };
}

// Newer YouTube elements keep their data in a separate controller.
function guideController(element) {
  return element.wrappedJSObject?.polymerController ?? element.wrappedJSObject;
}

const guideId = entry => entry?.navigationEndpoint?.browseEndpoint?.browseId;

// Show or clear the dots of the given channels: in the rows on screen and in the
// lists they are drawn from, or a dot would come back when YouTube redraws the
// menu. The lists are changed in place, since replacing one makes YouTube drop its
// rows and get stuck half expanded.
function paintGuide(channels) {
  function nextStyle(entry) {
    const wanted = channels.get(guideId(entry))?.presentationStyle;
    if (wanted && (entry.presentationStyle === GUIDE_NEW) !== (wanted === GUIDE_NEW)) return wanted;
  }

  function paintItems(items) {
    for (const item of items ?? []) {
      const entry = item.guideEntryRenderer;
      const style = nextStyle(entry);
      if (style) entry.presentationStyle = style;
      paintItems(item.guideCollapsibleEntryRenderer?.expandableItems);
    }
  }

  try {
    // Rows first: they share their data with the lists, and need a new object to
    // notice the change.
    for (const row of document.querySelectorAll("ytd-guide-renderer ytd-guide-entry-renderer")) {
      const controller = guideController(row);
      const style = nextStyle(controller?.data);
      if (!style) continue;
      const entry = JSON.parse(JSON.stringify(controller.data));
      controller.data = cloneInto({ ...entry, presentationStyle: style }, window);
    }
    for (const group of document.querySelectorAll(GUIDE_GROUP)) {
      const data = guideController(group)?.data;
      paintItems(data?.sectionItems);
      paintItems(data?.expandableItems);
    }
  } catch {
    // The visits count even if the menu can't be updated.
    console.warn("Youtubris: couldn’t update the menu.");
  }
}

// Whether the menu has no new-video dots, not even in the lists that are closed.
// The items belong to the page, which can't run our callbacks: hence the loops.
function nothingNew() {
  if (document.querySelector("ytd-guide-renderer ytd-guide-entry-renderer[line-end-style=dot]")) return false;
  function hasNew(items) {
    for (const item of items ?? []) {
      if (item.guideEntryRenderer?.presentationStyle === GUIDE_NEW) return true;
      if (hasNew(item.guideCollapsibleEntryRenderer?.expandableItems)) return true;
    }
    return false;
  }
  for (const group of document.querySelectorAll(GUIDE_GROUP)) {
    const data = guideController(group)?.data;
    if (hasNew(data?.sectionItems) || hasNew(data?.expandableItems)) return false;
  }
  return true;
}

const BLOCKED = [401, 403, 429];
const guidePause = ms => new Promise(done => setTimeout(done, ms));

function guideFailure(error) {
  if ([401, 403].includes(error.status)) return "Sign in to YouTube, then click to try again.";
  if (error.status === 429) return "YouTube is limiting requests. Try again later.";
  if (error.layout) return "YouTube changed its menu. Update Youtubris.";
  return "Couldn’t reach YouTube. Click to try again.";
}

// The list of channels, with a second chance when the first request fails.
async function readGuide(request) {
  try {
    return guideChannels(await request("guide", "items"));
  } catch (error) {
    if (error.layout || BLOCKED.includes(error.status)) throw error;
    await guidePause(GUIDE_SETTLE_MS);
    return guideChannels(await request("guide", "items"));
  }
}

const newChannels = channels => [...channels].filter(([, entry]) => entry.presentationStyle === GUIDE_NEW);

// Visit the channels, a few at a time. Returns the ones whose visit worked.
async function visitChannels(request, channels, late) {
  const queue = [...channels];
  const visited = new Set();
  let blocked;
  async function work() {
    while (queue.length && !late()) {
      const [id, entry] = queue.shift();
      const { browseEndpoint: { browseId, params }, clickTrackingParams } = entry.navigationEndpoint;
      try {
        await request("browse", "responseContext.visitorData", { browseId, params }, clickTrackingParams);
        visited.add(id);
        paintGuide(new Map([[id, { presentationStyle: GUIDE_SEEN }]]));
      } catch (error) {
        if (BLOCKED.includes(error.status)) {
          blocked = error;
          queue.length = 0;
        } else {
          console.warn("Youtubris: couldn’t visit a channel.");
        }
      }
    }
  }
  await Promise.all(Array.from({ length: GUIDE_PARALLEL }, work));
  if (blocked) throw blocked;
  return visited;
}

// The button shows how it is going: "" (two checks), "busy", "done" or "problem".
// The message is its tooltip, and what screen readers announce.
let guideState = { state: "", message: "" };

function paintGuideButton(actions) {
  const { state, message } = guideState;
  const button = actions.querySelector("[data-ytb-check]");
  button.dataset.ytbCheck = state;
  button.title = message || GUIDE_LABEL;
  button.ariaDisabled = String(state === "busy"); // Unlike disabled, keeps the keyboard focus.
  const status = actions.querySelector("[role=status]");
  if (status.textContent !== message) status.textContent = message;
  actions.toggleAttribute("data-ytb-nothing-new", nothingNew());
}

// YouTube may rebuild the menu meanwhile, so this goes to the buttons of the moment.
function showGuideState(state, message = "") {
  guideState = { state, message };
  document.querySelectorAll(".ytb-guide-actions").forEach(paintGuideButton);
}

async function markGuide() {
  if (guideState.state === "busy") return;
  showGuideState("busy", "Marking channels as seen…");
  const deadline = Date.now() + GUIDE_BATCH_MS;
  const late = () => Date.now() > deadline;

  try {
    if (!await browser.runtime.sendMessage({ type: "guide-consent" })) {
      showGuideState("", "Allow this in the settings page that just opened, then click again.");
      return;
    }

    const request = await guideClient();
    let channels = await readGuide(request);
    let pending = newChannels(channels);
    // The menu on screen can be older than what YouTube just answered.
    paintGuide(channels);

    for (let round = 0; round < GUIDE_ROUNDS && pending.length && !late(); round++) {
      const visited = await visitChannels(request, pending, late);
      // YouTube takes 2 to 3 seconds to register a visit. Check a few times before
      // visiting again, unless only failed visits are left.
      for (let check = 0; check < GUIDE_CHECKS && pending.some(([id]) => visited.has(id)); check++) {
        await guidePause(GUIDE_SETTLE_MS);
        channels = await readGuide(request);
        // Only the ones from this click: a channel may post in the meantime.
        const ids = new Set(pending.map(([id]) => id));
        pending = newChannels(channels).filter(([id]) => ids.has(id));
      }
      if (pending.length && !visited.size) await guidePause(GUIDE_SETTLE_MS);
    }

    // Give back the dots of the channels YouTube still has as new.
    paintGuide(channels);
    if (pending.length) {
      showGuideState("problem", `${pending.length === 1 ? "1 channel is" : `${pending.length} channels are`} still marked as new. Click to try again.`);
      return;
    }
    showGuideState("done", "All channels marked as seen.");
    const done = guideState;
    setTimeout(() => { if (guideState === done) showGuideState(""); }, GUIDE_DONE_MS);
  } catch (error) {
    showGuideState("problem", guideFailure(error));
  }
}

const GUIDE_LINK = 'a[href="/feed/subscriptions"]';

// Two checks, as in "mark all as read": a single one looks like the menu's arrows.
function guideIcon() {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "M1.5 12.5l5 5L17 7M12 17l.5.5L23 7");
  svg.append(path);
  return svg;
}

function addGuideButton(guide) {
  for (const link of guide.querySelectorAll(GUIDE_LINK)) {
    const section = link.closest(GUIDE_SECTION);
    const header = link.closest("ytd-guide-entry-renderer[is-header], h3, #header");
    if (!section || !header || !section.contains(header) || header.closest(".ytb-guide-heading")) continue;
    for (const actions of section.querySelectorAll(".ytb-guide-actions")) {
      if (actions.querySelector(GUIDE_LINK)) continue;
      // YouTube reused the header for another entry: hand it back, unless
      // YouTube already took it.
      const [reused] = actions.querySelector(".ytb-guide-heading").children;
      if (reused.dataset.ytbCheck === undefined) actions.replaceWith(reused);
      else actions.remove();
    }

    const actions = document.createElement("div");
    actions.className = "ytb-guide-actions";
    const heading = document.createElement("div");
    heading.className = "ytb-guide-heading";
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.ytbCheck = "";
    button.setAttribute("aria-label", GUIDE_LABEL);
    button.append(guideIcon());
    const status = document.createElement("div");
    status.setAttribute("role", "status");
    button.addEventListener("click", event => {
      if (event.isTrusted) markGuide();
    });
    // The lists that are closed can change without a sign in the page.
    actions.addEventListener("pointerenter", () => paintGuideButton(actions));
    header.before(actions);
    heading.append(header, button);
    actions.append(heading, status);
    paintGuideButton(actions);
    new ResizeObserver(() => alignGuideButton(heading)).observe(heading);
  }
}

// In the classic menu, center the button over the column of new-content dots.
function alignGuideButton(heading) {
  const section = heading.closest(GUIDE_SECTION);
  const dot = section?.querySelector("ytd-guide-entry-renderer[line-end-style=dot] #newness-dot");
  const dotBox = dot?.getBoundingClientRect();
  const box = heading.getBoundingClientRect();
  if (!dotBox?.width || !box.width) return;
  const end = Math.max(-8, Math.round(box.right - (dotBox.left + dotBox.width / 2) - 16));
  heading.style.setProperty("--ytb-guide-check-end", `${end}px`);
}

const GUIDE = "ytd-guide-renderer";
const observedGuides = new WeakSet();

function watchGuide(guide) {
  if (observedGuides.has(guide)) return;
  observedGuides.add(guide);
  let frame;
  new MutationObserver(() => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = null;
      addGuideButton(guide);
      guide.querySelectorAll(".ytb-guide-heading").forEach(alignGuideButton);
      guide.querySelectorAll(".ytb-guide-actions").forEach(paintGuideButton);
    });
  }).observe(guide, { childList: true, subtree: true, attributes: true, attributeFilter: ["href", "is-header", "line-end-style"] });
  addGuideButton(guide);
  guide.querySelectorAll(".ytb-guide-heading").forEach(alignGuideButton);
}

new MutationObserver(mutations => {
  for (const mutation of mutations) {
    for (const node of mutation.addedNodes) {
      if (node.nodeType !== 1) continue;
      if (node.matches(GUIDE)) watchGuide(node);
      node.querySelectorAll(GUIDE).forEach(watchGuide);
    }
  }
}).observe(document.documentElement, { childList: true, subtree: true });
document.querySelectorAll(GUIDE).forEach(watchGuide);
