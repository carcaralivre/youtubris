// Use the guide's channel browse commands without rendering channel pages.
const GUIDE_NEW = "GUIDE_ENTRY_PRESENTATION_STYLE_NEW_CONTENT";
const GUIDE_SECTION = "ytd-guide-section-renderer, ytd-guide-subscriptions-section-renderer";
const GUIDE_LABEL = "Marcar todos como vistos";
const GUIDE_BATCH_MS = 120000;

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

// Refresh rendered rows and the data used when the list is expanded.
function refreshGuideRows(section, channels) {
  function confirmed(entry) {
    const id = entry?.navigationEndpoint?.browseEndpoint?.browseId;
    const fresh = channels.get(id);
    return fresh && fresh.presentationStyle !== GUIDE_NEW ? fresh : null;
  }

  for (const row of section.querySelectorAll("ytd-guide-entry-renderer[line-end-style=dot]")) {
    const controller = guideController(row);
    const entry = confirmed(controller?.data);
    if (entry) controller.data = cloneInto(entry, window);
  }

  for (const group of section.querySelectorAll("ytd-guide-collapsible-entry-renderer")) {
    const controller = guideController(group);
    const data = controller?.data;
    if (!data?.expandableItems) continue;
    const snapshot = JSON.parse(JSON.stringify(data));
    let updated = false;
    function refreshItems(items) {
      for (const item of items) {
        const entry = item.guideEntryRenderer;
        const fresh = entry?.presentationStyle === GUIDE_NEW ? confirmed(entry) : null;
        if (fresh) {
          item.guideEntryRenderer = fresh;
          updated = true;
        }
        const nested = item.guideCollapsibleEntryRenderer?.expandableItems;
        if (Array.isArray(nested)) refreshItems(nested);
      }
    }

    refreshItems(snapshot.expandableItems);
    if (updated) controller.data = cloneInto(snapshot, window);
  }
}

let markingGuide = false;

function guideFailure(error) {
  if ([401, 403].includes(error.status)) return "Sessão do YouTube indisponível.";
  if (error.status === 429) return "O YouTube limitou as requisições. Tente mais tarde.";
  if (error.layout) return "O YouTube mudou o menu lateral. Atualize o Youtubris.";
  return "Não foi possível confirmar o estado das inscrições.";
}

async function markGuide(button, status, section) {
  if (markingGuide) {
    status.textContent = "Já existe uma marcação em andamento nesta página.";
    return;
  }
  markingGuide = true;
  button.ariaDisabled = "true"; // Unlike disabled, keeps the keyboard focus.
  status.ariaBusy = "true"; // Screen readers get the result, not every channel.
  status.textContent = "Consultando inscrições…";
  let pending = [];
  let late = false;
  const deadline = Date.now() + GUIDE_BATCH_MS;

  try {
    if (!await browser.runtime.sendMessage({ type: "guide-consent" })) {
      status.textContent = "Autorize a marcação de canais na página de opções que se abriu e clique de novo.";
      return;
    }

    const request = await guideClient();
    const entries = guideChannels(await request("guide"));
    pending = [...entries].filter(([, entry]) => entry.presentationStyle === GUIDE_NEW);

    for (const [index, [, entry]] of pending.entries()) {
      late = Date.now() > deadline;
      if (late) break;
      status.textContent = `Abrindo canal ${index + 1} de ${pending.length}…`;
      const { browseEndpoint, clickTrackingParams } = entry.navigationEndpoint;
      const { browseId, params } = browseEndpoint;
      try {
        await request("browse", { browseId, params }, clickTrackingParams);
      } catch (error) {
        if ([401, 403, 429].includes(error.status)) throw error;
        console.warn("Youtubris: falha ao abrir um canal.");
      }
    }

    const fresh = pending.length ? guideChannels(await request("guide")) : entries;
    const remaining = pending.filter(([id]) => !fresh.has(id) || fresh.get(id).presentationStyle === GUIDE_NEW);
    try {
      refreshGuideRows(section, fresh);
    } catch {
      status.textContent = `${pending.length - remaining.length} canais confirmados. Recarregue para atualizar a barra lateral.`;
      return;
    }
    status.textContent = remaining.length && late
      ? `Faltam ${remaining.length} de ${pending.length} canais. Clique de novo para continuar.`
      : remaining.length
      ? `Sem confirmação para ${remaining.length} de ${pending.length} canais.`
      : pending.length ? "Canais marcados como vistos." : "Nenhum canal com novidades.";
    if (!remaining.length) {
      const done = status.textContent;
      setTimeout(() => { if (status.textContent === done) status.textContent = ""; }, 6000);
    }
  } catch (error) {
    status.textContent = pending.length
      ? `${guideFailure(error)} O lote foi interrompido sem confirmação final.`
      : guideFailure(error);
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
          status.textContent = "Já existe uma marcação em andamento.";
        });
      } catch {
        status.textContent = "Não foi possível iniciar a marcação.";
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
