const DRIVE_API = "https://www.googleapis.com/drive/v3/files";
const FOLDER_MIME = "application/vnd.google-apps.folder";
const PDF_MIME = "application/pdf";
const MAX_DEPTH = 12;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=60, s-maxage=300"
    }
  });
}

async function listChildren(folderId, apiKey) {
  const all = [];
  let pageToken;

  do {
    const params = new URLSearchParams({
      key: apiKey,
      q: `'${folderId.replace(/'/g, "\\'")}' in parents and trashed = false`,
      pageSize: "1000",
      orderBy: "name",
      supportsAllDrives: "true",
      includeItemsFromAllDrives: "true",
      fields: "nextPageToken,files(id,name,mimeType,size,modifiedTime,webViewLink)"
    });
    if (pageToken) params.set("pageToken", pageToken);

    const response = await fetch(`${DRIVE_API}?${params.toString()}`);
    const result = await response.json().catch(() => ({}));

    if (!response.ok) {
      const message = result?.error?.message || `Google Drive API returned ${response.status}`;
      throw new Error(message);
    }

    all.push(...(result.files || []));
    pageToken = result.nextPageToken;
  } while (pageToken);

  return all;
}

export default async (request) => {
  const apiKey = process.env.DRIVE_API_KEY;
  const rootFolderId = process.env.ROOT_FOLDER_ID;

  if (!apiKey || !rootFolderId) {
    return json({ error: "The site owner has not configured DRIVE_API_KEY and ROOT_FOLDER_ID in Netlify." }, 500);
  }

  try {
    const url = new URL(request.url);
    const rawPath = url.searchParams.get("path") || "";
    const pathIds = rawPath ? rawPath.split(",").filter(Boolean) : [];

    if (pathIds.length > MAX_DEPTH) {
      return json({ error: `Folder nesting is limited to ${MAX_DEPTH} levels for this viewer.` }, 400);
    }

    // Verify every requested folder is an immediate child of the preceding folder.
    // The browser sends only descendant IDs; the configured root is the starting point.
    let parentId = rootFolderId;
    let currentFolder = { id: rootFolderId, name: "Library" };

    const rootResponse = await fetch(`${DRIVE_API}/${encodeURIComponent(rootFolderId)}?${new URLSearchParams({
      key: apiKey, fields: "id,name,mimeType"
    })}`);
    const rootData = await rootResponse.json().catch(() => ({}));
    if (!rootResponse.ok) {
      return json({ error: rootData?.error?.message || "Could not access the configured root folder." }, rootResponse.status);
    }
    currentFolder = { id: rootData.id, name: rootData.name };

    for (const childId of pathIds) {
      const children = await listChildren(parentId, apiKey);
      const match = children.find(item => item.id === childId && item.mimeType === FOLDER_MIME);
      if (!match) return json({ error: "That folder is not inside the public library." }, 403);
      currentFolder = { id: match.id, name: match.name };
      parentId = match.id;
    }

    const items = await listChildren(parentId, apiKey);
    const folders = items
      .filter(item => item.mimeType === FOLDER_MIME)
      .map(item => ({ id: item.id, name: item.name, mimeType: item.mimeType }));

    const pdfs = items
      .filter(item => item.mimeType === PDF_MIME || /\.pdf$/i.test(item.name || ""))
      .map(item => ({
        id: item.id,
        name: item.name,
        mimeType: item.mimeType,
        size: item.size || null,
        modifiedTime: item.modifiedTime || null
      }));

    const alphabetical = (a, b) => a.name.localeCompare(b.name, undefined, {
      numeric: true, sensitivity: "base"
    });

    folders.sort(alphabetical);
    pdfs.sort(alphabetical);

    return json({ folder: currentFolder, folders, pdfs });
  } catch (error) {
    console.error("Drive library error:", error);
    return json({ error: error.message || "Unable to read Google Drive." }, 502);
  }
};
