// Checks styles.css and the check button in a real Firefox, through geckodriver.
// Skipped where geckodriver isn't installed, except in CI.
const assert = require("node:assert/strict");
const { spawn, spawnSync } = require("node:child_process");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const test = require("node:test");

const read = file => readFileSync(join(__dirname, "..", file), "utf8");
const driver = process.env.GECKOWEBDRIVER ? join(process.env.GECKOWEBDRIVER, "geckodriver") : "geckodriver";
const missing = Boolean(spawnSync(driver, ["--version"]).error);
const PORT = 4517;

async function call(method, path, body) {
  const response = await fetch(`http://127.0.0.1:${PORT}${path}`, {
    method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body),
  });
  const { value } = await response.json();
  if (value?.error) throw new Error(`${value.error}: ${value.message}`);
  return value;
}

test("in Firefox", { skip: missing && !process.env.CI && "geckodriver not found", timeout: 120000 }, async t => {
  const child = spawn(driver, ["--port", PORT], { stdio: "ignore" });
  let session;
  t.after(async () => {
    if (session) await call("DELETE", session).catch(() => {});
    child.kill();
  });
  for (let i = 0; i < 50 && !await call("GET", "/status").catch(() => null); i++) await new Promise(done => setTimeout(done, 100));
  const options = { args: ["-headless"], ...(process.env.FIREFOX_BINARY && { binary: process.env.FIREFOX_BINARY }) };
  session = "/session/" + (await call("POST", "/session", { capabilities: { alwaysMatch: { "moz:firefoxOptions": options } } })).sessionId;

  const run = (script, ...args) => call("POST", session + "/execute/sync", { script, args });
  const resize = width => call("POST", session + "/window/rect", { width, height: 900 });
  async function show(body, path = "/", keepShorts = false) {
    await call("POST", session + "/url", { url: "about:blank" });
    await run(`document.head.innerHTML = "<style></style>"; document.head.firstChild.textContent = arguments[0];
      document.documentElement.dataset.ytbPath = arguments[1]; document.documentElement.toggleAttribute("data-ytb-keep-shorts", arguments[3]); document.body.innerHTML = arguments[2];`, read("styles.css"), path, body, keepShorts);
  }
  const visible = () => run("return [...document.querySelectorAll('[id]')].filter(el => el.checkVisibility()).map(el => el.id)");

  await t.test("Shorts disappear without taking regular videos, posts or comments along", async () => {
    const page = `
      <ytd-shelf-renderer id="shorts-shelf"><a href="/shorts/a">s</a></ytd-shelf-renderer>
      <ytd-shelf-renderer id="mixed-shelf"><a id="video" href="/watch?v=a">v</a>
        <ytm-shorts-lockup-view-model-v2 id="short"><a href="/shorts/a">s</a></ytm-shorts-lockup-view-model-v2></ytd-shelf-renderer>
      <ytd-rich-section-renderer id="posts"><ytd-rich-shelf-renderer>
        <ytd-rich-item-renderer id="post"><ytd-post-renderer><a href="/post/1">p</a><a href="/shorts/a">s</a></ytd-post-renderer></ytd-rich-item-renderer>
      </ytd-rich-shelf-renderer></ytd-rich-section-renderer>
      <ytd-item-section-renderer id="comments"><div id="contents"><ytd-comment-thread-renderer><a href="/shorts/a">s</a></ytd-comment-thread-renderer></div></ytd-item-section-renderer>
      <ytd-rich-item-renderer id="short-item"><a href="/shorts/a">s</a></ytd-rich-item-renderer>`;
    await show(page);
    assert.deepEqual(await visible(), ["mixed-shelf", "video", "posts", "post", "comments", "contents"]);
    await show(page, "/@channel/shorts", true);
    assert.ok((await visible()).includes("shorts-shelf"));
  });

  await t.test("three thumbnails per row, except in narrow windows", async () => {
    await show("<ytd-rich-grid-renderer></ytd-rich-grid-renderer>");
    const perRow = () => run("return getComputedStyle(document.querySelector('ytd-rich-grid-renderer')).getPropertyValue('--ytd-rich-grid-items-per-row').trim()");
    await resize(1440);
    assert.equal(await perRow(), "3");
    await resize(600);
    assert.equal(await perRow(), "");
    await resize(1440);
  });

  await t.test("the check follows the theme, lines up with the dots and keeps the focus", async () => {
    await show(`<style>
        html { --yt-sys-color-baseline--text-secondary: rgb(15, 15, 15); font-size: 10px; }
        html[dark] { --yt-sys-color-baseline--text-secondary: rgb(241, 241, 241); }
        ytd-guide-section-renderer { display: block; width: 220px; }
        ytd-guide-entry-renderer { display: flex; justify-content: space-between; }
        #newness-dot { width: 4px; height: 4px; margin-right: 20px; }
      </style>
      <ytd-guide-renderer><ytd-guide-section-renderer>
        <ytd-guide-entry-renderer is-header><a href="/feed/subscriptions">Subscriptions</a></ytd-guide-entry-renderer>
        <ytd-guide-entry-renderer line-end-style="dot">Channel<span id="newness-dot"></span></ytd-guide-entry-renderer>
      </ytd-guide-section-renderer></ytd-guide-renderer>`);
    await run(`window.wrappedJSObject = window; window.cloneInto = structuredClone;
      window.browser = { runtime: { sendMessage: () => new Promise(done => { window.answer = done; }) } };
      (0, eval)(arguments[0]);`, read("guide.js"));
    await new Promise(done => setTimeout(done, 200));
    const state = () => run(`const all = document.querySelectorAll("[data-ytb-check]"), box = all[0].getBoundingClientRect(), dot = document.getElementById("newness-dot").getBoundingClientRect();
      return { count: all.length, loose: [...all].filter(b => !b.closest(".ytb-guide-heading")).length, color: getComputedStyle(all[0]).color,
        offset: Math.abs(box.left + box.width / 2 - dot.left - dot.width / 2), focused: document.activeElement === all[0], busy: all[0].ariaDisabled };`);
    const light = await state();
    assert.deepEqual([light.count, light.loose, light.color], [1, 0, "rgb(15, 15, 15)"]);
    assert.ok(light.offset <= 1, `offset ${light.offset}`);
    await run("document.documentElement.setAttribute('dark', '')");
    assert.equal((await state()).color, "rgb(241, 241, 241)");

    const button = Object.values(await call("POST", session + "/element", { using: "css selector", value: "[data-ytb-check]" }))[0];
    await call("POST", `${session}/element/${button}/click`, {});
    const busy = await state();
    assert.deepEqual([busy.focused, busy.busy], [true, "true"]);
    await run("window.answer(false)");
    assert.equal((await state()).busy, "false");

    // YouTube takes the header back and draws another one.
    await run(`const actions = document.querySelector(".ytb-guide-actions"), header = actions.querySelector("ytd-guide-entry-renderer"); actions.after(header);`);
    await new Promise(done => setTimeout(done, 200));
    const redrawn = await state();
    assert.deepEqual([redrawn.count, redrawn.loose], [1, 0]);
  });
});
