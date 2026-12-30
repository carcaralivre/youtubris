// Page path on <html>, so styles.css can target home, subscriptions…
// Shorts stay where they were asked for: the watch history and channel pages, as
// some channels have nothing else. Everywhere else they are hidden.

const SHORTS_PAGES = /^\/(?:feed\/history|@[^/]+|(?:channel|c|user)\/[^/]+)(?:\/|$)/;

function setPath() {
  document.documentElement.dataset.ytbPath = location.pathname;
  document.documentElement.toggleAttribute("data-ytb-keep-shorts", SHORTS_PAGES.test(location.pathname));
}
setPath();
window.addEventListener("yt-navigate-start", setPath);
window.addEventListener("yt-navigate-finish", setPath);
window.addEventListener("popstate", setPath);

// Record visits to the watch page and refresh titles once YouTube updates it.
// Shared livestream links keep their /live/<id> address.
function currentVideoId() {
  const id = location.pathname === "/watch"
    ? new URLSearchParams(location.search).get("v")
    : location.pathname.match(/^\/live\/([^/]+)\/?$/)?.[1];
  return id && /^[\w-]{11}$/.test(id) ? id : null;
}

function recordVideo(id, title) {
  browser.runtime.sendMessage({ type: "record-video", id, title }).catch(() => {
    console.warn("Youtubris: couldn’t save the watched video.");
  });
}

// Without the "(3)" of unread notifications.
function pageTitle() {
  return document.title.replace(/^\(\d+\+?\) /, "");
}

// YouTube swaps the title some time after changing the page. Until then it is
// the previous page's, so the video is saved untitled ("YouTube") meanwhile.
let titleTimer;
let previousTitle;
let untitled; // The recorded video still waiting for its title.

function titleReady() {
  return pageTitle() !== previousTitle && pageTitle() !== "YouTube";
}

function track() {
  clearTimeout(titleTimer);
  untitled = null;
  const id = currentVideoId();
  if (!id) return;
  if (titleReady()) return recordVideo(id, pageTitle());
  recordVideo(id, "YouTube");
  untitled = id;
  let attempts = 5;
  const retry = () => {
    if (currentVideoId() !== id) return;
    if (titleReady()) {
      untitled = null;
      recordVideo(id, pageTitle());
    } else if (--attempts) titleTimer = setTimeout(retry, 3000);
  };
  titleTimer = setTimeout(retry, 3000);
}

window.addEventListener("yt-navigate-start", () => {
  if (untitled && titleReady()) recordVideo(untitled, pageTitle());
  untitled = null;
  previousTitle = pageTitle();
  // In case YouTube never announces the end of this navigation.
  clearTimeout(titleTimer);
  titleTimer = setTimeout(track, 3000);
});
window.addEventListener("yt-navigate-finish", track);
window.addEventListener("DOMContentLoaded", track, { once: true });

// The "Shorts" filter chip (search results, home) carries no attribute, only
// its text, so it is tagged here for styles.css to hide. YouTube fills the text
// after the chip is in the DOM and reuses chips between pages, so every change
// inside a chip re-evaluates it.

const CHIP = "yt-chip-cloud-chip-renderer, chip-view-model";

function tagShortsChip(chip) {
  chip.toggleAttribute("data-ytb-shorts", chip.textContent.trim() === "Shorts");
}

function tagShortsChips(root = document) {
  if (root.matches?.(CHIP)) tagShortsChip(root);
  root.querySelectorAll(CHIP).forEach(tagShortsChip);
}

new MutationObserver(mutations => {
  for (const m of mutations) {
    const target = m.target.nodeType === 1 ? m.target : m.target.parentElement;
    const chip = target?.closest(CHIP);
    if (chip) tagShortsChip(chip);
    else for (const node of m.addedNodes) if (node.nodeType === 1) tagShortsChips(node);
  }
}).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
window.addEventListener("yt-navigate-finish", () => tagShortsChips());

// No video playback when hovering thumbnails.

window.addEventListener("mouseenter", event => {
  const selector = "ytd-rich-item-renderer, yt-lockup-view-model, #contents.ytd-item-section-renderer, #dismissible.ytd-compact-video-renderer";
  const path = event.composedPath();
  if (path.some(el => el.matches?.(selector)) && !path.some(el => el.matches?.("ytd-comments"))) event.stopImmediatePropagation();
}, true);

// Previews that still start are kept muted and paused. Pressing a link suspends
// the pause for a moment, so the video being opened is left alone.

let opening = false;
let openingTimer;

function suspendPause() {
  opening = true;
  clearTimeout(openingTimer);
  openingTimer = setTimeout(() => { opening = false; }, 3000);
}

window.addEventListener("pointerdown", event => {
  if (event.composedPath().some(el => el.matches?.("a[href]"))) suspendPause();
}, true);
window.addEventListener("yt-navigate-start", suspendPause);

const PREVIEW = "#video-preview, #inline-preview-player, ytd-video-preview, .ytd-video-preview, .ytp-inline-preview";

function mute(video) {
  if (!video.closest(PREVIEW)) return;
  video.muted = true;
  if (video.ytbMuted) return;
  video.ytbMuted = true;
  const remute = () => { if (!video.muted && video.closest(PREVIEW)) video.muted = true; };
  video.addEventListener("volumechange", remute);
  const stop = () => {
    remute();
    if (!opening && video.closest(PREVIEW)) video.pause();
  };
  video.addEventListener("play", stop);
  video.addEventListener("playing", stop);
  if (!video.paused) stop();
}

new MutationObserver(mutations => {
  for (const mutation of mutations) {
    if (mutation.type === "attributes") {
      if (mutation.target.nodeName === "VIDEO") mute(mutation.target);
      continue;
    }
    for (const node of mutation.addedNodes) {
      if (node.nodeName === "VIDEO") mute(node);
      else if (node.querySelectorAll) node.querySelectorAll("video").forEach(mute);
    }
  }
}).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["src"] });
