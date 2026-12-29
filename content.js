// Page path on <html>, so styles.css can target home, subscriptions, history…

function setPath() {
  document.documentElement.dataset.ytbPath = location.pathname;
}
setPath();
window.addEventListener("yt-navigate-start", setPath);
window.addEventListener("yt-navigate-finish", setPath);
window.addEventListener("popstate", setPath);

// Record visits to /watch and refresh titles once YouTube updates the page.
function currentVideoId() {
  const id = new URLSearchParams(location.search).get("v");
  return location.pathname === "/watch" && id && /^[\w-]{11}$/.test(id) ? id : null;
}

function recordVideo(id, title) {
  browser.runtime.sendMessage({ type: "record-video", id, title }).catch(() => {
    console.warn("Youtubris: não foi possível gravar o vídeo visto.");
  });
}

let titleTimer;

function track() {
  clearTimeout(titleTimer);
  const id = currentVideoId();
  if (!id) return;
  const title = document.title;
  recordVideo(id, title);
  titleTimer = setTimeout(() => {
    if (currentVideoId() === id && document.title !== title) recordVideo(id, document.title);
  }, 3000);
}

window.addEventListener("yt-navigate-start", () => clearTimeout(titleTimer));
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
  if (event.composedPath().some(el => el.matches?.(selector))) event.stopImmediatePropagation();
}, true);

// Previews that still start are kept muted and paused. A press or a navigation
// suspends the pause, so the video being opened is left alone.

let opening = false;
window.addEventListener("pointerdown", () => { opening = true; }, true);
window.addEventListener("yt-navigate-start", () => { opening = true; });
window.addEventListener("yt-navigate-finish", () => { opening = false; });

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
