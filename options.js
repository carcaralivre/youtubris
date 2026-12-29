const count = document.getElementById("count");
const status = document.getElementById("status");
const file = document.getElementById("file");
const importButton = document.getElementById("import");
const MAX_IMPORT_BYTES = 32 * 1024 * 1024;

async function load() {
  try {
    const { watched } = await browser.storage.local.get({ watched: {} });
    const n = Object.keys(watched).length;
    count.textContent = n === 1 ? "1 vídeo marcado como visto." : `${n.toLocaleString("pt-BR")} vídeos marcados como vistos.`;
  } catch {
    count.textContent = "Não foi possível ler o histórico.";
  }
}
load();
browser.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.watched) load();
});

importButton.addEventListener("click", () => file.click());
file.addEventListener("change", async () => {
  const selected = file.files[0];
  if (!selected) return;
  file.value = "";
  if (selected.size > MAX_IMPORT_BYTES) {
    status.textContent = "O arquivo excede o limite de 32 MiB.";
    return;
  }

  importButton.disabled = true;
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

    // ImprovedTube can export a few broken entries; they don't void the rest.
    const entries = watched && typeof watched === "object" && !Array.isArray(watched) ? Object.entries(watched) : [];
    const valid = entries.filter(([id, entry]) => /^[\w-]{11}$/.test(id) && typeof entry?.title === "string");
    if (!valid.length) {
      status.textContent = "O arquivo contém um histórico inválido.";
      return;
    }

    const added = await browser.runtime.sendMessage({ type: "import-history", watched: Object.fromEntries(valid) });
    status.textContent = added === 1 ? "1 vídeo importado." : `${added.toLocaleString("pt-BR")} vídeos importados.`;
    const skipped = entries.length - valid.length;
    if (skipped) status.textContent += ` Entradas inválidas ignoradas: ${skipped.toLocaleString("pt-BR")}.`;
  } catch {
    status.textContent = "Não foi possível gravar o histórico importado.";
  } finally {
    importButton.disabled = false;
  }
});

const guideConsent = document.getElementById("guide-consent");
const guideStatus = document.getElementById("guide-status");
const GUIDE_DATA = { data_collection: ["websiteContent", "websiteActivity"] };

function showConsent(granted) {
  guideConsent.hidden = granted;
  guideStatus.textContent = granted ? "Marcação de canais autorizada." : "";
}

browser.permissions.contains(GUIDE_DATA).then(showConsent, () => {});

guideConsent.addEventListener("click", async () => {
  try {
    const granted = await browser.permissions.request(GUIDE_DATA);
    showConsent(granted);
    if (!granted) guideStatus.textContent = "Marcação de canais sem autorização.";
  } catch {
    guideStatus.textContent = "Não foi possível solicitar a autorização nesta versão do Firefox.";
  }
});
