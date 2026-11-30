# Google Drive + PDF.js progressive reader

This is an add-on for the existing Netlify PDF library. It leaves the existing
Google Drive folder listing and hierarchy intact and replaces only the embedded
Google Drive preview with a PDF.js reader backed by a Cloudflare Worker.

## Files

- `cloudflare-worker/src/index.js` — authenticated Google Drive byte-range proxy.
- `cloudflare-worker/wrangler.toml` — Wrangler deployment configuration.
- `public/pdf-reader.js` — PDF.js reader (one page rendered at a time, 1 MiB ranges).
- `public/pdf-reader.css` — reader styling.
- `INTEGRATE-IN-EXISTING-SITE.txt` — minimal changes to the existing site.

## Google Cloud setup

1. Open Google Cloud Console and select the same project used by your Drive API key.
2. Ensure Google Drive API is enabled.
3. Create a service account (IAM & Admin → Service Accounts).
4. Create a JSON key for that service account and download it once. Keep it private.
5. Copy the service account's email address.
6. In Google Drive, share the existing library ROOT folder with that email as Viewer.
   Keep your existing public sharing/listing setup if you still use it for the Netlify
   folder-list function. The service account needs access to every PDF through the
   root folder's permissions.

## Deploy the Worker

Install Node.js LTS, then open a terminal:

```bash
cd cloudflare-worker
npm install --global wrangler
npx wrangler login
npx wrangler secret put GOOGLE_CLIENT_EMAIL
npx wrangler secret put GOOGLE_PRIVATE_KEY
npx wrangler secret put ROOT_FOLDER_ID
npx wrangler deploy
```

When prompted:
- `GOOGLE_CLIENT_EMAIL`: service account email from the JSON key.
- `GOOGLE_PRIVATE_KEY`: entire `private_key` value from the JSON key, including
  `-----BEGIN PRIVATE KEY-----` and `-----END PRIVATE KEY-----` lines. Paste as one
  value with the newlines intact if your terminal allows it.
- `ROOT_FOLDER_ID`: the ID of the existing top-level Google Drive library folder.

After deployment, Wrangler prints a URL similar to:
`https://drive-pdf-library-proxy.YOUR-SUBDOMAIN.workers.dev`

Set the allowed website origin (recommended) in Cloudflare Dashboard → Workers & Pages
→ drive-pdf-library-proxy → Settings → Variables and Secrets:
`ALLOWED_ORIGIN = https://YOUR-NETLIFY-SITE.netlify.app`

If you use a custom domain, use that exact origin instead. Redeploy after changing
configuration if Wrangler prompts you to do so.

## Connect the website

Follow `INTEGRATE-IN-EXISTING-SITE.txt`. In particular:

1. Add `pdf-reader.js` and `pdf-reader.css` to the existing `public/` folder.
2. Add the stylesheet and module script tags to `public/index.html`.
3. Put your Worker URL in `PDF_PROXY_BASE` in `pdf-reader.js`.
4. Add `data-pdf-id` and `data-pdf-name` attributes to the existing PDF buttons
   in `public/app.js`, using each file's existing Drive `id` and `name`.
5. Commit and push to GitHub. Netlify should deploy as it does now.

Do not remove or change the existing `netlify/functions/drive-list.mjs`, `netlify.toml`,
`DRIVE_API_KEY`, or `ROOT_FOLDER_ID` Netlify variables. The existing function still
lists folders and PDFs; the Worker only streams PDF bytes.

## Test the byte-range endpoint

Use a real PDF file ID that is inside the root folder:

```bash
curl -D - -H "Range: bytes=0-1023" \
  "https://YOUR-WORKER.workers.dev/pdf/DRIVE_FILE_ID" \
  -o range-test.bin
```

The response headers should show `206 Partial Content`, `Accept-Ranges: bytes`, and
`Content-Range: bytes 0-1023/TOTAL_SIZE`. The output file should be about 1 KiB.
If it returns 404, check the root folder ID and service-account sharing. If Google
returns 403, check Drive API enablement and service-account permissions. If it returns
502 saying the range was not honored, do not use the reader until the upstream range
behavior is fixed.

## Large-file notes

- PDF.js requests byte ranges and this reader disables automatic prefetching. It
  renders only the current page, not all pages at once.
- Actual bytes fetched depend on PDF structure, page objects, fonts, and navigation;
  opening page 1 is not guaranteed to transfer only one 1 MiB chunk.
- Google Drive download limits, API quotas, and abuse/download restrictions still
  apply. Progressive loading does not bypass Google limits.
- Very large scanned PDFs can still use substantial browser memory when an individual
  page has very high resolution. The reader caps device-pixel rendering scale at 2.
- The endpoint is intended for a public library. It checks that a requested PDF is
  inside the configured Drive root folder, but anyone who can access the public site
  can read those public library PDFs. Do not put private documents in that folder.
- Never put the service-account JSON file or private key in GitHub, Netlify variables
  exposed to frontend code, or `public/`.
