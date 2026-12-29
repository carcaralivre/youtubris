const $ = id => document.getElementById(id);
const status = $("status");
const MAX_IMPORT_BYTES = 32 * 1024 * 1024;
const send = (type, data) => browser.runtime.sendMessage({ type, ...data });
const videos = (n, one, many) => n === 1 ? `1 ${one}` : `${n.toLocaleString("pt-BR")} ${many}`;

async function load() {
  try {
    const n = await send("count-history");
    $("count").textContent = videos(n, "vídeo marcado como visto.", "vídeos marcados como vistos.");
    $("export").disabled = $("clear").disabled = !n;
  } catch {
    $("count").textContent = "Não foi possível ler o histórico.";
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
    status.textContent = "O arquivo excede o limite de 32 MiB.";
    return;
  }

  $("import").disabled = true;
  try {
    let text;
    try {
      text = await selected.text();
    } catch {
      status.textContent = "Não foi possível ler o arquivo.";
      return;
    }

    let watched;
    try {
      watched = JSON.parse(text)?.watched;
    } catch {
      status.textContent = "O arquivo não contém JSON válido.";
      return;
    }

    const { added, valid, skipped } = await send("import-history", { watched });
    if (!valid) {
      status.textContent = "O arquivo contém um histórico inválido.";
      return;
    }
    status.textContent = videos(added, "vídeo importado.", "vídeos importados.");
    if (skipped) status.textContent += ` Entradas inválidas ignoradas: ${skipped.toLocaleString("pt-BR")}.`;
  } catch {
    status.textContent = "Não foi possível gravar o histórico importado.";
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
    status.textContent = "Histórico exportado.";
  } catch {
    status.textContent = "Não foi possível exportar o histórico.";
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
    status.textContent = "Histórico apagado.";
  } catch {
    status.textContent = "Não foi possível apagar o histórico.";
  }
});

const guideStatus = $("guide-status");
const GUIDE_DATA = { data_collection: ["websiteContent", "websiteActivity"] };

function showConsent(granted) {
  $("guide-consent").hidden = granted;
  $("guide-revoke").hidden = !granted;
  guideStatus.textContent = granted ? "Marcação de canais autorizada." : "";
}

browser.permissions.contains(GUIDE_DATA).then(showConsent, () => {});

$("guide-consent").addEventListener("click", async () => {
  try {
    const granted = await browser.permissions.request(GUIDE_DATA);
    showConsent(granted);
    if (!granted) guideStatus.textContent = "Marcação de canais sem autorização.";
  } catch {
    guideStatus.textContent = "Não foi possível solicitar a autorização nesta versão do Firefox.";
  }
});

$("guide-revoke").addEventListener("click", async () => {
  try {
    await browser.permissions.remove(GUIDE_DATA);
    showConsent(false);
    guideStatus.textContent = "Autorização revogada.";
  } catch {
    guideStatus.textContent = "Não foi possível revogar a autorização.";
  }
});
