const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const DRIVE_API = "https://www.googleapis.com/drive/v3/files/";
const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.readonly";

let cachedToken = null;
let cachedTokenExpiry = 0;
let importedKeyPromise = null;

function b64url(input) {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function pemToArrayBuffer(pem) {
  const body = pem.replace(/-----BEGIN PRIVATE KEY-----/g, "").replace(/-----END PRIVATE KEY-----/g, "").replace(/\s/g, "");
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

async function getSigningKey(env) {
  if (!importedKeyPromise) {
    importedKeyPromise = crypto.subtle.importKey(
      "pkcs8",
      pemToArrayBuffer(env.GOOGLE_PRIVATE_KEY),
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["sign"]
    );
  }
  return importedKeyPromise;
}

async function getAccessToken(env) {
  const now = Math.floor(Date.now() / 1000);
  if (cachedToken && cachedTokenExpiry > now + 90) return cachedToken;

  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(JSON.stringify({
    iss: env.GOOGLE_CLIENT_EMAIL,
    scope: DRIVE_SCOPE,
    aud: GOOGLE_TOKEN_URL,
    iat: now,
    exp: now + 3600
  }));
  const unsigned = `${header}.${claims}`;
  const key = await getSigningKey(env);
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned));
  const assertion = `${unsigned}.${b64url(new Uint8Array(signature))}`;

  const tokenResponse = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion
    })
  });
  if (!tokenResponse.ok) {
    const detail = await tokenResponse.text();
    throw new Error(`Google token exchange failed (${tokenResponse.status}): ${detail.slice(0, 500)}`);
  }
  const tokenData = await tokenResponse.json();
  cachedToken = tokenData.access_token;
  cachedTokenExpiry = now + Number(tokenData.expires_in || 3600);
  return cachedToken;
}

async function driveMetadata(fileId, token) {
  const url = new URL(`${DRIVE_API}${encodeURIComponent(fileId)}`);
  url.searchParams.set("fields", "id,name,mimeType,parents,size");
  url.searchParams.set("supportsAllDrives", "true");
  const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!response.ok) throw new Error(`Drive metadata request failed (${response.status})`);
  return response.json();
}

async function isInsideRoot(file, rootId, token) {
  if (file.mimeType !== "application/pdf") return false;
  let parents = file.parents || [];
  for (let depth = 0; depth < 16 && parents.length; depth++) {
    if (parents.includes(rootId)) return true;
    const parent = await driveMetadata(parents[0], token);
    if (parent.id === rootId) return true;
    if (parent.mimeType !== "application/vnd.google-apps.folder") return false;
    parents = parent.parents || [];
  }
  return false;
}

function corsHeaders(request, env) {
  const requestOrigin = request.headers.get("Origin") || "";
  const allowed = env.ALLOWED_ORIGIN || "*";
  const origin = allowed === "*" ? "*" : (requestOrigin === allowed ? allowed : "null");
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
    "Access-Control-Allow-Headers": "Range, Content-Type",
    "Access-Control-Expose-Headers": "Accept-Ranges, Content-Length, Content-Range, Content-Type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
}

function jsonError(request, env, status, message) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { ...corsHeaders(request, env), "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
  });
}

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (request.method !== "GET" && request.method !== "HEAD") return jsonError(request, env, 405, "Method not allowed");
    if (!env.GOOGLE_CLIENT_EMAIL || !env.GOOGLE_PRIVATE_KEY || !env.ROOT_FOLDER_ID) {
      return jsonError(request, env, 500, "Worker secrets are not configured.");
    }

    const url = new URL(request.url);
    const match = url.pathname.match(/^\/pdf\/([A-Za-z0-9_-]{10,})\/?$/);
    if (!match) return jsonError(request, env, 404, "PDF endpoint not found.");
    const fileId = match[1];
    const range = request.headers.get("Range");
    if (range && !/^bytes=\d+-\d*$/.test(range)) return jsonError(request, env, 416, "Only one byte range is supported.");

    try {
      const token = await getAccessToken(env);
      const metadata = await driveMetadata(fileId, token);
      if (!(await isInsideRoot(metadata, env.ROOT_FOLDER_ID, token))) {
        return jsonError(request, env, 404, "This PDF is not inside the configured library folder.");
      }

      const commonHeaders = {
        ...cors,
        "Accept-Ranges": "bytes",
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(metadata.name || "document.pdf")}`,
        "Cache-Control": "public, max-age=300"
      };
      if (metadata.size) commonHeaders["Content-Length"] = metadata.size;
      if (request.method === "HEAD") return new Response(null, { status: 200, headers: commonHeaders });

      const driveUrl = new URL(`${DRIVE_API}${encodeURIComponent(fileId)}`);
      driveUrl.searchParams.set("alt", "media");
      const upstreamHeaders = { Authorization: `Bearer ${token}` };
      if (range) upstreamHeaders.Range = range;
      const upstream = await fetch(driveUrl, { headers: upstreamHeaders, redirect: "follow" });

      if (!upstream.ok && upstream.status !== 206) {
        const detail = await upstream.text();
        return jsonError(request, env, upstream.status, `Google Drive could not return the PDF (${upstream.status}). ${detail.slice(0, 250)}`);
      }
      if (range && upstream.status !== 206) {
        return jsonError(request, env, 502, "Google Drive did not honor the byte-range request. The reader stopped to avoid downloading the entire large PDF.");
      }

      const responseHeaders = new Headers(commonHeaders);
      for (const name of ["Content-Length", "Content-Range", "Accept-Ranges", "Content-Type"]) {
        const value = upstream.headers.get(name);
        if (value) responseHeaders.set(name, value);
      }
      return new Response(upstream.body, {
        status: upstream.status,
        headers: responseHeaders
      });
    } catch (error) {
      return jsonError(request, env, 500, error?.message || "Unexpected PDF proxy error.");
    }
  }
};
