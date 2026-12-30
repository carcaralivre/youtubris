const $ = id => document.getElementById(id);
const status = $("status");
const MAX_IMPORT_BYTES = 32 * 1024 * 1024;
const send = (type, data) => browser.runtime.sendMessage({ type, ...data });
const plural = (n, noun) => `${n.toLocaleString("en-US")} ${noun}${n === 1 ? "" : "s"}`;

async function load() {
  try {
    const n = await send("count-history");
    $("count").textContent = `${plural(n, "watched video")}.`;
    $("export").disabled = $("clear").disabled = !n;
  } catch {
    $("count").textContent = "Couldn’t read the history.";
  }
}
load();
browser.storage.onChanged.addListener((changes, area) => {
  if (area === "local") load();
});

$("import").addEventListener("click", () => $("file").click());
$("file").addEventListener("change", async () => {
  const selected = $("file").files[0];
  if (!selected) return;
  $("file").value = "";
  if (selected.size > MAX_IMPORT_BYTES) {
    status.textContent = "This file is over the 32 MB limit.";
    return;
  }

  $("import").disabled = true;
  try {
    let text;
    try {
      text = await selected.text();
    } catch {
      status.textContent = "Couldn’t read the file.";
      return;
    }

    let watched;
    try {
      watched = JSON.parse(text)?.watched;
    } catch {
      status.textContent = "This isn’t a valid JSON file.";
      return;
    }

    const { added, valid, skipped } = await send("import-history", { watched });
    if (!valid) {
      status.textContent = "This file has no watched videos to import.";
      return;
    }
    status.textContent = `Imported ${plural(added, "new video")}.`;
    if (skipped) status.textContent += ` Skipped ${plural(skipped, "invalid item")}.`;
  } catch {
    status.textContent = "Couldn’t save the imported history.";
  } finally {
    $("import").disabled = false;
  }
});

$("export").addEventListener("click", async () => {
  try {
    const url = URL.createObjectURL(new Blob([JSON.stringify(await send("export-history"))], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `youtubris-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    status.textContent = "History exported.";
  } catch {
    status.textContent = "Couldn’t export the history.";
  }
});

function askClear(asking) {
  $("clear-confirm").hidden = !asking;
  $(asking ? "clear-no" : "clear").focus();
}
$("clear").addEventListener("click", () => askClear(true));
$("clear-no").addEventListener("click", () => askClear(false));
$("clear-yes").addEventListener("click", async () => {
  askClear(false);
  try {
    await send("clear-history");
    status.textContent = "History cleared.";
  } catch {
    status.textContent = "Couldn’t clear the history.";
  }
});

const guideStatus = $("guide-status");
const GUIDE_DATA = { data_collection: ["websiteContent", "websiteActivity"] };

function showConsent(granted) {
  $("guide-consent").hidden = granted;
  $("guide-revoke").hidden = !granted;
  guideStatus.textContent = granted ? "Allowed." : "";
}

browser.permissions.contains(GUIDE_DATA).then(showConsent, () => {});

$("guide-consent").addEventListener("click", async () => {
  try {
    const granted = await browser.permissions.request(GUIDE_DATA);
    showConsent(granted);
    if (!granted) guideStatus.textContent = "Not allowed.";
  } catch {
    guideStatus.textContent = "This version of Firefox can’t ask for permission.";
  }
});

$("guide-revoke").addEventListener("click", async () => {
  try {
    await browser.permissions.remove(GUIDE_DATA);
    showConsent(false);
    guideStatus.textContent = "No longer allowed.";
  } catch {
    guideStatus.textContent = "Couldn’t remove the permission.";
  }
});
