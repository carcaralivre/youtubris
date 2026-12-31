# Youtubris

Clean up YouTube and keep track of the videos you’ve watched. An extension for Firefox.

A slimmed-down take on [ImprovedTube](https://github.com/code-charity/youtube), with only the features I use, always on.

## Features

- **Shorts** are hidden from the home page, subscriptions, trending, search, related videos and the menu. They stay in your history and on channel pages, since some channels have nothing else.
- **Home page**: no sponsored videos, Playables or gaming shelves.
- **Thumbnails**: no video previews, buttons or animations on hover. Three per row, except in narrow windows.
- **Miniplayer**: brings back the button YouTube removed from the player.
- **Mark all as seen**: when there are new videos, point at the **Subscriptions** icon and click it to clear the dots of all your channels, including the ones under **Show more**, without playing anything.
- **Watched videos**: keeps a list of the videos you open, except in private windows. It can continue the one from ImprovedTube.
- **Less clutter**: no scroll bar, menu footer or promotional banners.

## Usage

- Everything works by itself on youtube.com.
- To bring your watched videos from ImprovedTube, export its settings and import the `.json` file in `about:addons` → Youtubris → **Preferences**. You can also export or clear the history there. Removing the extension deletes the history, so export it first.
- **Mark all as seen** asks for your permission the first time.

## Privacy

The history of watched videos never leaves the browser. **Mark all as seen**, only after you allow it, sends YouTube itself the visits to your channels and the session data they need. Youtubris is independent and not affiliated with YouTube or ImprovedTube.

## Development

```sh
npm ci --ignore-scripts   # install web-ext, in its locked version
npm test                  # run the tests
npm run lint              # validate the extension
npm run build             # build the .zip in web-ext-artifacts/
```

The tests in `test/browser.test.cjs` use Firefox and `geckodriver`. Without it in the `PATH` they are skipped, except in CI.

## Publishing

Raise `version` in `manifest.json` in the pull request. When it reaches `main`, GitHub Actions runs the checks and publishes the new version, with the listing in `store/amo.json`, on addons.mozilla.org.

## License

[AGPL 3.0](LICENSE), the same as ImprovedTube, which parts of the code come from.
