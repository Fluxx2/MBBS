import * as pdfjsLib from "https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/build/pdf.mjs";

// Replace this with the deployed Cloudflare Worker base URL.
const PDF_PROXY_BASE = "https://YOUR-WORKER.YOUR-SUBDOMAIN.workers.dev";
pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/build/pdf.worker.mjs";

let pdfDocument = null;
let loadingTask = null;
let renderTask = null;
let currentPage = 1;
let zoom = 1.15;
let activeFileId = null;

function ensureReader() {
  let modal = document.getElementById("pdfjs-modal");
  if (modal) return modal;
  modal = document.createElement("div");
  modal.id = "pdfjs-modal";
  modal.className = "pdfjs-modal";
  modal.innerHTML = `
    <section class="pdfjs-shell" role="dialog" aria-modal="true" aria-label="PDF reader">
      <div class="pdfjs-toolbar">
        <div class="pdfjs-title" id="pdfjs-title">PDF Reader</div>
        <button type="button" id="pdfjs-prev" aria-label="Previous page">◀</button>
        <input class="pdfjs-page-input" id="pdfjs-page" type="number" min="1" value="1" aria-label="Page number">
        <span id="pdfjs-page-count">/ —</span>
        <button type="button" id="pdfjs-next" aria-label="Next page">▶</button>
        <button type="button" id="pdfjs-zoom-out" aria-label="Zoom out">−</button>
        <button type="button" id="pdfjs-zoom-in" aria-label="Zoom in">+</button>
        <button type="button" id="pdfjs-fit">Fit width</button>
        <button type="button" id="pdfjs-download">Open PDF ↗</button>
        <button type="button" id="pdfjs-close" aria-label="Close reader">✕</button>
        <div class="pdfjs-status" id="pdfjs-status" aria-live="polite">Choose a PDF to begin.</div>
      </div>
      <div class="pdfjs-body" id="pdfjs-body"><div class="pdfjs-loading">PDF pages will appear here.</div></div>
    </section>`;
  document.body.appendChild(modal);

  const $ = (id) => document.getElementById(id);
  $("pdfjs-close").addEventListener("click", closePdfReader);
  modal.addEventListener("click", (event) => { if (event.target === modal) closePdfReader(); });
  $("pdfjs-prev").addEventListener("click", () => goToPage(currentPage - 1));
  $("pdfjs-next").addEventListener("click", () => goToPage(currentPage + 1));
  $("pdfjs-page").addEventListener("change", (event) => goToPage(Number(event.target.value)));
  $("pdfjs-zoom-in").addEventListener("click", () => setZoom(zoom + 0.15));
  $("pdfjs-zoom-out").addEventListener("click", () => setZoom(zoom - 0.15));
  $("pdfjs-fit").addEventListener("click", fitWidth);
  $("pdfjs-download").addEventListener("click", () => {
    if (activeFileId) window.open(`${PDF_PROXY_BASE}/pdf/${encodeURIComponent(activeFileId)}`, "_blank", "noopener");
  });
  document.addEventListener("keydown", (event) => {
    if (!modal.classList.contains("is-open")) return;
    if (event.key === "Escape") closePdfReader();
    if (event.key === "ArrowLeft") goToPage(currentPage - 1);
    if (event.key === "ArrowRight") goToPage(currentPage + 1);
  });
  return modal;
}

function status(message) {
  const node = document.getElementById("pdfjs-status");
  if (node) node.textContent = message;
}

function cancelRender() {
  if (renderTask) {
    try { renderTask.cancel(); } catch (_) {}
    renderTask = null;
  }
}

export async function openPdfReader(fileId, fileName = "PDF document") {
  if (!fileId || PDF_PROXY_BASE.includes("YOUR-WORKER")) {
    alert("Set PDF_PROXY_BASE in public/pdf-reader.js to your deployed Cloudflare Worker URL first.");
    return;
  }
  ensureReader().classList.add("is-open");
  document.getElementById("pdfjs-title").textContent = fileName;
  document.getElementById("pdfjs-body").innerHTML = '<div class="pdfjs-loading">Connecting to Google Drive…</div>';
  document.getElementById("pdfjs-page-count").textContent = "/ —";
  activeFileId = fileId;
  currentPage = 1;
  zoom = 1.15;
  cancelRender();
  if (loadingTask) { try { await loadingTask.destroy(); } catch (_) {} }
  if (pdfDocument) { try { await pdfDocument.destroy(); } catch (_) {} }
  pdfDocument = null;

  const pdfUrl = `${PDF_PROXY_BASE}/pdf/${encodeURIComponent(fileId)}`;
  try {
    status("Reading PDF metadata and requesting the first byte range…");
    loadingTask = pdfjsLib.getDocument({
      url: pdfUrl,
      rangeChunkSize: 1024 * 1024,
      disableRange: false,
      disableStream: true,
      disableAutoFetch: true,
      isEvalSupported: false
    });
    loadingTask.onProgress = ({ loaded, total }) => {
      const pct = total ? Math.round((loaded / total) * 100) : 0;
      status(`Progressive loading: ${formatBytes(loaded)}${total ? ` of ${formatBytes(total)} (${pct}%)` : ""}. Only requested PDF sections are fetched.`);
    };
    pdfDocument = await loadingTask.promise;
    document.getElementById("pdfjs-page-count").textContent = `/ ${pdfDocument.numPages.toLocaleString()}`;
    await renderPage(1);
  } catch (error) {
    console.error("PDF.js error:", error);
    document.getElementById("pdfjs-body").innerHTML = `<div class="pdfjs-loading">Could not open this PDF.<br><br>${escapeHtml(error?.message || String(error))}<br><br>Check that the Worker is deployed, the PDF is inside the configured Drive root folder, and the service account has Viewer access.</div>`;
    status("PDF loading failed.");
  }
}

async function renderPage(pageNumber) {
  if (!pdfDocument) return;
  currentPage = Math.max(1, Math.min(pdfDocument.numPages, pageNumber));
  document.getElementById("pdfjs-page").value = String(currentPage);
  document.getElementById("pdfjs-prev").disabled = currentPage <= 1;
  document.getElementById("pdfjs-next").disabled = currentPage >= pdfDocument.numPages;
  cancelRender();
  const body = document.getElementById("pdfjs-body");
  body.innerHTML = '<div class="pdfjs-loading">Rendering page…</div>';
  try {
    const page = await pdfDocument.getPage(currentPage);
    const baseViewport = page.getViewport({ scale: 1 });
    const availableWidth = Math.max(280, body.clientWidth - 36);
    const scale = zoom === -1 ? availableWidth / baseViewport.width : zoom;
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { alpha: false });
    const outputScale = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(viewport.width * outputScale);
    canvas.height = Math.floor(viewport.height * outputScale);
    canvas.style.width = `${Math.floor(viewport.width)}px`;
    canvas.style.height = `${Math.floor(viewport.height)}px`;
    const wrap = document.createElement("div");
    wrap.className = "pdfjs-canvas-wrap";
    wrap.appendChild(canvas);
    body.replaceChildren(wrap);
    renderTask = page.render({ canvasContext: context, viewport, transform: outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : null });
    await renderTask.promise;
    renderTask = null;
    status(`Page ${currentPage.toLocaleString()} of ${pdfDocument.numPages.toLocaleString()}.`);
  } catch (error) {
    if (error?.name !== "RenderingCancelledException") {
      console.error(error);
      status(`Page render error: ${error?.message || error}`);
    }
  }
}

function goToPage(page) {
  if (pdfDocument && Number.isFinite(page)) renderPage(page);
}
function setZoom(next) {
  zoom = Math.max(0.5, Math.min(3, next));
  renderPage(currentPage);
}
function fitWidth() { zoom = -1; renderPage(currentPage); }
function closePdfReader() {
  const modal = document.getElementById("pdfjs-modal");
  if (modal) modal.classList.remove("is-open");
  cancelRender();
  if (loadingTask) { try { loadingTask.destroy(); } catch (_) {} loadingTask = null; }
  if (pdfDocument) { try { pdfDocument.destroy(); } catch (_) {} pdfDocument = null; }
  activeFileId = null;
}
function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes, index = 0;
  while (value >= 1024 && index < units.length - 1) { value /= 1024; index++; }
  return `${value.toFixed(index ? 1 : 0)} ${units[index]}`;
}
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
}

window.openDrivePdf = openPdfReader;

// The only required change in your existing app.js is to add data-pdf-id and
// data-pdf-name to each PDF button. This listener intercepts those buttons.
document.addEventListener("click", (event) => {
  const button = event.target.closest("[data-pdf-id]");
  if (!button) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  openPdfReader(button.dataset.pdfId, button.dataset.pdfName || button.textContent.trim() || "PDF document");
}, true);
