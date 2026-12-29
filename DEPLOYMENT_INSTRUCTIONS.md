# Deployment Instructions — Kwibuka Spatial Intelligence

This project supports two production deployment targets:
1. **Hostinger (`https://arktech.live`)** — Automated FTP deployment via GitHub Actions (or manual IDE FTP/SFTP upload).
2. **Vercel (`https://kwibuka-spatial-intelligence.vercel.app`)** — Vercel CLI / serverless deployment (includes `/api/gemini/config`).

---

## 1. Prerequisites & Environment Variables

Copy `.env.example` to `.env.local` (gitignored) for local builds and dev server:

```ini
VITE_GOOGLE_MAPS_API_KEY=your_google_maps_browser_key_here
GEMINI_API_KEY=your_gemini_api_key_here
GOOGLE_API_KEY=your_gemini_api_key_here
```

### Local Build & Verification

*(In Windows PowerShell where `.ps1` execution policy is restricted, invoke `npm.cmd` / `npx.cmd`.)*

```powershell
npm.cmd run build
npm.cmd test
```

The production bundle is output to `dist/`:
- `dist/index.html` — Main spatial intelligence dashboard
- `dist/museum.html` — 3D Virtual Museum
- `dist/memorial.html` — 100 Days of Remembrance live counter
- `dist/.htaccess` — HTTPS redirect, compression, and caching rules for `arktech.live`
- `dist/assets/*` — Bundled JS & CSS

---

## 2. Deploying to `https://arktech.live` (Hostinger)

### Option A: Automated GitHub Actions FTP Deploy (Recommended)

Every push to the **`master`** branch on `https://github.com/kerifis/kwibuka-spatial-intelligence` triggers `.github/workflows/deploy.yml` (**Build & Deploy to Hostinger**).

#### Why It Connects to `92.112.189.200` Instead of `arktech.live`
`arktech.live` DNS points to Hostinger CDN (`hcdn`) proxy IPs, which block FTP port `21`. The workflow therefore connects directly to the origin FTP host **`92.112.189.200`** (port `21`) where the FTP user is chrooted directly to `arktech.live`'s web root (`/`).

#### Required GitHub Repository Secrets
Configured under **GitHub Repo → Settings → Secrets and variables → Actions** (or via `gh secret list`):
- `FTP_USERNAME` — Hostinger FTP account username (chrooted to `arktech.live` web root `/`)
- `FTP_PASSWORD` — Hostinger FTP account password
- `VITE_GOOGLE_MAPS_API_KEY` — Google Maps JavaScript API browser key
- `GEMINI_API_KEY` — Gemini AI / Voice API key

#### Deploy Command
```powershell
git push origin master
```

Or trigger manually without a new commit:
```powershell
gh workflow run deploy.yml --ref master
gh run list --branch master --limit 3
```

> **Note:** If pushing changes to `.github/workflows/deploy.yml` itself from CLI, ensure your GitHub CLI token includes the `workflow` scope:
> ```powershell
> gh auth refresh -h github.com -s workflow -c
> gh auth setup-git
> ```

---

### Option B: Direct FTP / SFTP Upload from Antigravity IDE

Workspace configuration is saved in `.vscode/sftp.json` (gitignored so passwords are never committed) for the **SFTP** extension (`Natizyskunk.sftp`, recommended in `.vscode/extensions.json`).

- **Plain FTP (Port 21)**:
  - Host: `92.112.189.200`
  - Port: `21`
  - Protocol: `ftp`
  - Username: `u549394637` *(main hosting user -> `remotePath: "public_html"` or `"domains/arktech.live/public_html"`; domain FTP sub-account -> `remotePath: "/"`)*
  - Local folder: `context: "dist"`
- **SFTP (Port 65002 — requires SSH enabled in Hostinger hPanel → Advanced → SSH Access)**:
  - Host: `92.112.189.200`
  - Port: `65002`
  - Protocol: `sftp`
  - Username: `u549394637`
  - Remote directory: `/home/u549394637/domains/arktech.live/public_html`

Steps:
1. Build locally first: `npm.cmd run build`
2. Open Command Palette (`Ctrl+Shift+P`) → **`SFTP: Sync Local -> Remote`** (or right-click `dist/` → **`SFTP: Upload Folder`**).

---

## 3. Deploying to Vercel (`https://kwibuka-spatial-intelligence.vercel.app`)

The workspace is linked to **`kerifis-projects/kwibuka-spatial-intelligence`** (`.vercel/project.json`, gitignored).

### First-Time Link / Login (if unlinked on a new machine)
```powershell
npx.cmd vercel login
npx.cmd vercel link --yes --project kwibuka-spatial-intelligence
```

### Manage Vercel Environment Variables
```powershell
npx.cmd vercel env ls
npx.cmd vercel env add GEMINI_API_KEY production
npx.cmd vercel env add GOOGLE_API_KEY production
```
*(In `vite.config.js`, `VITE_GOOGLE_MAPS_API_KEY` automatically inherits `GOOGLE_API_KEY` / `GEMINI_API_KEY` if not set separately.)*

### Preview vs. Production Deploy
```powershell
# Preview URL
npx.cmd vercel deploy --yes

# Production (aliases https://kwibuka-spatial-intelligence.vercel.app)
npx.cmd vercel deploy --prod --yes
```

---

## 4. Post-Deployment Verification Checklist

Verify live HTTP `200 OK` status across all routes after deploying:

### On `arktech.live`
- `https://arktech.live/`
- `https://arktech.live/museum.html`
- `https://arktech.live/memorial.html`

```powershell
foreach ($p in @('/', '/museum.html', '/memorial.html')) {
  $code = curl.exe -s -L -H "Cache-Control: no-cache" -o NUL -w "%{http_code}" "https://arktech.live$p?t=$(Get-Random)"
  "$p -> $code"
}
```

### On Vercel (`cleanUrls: true`)
- `https://kwibuka-spatial-intelligence.vercel.app/`
- `https://kwibuka-spatial-intelligence.vercel.app/museum`
- `https://kwibuka-spatial-intelligence.vercel.app/memorial`
- `https://kwibuka-spatial-intelligence.vercel.app/api/gemini/config`
