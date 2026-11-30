const API_URL = "/.netlify/functions/drive-list";

const state = {
  path: [],
  current: null,
  folders: [],
  pdfs: [],
  loading: false,
  cache: new Map()
};

const els = {
  breadcrumbs: document.getElementById("breadcrumbs"),
  folderGrid: document.getElementById("folder-grid"),
  pdfList: document.getElementById("pdf-list"),
  message: document.getElementById("message"),
  empty: document.getElementById("empty-state"),
  count: document.getElementById("item-count"),
  search: document.getElementById("search-input"),
  refresh: document.getElementById("refresh-button"),
  viewer: document.getElementById("viewer"),
  viewerTitle: document.getElementById("viewer-title"),
  frame: document.getElementById("pdf-frame"),
  openDrive: document.getElementById("open-drive-link")
};

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, ch => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[ch]);
}

function setMessage(text = "", isError = false) {
  els.message.textContent = text;
  els.message.classList.toggle("error", isError);
}

function formatBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return "";
  const units = ["B", "KB", "MB", "GB"];
  const index = Math.min(Math.floor(Math.log(n) / Math.log(1024)), units.length - 1);
  return `${(n / (1024 ** index)).toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

function sortAlphabetically(items) {
  return [...items].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })
  );
}

async function loadFolder(path = state.path, force = false) {
  if (state.loading) return;
  state.loading = true;
  state.path = path;
  const cacheKey = path.map(p => p.id).join("/");
  setMessage("Loading folder contents…");
  els.empty.hidden = true;
  els.folderGrid.innerHTML = "";
  els.pdfList.innerHTML = "";

  try {
    let data = !force ? state.cache.get(cacheKey) : null;
    if (!data) {
      const params = new URLSearchParams({ path: path.map(p => p.id).join(",") });
      const response = await fetch(`${API_URL}?${params.toString()}`, {
        headers: { "Accept": "application/json" }
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || `Request failed (${response.status})`);
      data = payload;
      state.cache.set(cacheKey, data);
    }

    state.current = data.folder;
    state.folders = sortAlphabetically(data.folders || []);
    state.pdfs = sortAlphabetically(data.pdfs || []);
    renderBreadcrumbs();
    renderItems();
    setMessage(`${state.folders.length} folders · ${state.pdfs.length} PDFs`);
    els.count.textContent = `${state.folders.length + state.pdfs.length} items`;
  } catch (error) {
    console.error(error);
    setMessage(error.message || "Unable to load this folder.", true);
    els.count.textContent = "Unavailable";
    els.empty.hidden = false;
    els.empty.querySelector("h3").textContent = "Couldn't load this folder";
    els.empty.querySelector("p").textContent =
      "Check that the folder is shared publicly and that your Google Drive API settings are correct. Then refresh.";
  } finally {
    state.loading = false;
  }
}

function renderBreadcrumbs() {
  const crumbs = [{ id: null, name: "Library" }, ...state.path];
  els.breadcrumbs.innerHTML = crumbs.map((crumb, index) => {
    const current = index === crumbs.length - 1;
    const button = `<button class="breadcrumb ${current ? "current" : ""}" type="button" data-crumb="${index}" ${current ? 'aria-current="page"' : ""}>${escapeHtml(crumb.name)}</button>`;
    return `${index ? '<span class="crumb-separator">/</span>' : ""}${button}`;
  }).join("");

  els.breadcrumbs.querySelectorAll("[data-crumb]").forEach(button => {
    button.addEventListener("click", () => {
      const index = Number(button.dataset.crumb);
      loadFolder(state.path.slice(0, Math.max(0, index)));
    });
  });
}

function renderItems() {
  const query = els.search.value.trim().toLocaleLowerCase();
  const folders = state.folders.filter(item => item.name.toLocaleLowerCase().includes(query));
  const pdfs = state.pdfs.filter(item => item.name.toLocaleLowerCase().includes(query));

  els.folderGrid.innerHTML = folders.map(folder => `
    <button class="folder-card" type="button" data-folder-id="${escapeHtml(folder.id)}">
      <span class="folder-icon" aria-hidden="true">▰</span>
      <span class="folder-info">
        <span class="folder-name">${escapeHtml(folder.name)}</span>
        <span class="folder-caption">Folder</span>
      </span>
      <span class="folder-arrow" aria-hidden="true">›</span>
    </button>
  `).join("");

  els.pdfList.innerHTML = pdfs.map(pdf => {
    const meta = [formatBytes(pdf.size), pdf.modifiedTime ? new Date(pdf.modifiedTime).toLocaleDateString() : ""]
      .filter(Boolean).join(" · ");
    return `
      <div class="pdf-row">
        <span class="pdf-icon" aria-hidden="true">PDF</span>
        <span class="pdf-info">
          <span class="pdf-name" title="${escapeHtml(pdf.name)}">${escapeHtml(pdf.name)}</span>
          <span class="pdf-meta">${escapeHtml(meta || "PDF document")}</span>
        </span>
        <button class="view-button" type="button" data-pdf-id="${escapeHtml(pdf.id)}" data-pdf-name="${escapeHtml(pdf.name)}">Read PDF</button>
      </div>
    `;
  }).join("");

  els.folderGrid.querySelectorAll("[data-folder-id]").forEach(button => {
    button.addEventListener("click", () => {
      const folder = state.folders.find(item => item.id === button.dataset.folderId);
      if (folder) loadFolder([...state.path, { id: folder.id, name: folder.name }]);
    });
  });

  els.pdfList.querySelectorAll("[data-pdf-id]").forEach(button => {
    button.addEventListener("click", () => openViewer(button.dataset.pdfId, button.dataset.pdfName));
  });

  const isEmpty = folders.length === 0 && pdfs.length === 0;
  els.empty.hidden = !isEmpty;
  if (isEmpty) {
    els.empty.querySelector("h3").textContent = query ? "No matches found" : "Nothing here yet";
    els.empty.querySelector("p").textContent = query
      ? "Try another search term."
      : "Add folders or PDF files to this Google Drive folder and refresh the page.";
  }
}

function openViewer(fileId, name) {
  const previewUrl = `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/preview`;
  const driveUrl = `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/view`;
  els.viewerTitle.textContent = name;
  els.frame.src = previewUrl;
  els.openDrive.href = driveUrl;
  els.viewer.classList.add("open");
  els.viewer.setAttribute("aria-hidden", "false");
  document.body.style.overflow = "hidden";
}

function closeViewer() {
  els.viewer.classList.remove("open");
  els.viewer.setAttribute("aria-hidden", "true");
  els.frame.src = "about:blank";
  document.body.style.overflow = "";
}

document.querySelectorAll("[data-close-viewer]").forEach(element =>
  element.addEventListener("click", closeViewer)
);
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && els.viewer.classList.contains("open")) closeViewer();
});
els.search.addEventListener("input", renderItems);
els.refresh.addEventListener("click", () => {
  state.cache.clear();
  loadFolder(state.path, true);
});

loadFolder([]);
