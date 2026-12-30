# Youtubris 2.1 audit

This report describes an earlier version; file names and texts may have changed since.

Base: `main` at `b056d7a` (2.1, sent to AMO on December 29, 2026). No code was changed.

## Status in 2.2

The sections below describe 2.1 and the line numbers are from it. In 2.2:

| Finding | Status |
|---|---|
| 1, 2, 3, 4, 7, 9 to 15, 17 | Fixed |
| 5 | Partial: the workflows only publish from `main`. **Still missing on GitHub:** require a PR and the `check` check on `main`, and move the AMO keys to the `amo` *environment*, restricted to `main` |
| 6 | Fixed in another way. One key per video would take 13.5 s to convert 50 thousand videos; in 64 slices it is 73 ms, and each video costs 6 ms |
| 8 | Texts fixed. Creating a new rule requires seeing the home page while signed in |
| 16 | No fix available in `web-ext`; Dependabot was configured to notify |
| N1 | Worked around: without YouTube's event, the video is saved 3 s after the click |
| N6 | Resolved: the button no longer loses focus |
| N2 to N5 | Still depend on testing while signed in |

## What the app is

An extension for Firefox (Manifest V3, desktop only, minimum 142), in pure JavaScript and CSS, with no dependencies in the package and no server.

| Part | File | Function |
|---|---|---|
| Frontend on YouTube | `styles.css` | Hides Shorts, ads, previews and banners; forces 3 thumbnails per row |
| | `content.js` | Records opened videos, marks the "Shorts" chip, pauses previews |
| | `guide.js` | Check button next to **Subscriptions**; visits channels through YouTube's internal API |
| "Backend" | `history.js` | Background script; the only one that writes data, and it checks the authorization |
| "Database" | `storage.local` | One key, `watched`: `{ videoId: { title } }` |
| Options | `options.html`, `options.js` | Count, import and authorization |
| Publishing | `.github/workflows/` | Tests; upload to AMO when `manifest.json` changes on `main` |

## How it was verified

- Full reading of the code, tests, workflows and store texts.
- Firefox 162 with the 2.1 package and Chromium with the same scripts, on public YouTube pages, **without signing in**. No channel marking was sent: the menu with subscriptions is simulated. Nothing was sent to AMO.
- Screens at 390×844 (phone), 820×1180 (tablet) and 1440×900 (desktop).
- Images and some Google domains are blocked in this environment, so thumbnails appear empty.

**Confirmed** means reproduced in a browser or in a test, or directly visible in the cited file or configuration. The rest is under "Not confirmed".

## Summary

| Severity | Count |
|---|---|
| High | 1 |
| Medium | 7 |
| Low | 9 |
| Not confirmed | 6 |

Secrets or keys: **none found** in the files or in the Git history, searching for the common key formats. The workflows use `secrets.*` correctly.

---

## High

### 1. The video history has no backup and can be erased
- **Where:** `options.html:14-19` (there is only import), `manifest.json:21-23` (only the `storage` permission), `history.js:16`
- **Impact:** keeping the history is one of the app's two core functions, and there is no way to export it. Uninstalling the extension or losing the profile erases everything that came from ImprovedTube and what was recorded afterwards. Without the `unlimitedStorage` permission, Firefox also treats this data as disposable when disk space runs short. There is also no way to clear the history or remove a video.
- **Confirmation:** the page has no export. The Firefox 162 code (`ExtensionStorageIDB.sys.mjs:601-604`) only makes storage persistent with `unlimitedStorage`. [MDN](https://developer.mozilla.org/en-US/Add-ons/WebExtensions/API/storage/local) documents removal on uninstall. Eviction due to lack of disk space was not reproduced.
- **Fix:** an "Export watched videos…" button that generates `{ "watched": … }`, the same format the import accepts; a "Clear history…" button with confirmation; and `unlimitedStorage` in the manifest. Before publishing, check whether this permission triggers a warning to the user.

## Medium

### 2. Videos opened through a `/live/…` link do not enter the history
- **Where:** `content.js:12-15`
- **Impact:** shared livestream links use `/live/ID`. YouTube shows the watch page without changing the address, and the code only accepts `/watch`. The README promises to record "every video opened on a watch page".
- **Confirmation:** `/live/jfKfPfyJRdk` opened with the player in Firefox and Chromium; the address stayed `/live/…` and nothing was saved.
- **Fix:** also accept `/live/<11 characters>` in `currentVideoId()`, with a test.

### 3. In a narrow window, thumbnails are 57 px
- **Where:** `styles.css:73-78`
- **Impact:** the 3 columns apply at any width. With the browser split on screen or at high zoom, titles become "Stea lth…" and the list is unreadable.
- **Confirmation**, on a channel's Videos tab:

  | Width | Without the extension | With the extension |
  |---|---|---|
  | 390 px | 1 column of 202 px | 3 columns of **57 px** |
  | 820 px | 2 columns of 311 px | 3 columns of 202 px |
  | 1440 px | 3 columns of 347 px | 3 columns of 347 px |

- **Fix:** apply the rule only inside `@media (min-width: 800px)`. Below that, YouTube chooses. The exact cutoff value is your decision.

### 4. Opening a channel whose address starts with "tv" turns off the extension in the tab
- **Where:** `manifest.json:34`, exclusion `https://www.youtube.com/tv*`
- **Impact:** the exclusion targets YouTube for TV (`/tv`), but also catches `/tvglobo`, `/tvbrasil` and others. Since YouTube does not reload between pages, the extension stays off afterwards, until a reload: Shorts come back, previews play and nothing is saved.
- **Confirmation:** in Firefox, `/tvglobo` opened without the extension, and it remained inactive after clicking through to the home page.
- **Fix:** replace with `https://www.youtube.com/tv`, `https://www.youtube.com/tv?*` and `https://www.youtube.com/tv/*`, and verify all three forms in Firefox.

### 5. Code outside `main` can be published to the store
- **Where:** `.github/workflows/amo.yml:6-10` and `:30-33`
- **Impact:** `workflow_dispatch` can be triggered from any branch, with the AMO keys, without a PR. `main` also has no protection: a direct push that changes the manifest publishes. Only someone with write access to the repository can do it, but one mistake or a compromised account is enough to reach all users.
- **Confirmation:** there is no branch filter in the workflow; the GitHub API reports `main` as unprotected with no active rules. The trigger was not tested, because it would publish.
- **Fix:** `if: github.ref == 'refs/heads/main'` on the job, require a PR and the `check` check on `main`, and keep the keys in a GitHub *environment* restricted to `main`. The filter in the file alone is not enough, because another branch can remove it. Apply the same to `amo-icone.yml:5-9`.

### 6. Each new video rewrites the entire history
- **Where:** `history.js:8` and `:16`; `options.js:7-19` rereads everything on every change
- **Impact:** the cost grows with the history and repeats when the title arrives later. With a few thousand videos it is not noticeable; with a large history it uses CPU and disk on every video.
- **Confirmation:** Firefox 162 with 50 thousand videos: median of **397 ms** per write, against **1 ms** writing one key per video.
- **Fix:** one key per video (`v:<id>`) and a one-time migration of the old map, which only removes `watched` after checking the count. Do this **after** the export from finding 1.

### 7. Videos can end up without a title or with the previous video's title
- **Where:** `content.js:38-45`, `history.js:12`
- **Impact:** three related failures:
  1. leaving in under 3 s, while the title has not yet changed, leaves the record as "YouTube";
  2. after 5 attempts (15 s), it saves the current title even if it is still the previous video's;
  3. importing a file with the right title does not correct a "YouTube" record.
- **Confirmation:** reproduced by running the scripts with a simulated browser. The frequency in real use was not measured.
- **Fix:** on the last attempt, save only if `ready()`; when leaving the video (`yt-navigate-start`), save the title if it has already changed; on import, allow replacement when the saved title is "YouTube".

### 8. 2.1 promises to hide "live games", but the rule is gone
- **Where:** `README.md:8`, `loja/ficha.md:21`, `loja/amo.json:10`; rules in `styles.css:38-43`
- **Impact:** the rule based on the text "live game" was removed in the previous audit because it hid sections with ordinary videos that had those words in the title. The texts did not follow. A live games shelf that is not also a gaming one would appear again.
- **Confirmation:** texts and rules checked. It is not possible to say whether the shelf appears today: the signed-out home page comes up empty.
- **Fix:** with a signed-in account, identify the shelf and create a rule based on structure, not title. If it no longer exists, remove "live games" from the texts.

## Low

### 9. A Short link in a post hides the entire posts shelf
- **Where:** `styles.css:11-12`; `:21` hides the individual post
- **Impact:** the exception for posts exists on line 17, but not on these. A post with a Short link hides the others on the shelf.
- **Confirmation:** reproduced with HTML equivalent to the home page's; not seen on a real page.
- **Fix:** add `ytd-post-renderer` and `ytd-backstage-post-thread-renderer` to the exceptions of all three rules.

### 10. On long lists, marking stops and does not say what to do
- **Where:** `guide.js:5`, `:169-170`, `:190-191`
- **Impact:** channels are visited one by one and the batch stops at 2 minutes. "No confirmation for X of Y channels" appears, which looks like an error; clicking again would continue from where it stopped.
- **Confirmation:** covered by the timeout test. The time per channel with a real account was not measured.
- **Fix:** if time ran out, show "X channels left. Click again to continue.". Only consider parallel visits if the real time is a problem, because of YouTube's request limit.

### 11. The check button can end up loose in the menu
- **Where:** `guide.js:215-219`
- **Impact:** if YouTube removes the header from inside our container, the first remaining child is the button itself, which is returned to the menu unstyled, next to a second check.
- **Confirmation:** only with forced removal of the header (1 loose button). In 5 real swaps of the menu data, including reordering and going back to the signed-out menu, it did not happen.
- **Fix:** return the first child only if it is not the button; otherwise, remove the container.

### 12. Authorization cannot be revoked on the options page
- **Where:** `options.js:72-75`
- **Impact:** after authorizing, the button disappears. The page offers no way to undo and does not explain where to do it.
- **Confirmation:** in Firefox, after authorizing only "Import watched videos…" remains.
- **Fix:** replace it with "Revoke authorization", using `browser.permissions.remove(GUIDE_DATA)`.

### 13. Any new file at the root goes into the store package
- **Where:** `web-ext-config.mjs:2`
- **Impact:** the list only excludes known names. **This `AUDITORIA.md` would be published in the next version** if it goes into `main`.
- **Confirmation:** a build on a copy included the file.
- **Fix:** add `*.md` to the list (the README is not used by the extension either) and check in CI the exact list of files in the package.

### 14. The parts that break the most have no tests
- **Where:** `test/extension.test.cjs` (does not load `styles.css` or cover `addGuideButton`, `guide.js:210-251`)
- **Impact:** the 14 tests pass even with broken CSS. The check that was invisible in the dark theme and the shelf that hid 9 videos on NASA were CSS defects and passed the tests.
- **Fix:** a browser test with small HTML pages stored in the repository: mixed shelf, post with a Short link, menu with subscriptions, light and dark themes, and widths of 390 and 1440 px.

### 15. CI runs twice on each PR
- **Where:** `.github/workflows/check.yml:3-5`
- **Impact:** push and PR run the same job on the same commit, doubling the wait and the usage.
- **Confirmation:** 5 recent commits have both runs.
- **Fix:** limit `push` to `branches: [main]`.

### 16. Security alerts in the development tools
- **Where:** `package.json:10`, `package-lock.json`; installed at `amo.yml:26`
- **Impact:** 13 alerts (10 high, 3 moderate), all in the `web-ext` chain. **None goes into the package**; `npm audit --omit=dev` returns zero. The risk is limited to CI, where the tool also uses the AMO keys.
- **Confirmation:** the newest version, 10.10.0, has the same 13.
- **Fix:** turn on Dependabot, currently off, and update when there is a fix. Do not use `npm audit fix --force`.

### 17. Repeated content and stale texts
- **Where and fix:**
  - `loja/amo.json:26-27`: the entire AGPL license twice, in addition to `LICENSE`. They make up almost all of the file's 72 KB. Generate from `LICENSE`, or use the license identifier if AMO offers one (not verified).
  - `options.js:51` repeats the validation that `history.js:35-37` already does. Leave it in `history.js`, which would also return the number of ignored entries. This keeps the two rules from diverging.
  - `loja/ficha.md:10`: still has "(repository, if you create one)" and "(your email)".
  - `loja/ficha.md:34`: tells the reviewer that previews are muted; today they are also paused.
- **Impact:** maintenance, and outdated information for the Mozilla reviewer.

---

## Not confirmed

| # | Suspicion | Where | What is missing |
|---|---|---|---|
| N1 | **Videos opened by clicking inside YouTube may not be saved.** Saving depends only on the `yt-navigate-finish` event, which did not arrive in the tests, with or without the extension. YouTube was waiting for a script from `www.google.com`, blocked here, so the likely cause is the environment. If it happens in real use, it becomes **High** | `content.js:54` | Open a never-watched video by clicking and see whether the count in the options goes up |
| N2 | The dots may come back after reloading, if YouTube does not count the visit made through the API | `guide.js:169-183` | Mark with a real account and reload |
| N3 | Possibly dead selectors: `.mouseover-play`, `.mouseover-img`, `#preview > ytd-video-preview`, `#player-controls.ytd-video-preview`, `ytd-compact-video-renderer`, `ytd-grid-video-renderer`, `yt-mealbar-promo-renderer`. They did not appear on 12 public pages | `styles.css:23-24`, `:50-56`, `:60` | Check the home and subscriptions pages while signed in before removing |
| N4 | Blocking `mouseenter` may prevent text tooltips in search and in lists. The test showed no tooltip even without the extension | `content.js:85-89` | Compare in Firefox with and without the extension |
| N5 | Muting the preview may change the player's saved volume | `content.js:110-124` | Previews do not play without signing in here |
| N6 | Disabling the button during marking may take focus away from keyboard users | `guide.js:153` | Test with a keyboard and a screen reader |

## Checked and no problem

- **Security:** minimal permissions; no remote code, `innerHTML` or `eval`. Messages check sender, page and format. Marking requires a real click and authorization, and sends the session only to YouTube itself, without following redirects.
- **Privacy:** private windows are not recorded; the history never leaves the browser.
- **Data:** writes are queued, with no loss between tabs; the import ignores invalid entries.
- **Page performance:** the observers added up to 24 to 84 ms when loading and scrolling pages of 8 to 24 thousand elements; worst call, 11 ms.
- **Interface:** check and messages readable in light and dark themes. The menu works at all three sizes, with the 32 px button aligned with the dots.
- **Options page:** no clipping or horizontal scrolling at all three sizes, in both themes.

## Phone and tablet

The extension **does not work on phones or tablets**: the manifest does not declare Android support, and YouTube redirects these devices to `m.youtube.com`, which it does not cover (redirect confirmed). It is not a defect, because the project only promises desktop. The 390 and 820 px screens represent narrow windows on a computer. Offering mobile support would be another project, with different CSS.

## Fix plan

Each batch fits in a small PR. To publish, bump the version only in the last PR going into the store, because changing `manifest.json` on `main` publishes.

| Batch | Content | Findings | How to validate |
|---|---|---|---|
| 0 | 5-minute test with your account, no code | N1, N2, 8 | Count goes up when clicking a video; dots do not come back; see whether there are live games |
| 1 | Export, clear and protect the history | 1 | Export, clear, import: same count |
| 2 | Save every video with the right title | 2, 4, 7 (and N1, if confirmed) | `/live/`, `/tvglobo` and fast navigation in Firefox |
| 3 | Narrow window and posts | 3, 8, 9 | Screens at 390, 820 and 1440 px |
| 4 | Safe publishing and clean package | 5, 13, 15 | List of files in the package; rules active on `main` |
| 5 | Mark channels button | 10, 11, 12 | Tests and Firefox |
| 6 | One key per video | 6 | Migrate a copy with 50 thousand videos and compare. **Requires batch 1** |
| 7 | CSS tests and cleanup | 14, 16, 17, N3 | CI |

Batch 4 changes `web-ext-config.mjs` and should go in before or together with this file on `main`.

## What was not analyzed

- Everything that requires signing in: real home and subscriptions pages, real marking, YouTube history, previews playing, multiple accounts.
- Click navigation to a video, blocked here (N1).
- Appearance with images loaded.
- The extension's page on AMO and the result of Mozilla's review: the site is blocked here.
- Default Actions permissions, *environments* and the list of collaborators: the API did not allow querying them.
- Screen readers, Firefox 142 (the declared minimum; I tested on 162), macOS and Windows.
- YouTube in other languages: the chip and the tab are found by the word "Shorts" (`content.js:65`, `styles.css:31-33`).
