# StudyShelf — Google Drive PDF Library

A static educational-style PDF library hosted on Netlify. The site code lives in GitHub; PDFs remain in a public Google Drive folder. The Netlify Function reads public folder contents using a Google Drive API key kept in Netlify environment variables.

## Repository layout

```text
pdf-library/
├── public/
│   ├── index.html
│   ├── style.css
│   └── app.js
├── netlify/
│   └── functions/
│       └── drive-list.mjs
└── netlify.toml
```

## 1. Prepare Google Drive

1. In Google Drive, create a root folder, e.g. `PDF Library`.
2. Create any nested folders you want inside it and upload PDFs.
3. Right-click the root folder → Share → General access → Anyone with the link → Viewer.
4. Confirm that a test visitor/incognito browser can open a PDF in the folder.
5. Copy the root folder ID from its URL:
   `https://drive.google.com/drive/folders/FOLDER_ID`

The Google Drive API's public-folder listing works with an API key. The folder must be public; this project does not use OAuth and cannot list private Drive content.

## 2. Create a Google API key

1. Visit https://console.cloud.google.com/
2. Create/select a Google Cloud project.
3. Open APIs & Services → Library.
4. Enable **Google Drive API**.
5. Open APIs & Services → Credentials → Create Credentials → API key.
6. Open the key's settings and restrict **API restrictions** to Google Drive API.
7. Do not put the key in `public/app.js`, HTML, GitHub, or any browser code.

Because the key is only used by the Netlify server function, do not apply a browser HTTP-referrer restriction to this key. Keep the API restriction enabled.

## 3. Upload the website files to GitHub

1. Create a GitHub repository named `pdf-library`.
2. Upload the `public` folder, `netlify` folder, `netlify.toml`, and this README while preserving the directory structure.
3. The repository can be public because the API key is not included in these files.

## 4. Deploy on Netlify

1. Sign in at https://app.netlify.com/
2. Choose **Add new project** → **Import an existing project**.
3. Connect GitHub and select `pdf-library`.
4. Build command: leave blank.
5. Publish directory: `public`.
6. Deploy.

The included `netlify.toml` already declares the publish and Functions directories, so Netlify should detect these automatically.

## 5. Add the two environment variables

In Netlify, open the project and go to **Project configuration** → **Environment variables**. Add:

| Name | Value |
|---|---|
| `DRIVE_API_KEY` | Your Google API key |
| `ROOT_FOLDER_ID` | The ID of the `PDF Library` root folder |

Make sure the variables are available to Functions. Save and trigger a new deploy after adding them.

## 6. Test it

1. Open your Netlify site URL.
2. The root folder's direct child folders and PDFs should appear alphabetically.
3. Click a folder to browse its contents. This works at any nested level.
4. Click **Read PDF** to open the Google Drive preview inside the site.
5. Upload another PDF or create a folder in Drive, then press the refresh icon on the website.

## How it works

- The browser asks the Netlify Function for the current folder's contents.
- The function validates the requested folder path from the configured root folder.
- The function calls Google Drive API `files.list` for direct children and follows pagination.
- The browser renders folders and PDFs alphabetically.
- Folder contents are fetched when opened, rather than crawling the entire Drive tree on every page load.
- PDF previews use `https://drive.google.com/file/d/FILE_ID/preview`.

## Important limitations

- **Public access:** The root folder and its contents must be shared with "Anyone with the link". Anyone can access the PDFs; do not put private documents there.
- **Google controls PDF delivery:** The embedded preview is Google's viewer, not a self-hosted PDF renderer. Google may impose download, preview, abuse, or bandwidth restrictions. Large PDFs may take time to preview or may not preview successfully.
- **No unlimited free storage or traffic:** Google Drive storage is shared with Gmail and Google Photos, and Netlify/Google may apply quotas or usage limits.
- **API key security:** The key is stored as a Netlify environment variable and is not returned to the browser. Restrict it to the Drive API and monitor Google Cloud usage.
- **Search:** The search box filters the currently open folder, not every nested folder.
- **Alphabetical sorting:** Folders and PDFs are sorted separately, with folders shown first. Numeric-aware alphabetical sorting is applied in the browser.
- **Folder depth:** The viewer allows up to 12 nested folder IDs in a navigation path.

## Troubleshooting

### "The site owner has not configured..."
The Netlify environment variables are missing, misspelled, or not available to Functions. Add them and redeploy.

### "API key not valid" / 403
Check that Google Drive API is enabled, the API key is correct, and its API restriction allows Drive API.

### Empty library / 404
Check the root folder ID and ensure the root folder is shared as "Anyone with the link — Viewer".

### A folder opens but a PDF preview says access denied
Check the PDF's sharing permissions. Make sure it inherits public access from the root folder or is individually shared publicly.

### API quota errors
Google Drive API has quotas. Avoid repeatedly refreshing large folders and check Google Cloud Console → APIs & Services → Google Drive API → Metrics.

### Netlify function not found
Check that `netlify/functions/drive-list.mjs` exists and that `netlify.toml` has `functions = "netlify/functions"`. Trigger a fresh deploy.
