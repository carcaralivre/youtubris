const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { mkdtempSync, readdirSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const test = require("node:test");

test("the package holds only what the extension uses", () => {
  const root = join(__dirname, "..");
  const out = mkdtempSync(join(tmpdir(), "youtubris-"));
  try {
    execFileSync(process.execPath, [join(root, "node_modules/web-ext/bin/web-ext.js"), "build", "-s", root, "-a", out], { cwd: root, stdio: "pipe" });
    const files = execFileSync("unzip", ["-Z1", join(out, readdirSync(out)[0])], { encoding: "utf8" });
    assert.deepEqual(files.trim().split("\n").filter(name => !name.endsWith("/")).sort(), [
      "LICENSE", "content.js", "guide.js", "history.js", "icons/youtubris.png",
      "manifest.json", "options.css", "options.html", "options.js", "player.js", "styles.css",
    ]);
  } finally {
    rmSync(out, { recursive: true });
  }
});
