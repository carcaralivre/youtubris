// YouTube dropped the miniplayer button from the player, but kept the miniplayer
// and its "i" shortcut. This puts the button back, next to theater mode.

const MINIPLAYER_ICON = "M21 3H3a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h18a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2Zm0 16H3V5h18v14Zm-2-8h-8v6h8v-6Z";

function miniplayerButton() {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "ytp-button ytb-miniplayer-button";
  button.title = "Miniplayer (i)";
  button.setAttribute("aria-label", "Miniplayer (i)");
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "24");
  svg.setAttribute("height", "24");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", MINIPLAYER_ICON);
  path.setAttribute("fill", "currentColor");
  svg.append(path);
  button.append(svg);
  button.addEventListener("click", event => {
    event.stopPropagation();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "i", code: "KeyI", keyCode: 73, which: 73, bubbles: true, cancelable: true }));
  });
  return button;
}

function addMiniplayerButton() {
  const theater = document.querySelector("#movie_player .ytp-right-controls .ytp-size-button");
  // Some accounts may still have YouTube's own button.
  if (!theater || theater.closest(".ytp-right-controls").querySelector(".ytb-miniplayer-button, .ytp-miniplayer-button")) return;
  theater.before(miniplayerButton());
}

// The player is built once and kept between pages, some time after the page loads.
window.addEventListener("yt-navigate-finish", addMiniplayerButton);
window.addEventListener("loadedmetadata", addMiniplayerButton, true);
addMiniplayerButton();
