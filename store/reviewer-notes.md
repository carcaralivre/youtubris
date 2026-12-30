# Youtubris: notes for AMO

The name, summary, description and categories are in `amo.json`, and `publish.yml` sends them with each version. The rest is set by hand in the Developer Hub.

- Icon: `icons/youtubris.png`, sent by `store-icon.yml`
- Screenshots: 1) The home page with 3 thumbnails per row and no Shorts; 2) The settings page

## Notes to the reviewer

Content scripts and a stylesheet on www.youtube.com only. No remote code, no build step.

- `styles.css`: hides Shorts, sponsored and gaming shelves, hover previews and promos.
- `content.js`: tags the "Shorts" filter chip (it has only text, no attribute), blocks playback on hover, mutes and pauses previews, and sends the ID and title of each video opened to the background.
- `player.js`: adds a miniplayer button to the player. It triggers YouTube's own "i" shortcut.
- `guide.js`: the optional **Mark all as seen** button. It makes authenticated guide and browse requests to YouTube, only after consent and a click. It doesn't send the watched history.
- `history.js` (background): keeps the watched history in `storage.local`, split into up to 64 keys. `unlimitedStorage` only keeps Firefox from evicting it.
- `options.js`: imports ImprovedTube's export, and exports or clears the history.

The name is a play on words. The extension isn't affiliated with YouTube, and the listing says so.
