// Use the guide's channel browse commands without rendering channel pages.
const GUIDE_NEW = "GUIDE_ENTRY_PRESENTATION_STYLE_NEW_CONTENT";
const GUIDE_SECTION = "ytd-guide-section-renderer, ytd-guide-subscriptions-section-renderer";
const GUIDE_SEEN = "GUIDE_ENTRY_PRESENTATION_STYLE_NONE";
const GUIDE_LABEL = "Mark all as seen";
const GUIDE_BATCH_MS = 120000;
const GUIDE_ROUNDS = 3;
const GUIDE_SETTLE_MS = 1500;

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

  return async (path, args = {}, tracking) => {
    const response = await fetch(`/youtubei/v1/${path}`, {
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

// Clear the dots of the channels YouTube confirms as seen: in the rows on screen
// and in the data they are drawn from. A group's data is changed in place, since
// replacing it makes YouTube drop its rows and get stuck half expanded.
// Returns how many entries changed.
function refreshGuideRows(section, channels) {
  const stale = entry => entry?.presentationStyle === GUIDE_NEW &&
    channels.has(guideId(entry)) && channels.get(guideId(entry)).presentationStyle !== GUIDE_NEW;
  const cleared = new Set();

  function refreshItems(items) {
    for (const item of items ?? []) {
      const entry = item.guideEntryRenderer;
      if (stale(entry)) {
        cleared.add(guideId(entry));
        entry.presentationStyle = GUIDE_SEEN;
      }
      refreshItems(item.guideCollapsibleEntryRenderer?.expandableItems);
    }
  }

  for (const row of section.querySelectorAll("ytd-guide-entry-renderer[line-end-style=dot]")) {
    const controller = guideController(row);
    if (!stale(controller?.data)) continue;
    cleared.add(guideId(controller.data));
    // A new object, or the row wouldn't notice the change.
    const entry = JSON.parse(JSON.stringify(controller.data));
    controller.data = cloneInto({ ...entry, presentationStyle: GUIDE_SEEN }, window);
  }
  for (const group of section.querySelectorAll("ytd-guide-collapsible-entry-renderer")) {
    refreshItems(guideController(group)?.data?.expandableItems);
  }
  return cleared.size;
}

let markingGuide = false;

const BLOCKED = [401, 403, 429];
const guidePause = ms => new Promise(done => setTimeout(done, ms));
const guideCount = n => `${n} channel${n === 1 ? "" : "s"}`;

function guideFailure(error) {
  if ([401, 403].includes(error.status)) return "Sign in to YouTube and try again.";
  if (error.status === 429) return "YouTube is limiting requests. Try again later.";
  if (error.layout) return "YouTube changed its menu. Update Youtubris.";
  return "Couldn’t check your subscriptions. Try again.";
}

// The list of channels, with a second chance when the first request fails.
async function readGuide(request) {
  try {
    return guideChannels(await request("guide"));
  } catch (error) {
    if (error.layout || BLOCKED.includes(error.status)) throw error;
    await guidePause(GUIDE_SETTLE_MS);
    return guideChannels(await request("guide"));
  }
}

const newChannels = channels => [...channels].filter(([, entry]) => entry.presentationStyle === GUIDE_NEW);

async function markGuide(button, status, section) {
  if (markingGuide) {
    status.textContent = "Already marking channels.";
    return;
  }
  markingGuide = true;
  button.ariaDisabled = "true"; // Unlike disabled, keeps the keyboard focus.
  status.ariaBusy = "true"; // Screen readers get the result, not every channel.
  status.textContent = "Checking subscriptions…";
  const deadline = Date.now() + GUIDE_BATCH_MS;
  const late = () => Date.now() > deadline;

  try {
    if (!await browser.runtime.sendMessage({ type: "guide-consent" })) {
      status.textContent = "Allow this in the settings page that just opened, then click again.";
      return;
    }

    const request = await guideClient();
    let channels = await readGuide(request);
    let pending = newChannels(channels);
    const total = pending.length;
    // The menu on screen can be older than what YouTube just answered.
    let cleared = refreshGuideRows(section, channels);

    // YouTube takes a moment to register a visit, and some of them fail: check
    // again after each round and go back to the channels still marked as new.
    for (let round = 1; round <= GUIDE_ROUNDS && pending.length && !late(); round++) {
      for (const [index, [, entry]] of pending.entries()) {
        if (late()) break;
        status.textContent = `Marking channel ${index + 1} of ${pending.length}…`;
        const { browseEndpoint: { browseId, params }, clickTrackingParams } = entry.navigationEndpoint;
        try {
          await request("browse", { browseId, params }, clickTrackingParams);
        } catch (error) {
          if (BLOCKED.includes(error.status)) throw error;
          console.warn("Youtubris: couldn’t visit a channel.");
        }
      }
      status.textContent = "Confirming with YouTube…";
      await guidePause(round * GUIDE_SETTLE_MS);
      channels = await readGuide(request);
      cleared += refreshGuideRows(section, channels);
      // Only the ones from this click: a channel may post in the meantime.
      const visited = new Set(pending.map(([id]) => id));
      pending = newChannels(channels).filter(([id]) => visited.has(id));
    }

    if (pending.length) {
      status.textContent = `${pending.length} of ${guideCount(total)} still marked as new. Click again to continue.`;
      return;
    }
    const done = total || cleared ? "All channels marked as seen." : "No channels with new videos.";
    status.textContent = done;
    setTimeout(() => { if (status.textContent === done) status.textContent = ""; }, 6000);
  } catch (error) {
    status.textContent = guideFailure(error);
  } finally {
    markingGuide = false;
    button.ariaDisabled = "false";
    status.ariaBusy = "false";
  }
}

const GUIDE_LINK = 'a[href="/feed/subscriptions"]';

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
    button.title = GUIDE_LABEL;
    button.setAttribute("aria-label", GUIDE_LABEL);
    const status = document.createElement("div");
    status.setAttribute("role", "status");
    button.addEventListener("click", async event => {
      if (!event.isTrusted || button.ariaDisabled === "true") return;
      try {
        if (!navigator.locks) {
          await markGuide(button, status, section);
          return;
        }
        await navigator.locks.request("youtubris-guide", { ifAvailable: true }, lock => {
          if (lock) return markGuide(button, status, section);
          status.textContent = "Already marking channels in another tab.";
        });
      } catch {
        status.textContent = "Couldn’t mark the channels. Try again.";
      }
    });
    header.before(actions);
    heading.append(header, button);
    actions.append(heading, status);
    new ResizeObserver(() => alignGuideButton(heading)).observe(heading);
  }
}

// Center the check over the column of new-content dots.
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
    });
  }).observe(guide, { childList: true, subtree: true, attributes: true, attributeFilter: ["href", "is-header"] });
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
