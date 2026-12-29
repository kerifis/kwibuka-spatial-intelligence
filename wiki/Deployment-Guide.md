# Deployment Guide

See also the root [DEPLOYMENT_INSTRUCTIONS.md](../DEPLOYMENT_INSTRUCTIONS.md) for full step-by-step commands.

## Production Targets

1. **Hostinger (`https://arktech.live`)** — Deployed automatically on `git push origin master` via `.github/workflows/deploy.yml` to origin FTP `92.112.189.200:21` (`/`).
2. **Vercel (`https://kwibuka-spatial-intelligence.vercel.app`)** — Linked under `kerifis-projects/kwibuka-spatial-intelligence`.

---

## Local Production Build

*(On Windows PowerShell with script execution disabled, use `npm.cmd` and `npx.cmd`.)*

```powershell
npm.cmd run build
npm.cmd test
```

Expected output in `dist/`:
- `dist/index.html`
- `dist/museum.html`
- `dist/memorial.html`
- `dist/.htaccess`
- `dist/assets/*`

---

## 1. Hostinger Deployment (`https://arktech.live`)

- **Automated CI/CD**: Pushing to `master` runs `.github/workflows/deploy.yml`, which builds `dist/` using GitHub Secrets (`VITE_GOOGLE_MAPS_API_KEY`, `GEMINI_API_KEY`) and uploads changed files via `curl` FTP to `92.112.189.200:21` (`FTP_USERNAME` / `FTP_PASSWORD`).
  > Do not set `server: arktech.live` for FTP — `arktech.live` resolves to Hostinger CDN proxy IPs where port `21` is closed; always use origin IP `92.112.189.200`.
- **IDE Extension**: `.vscode/sftp.json` (gitignored) configures `Natizyskunk.sftp` with `context: "dist"` for manual uploads.

---

## 2. Vercel Deployment (`https://kwibuka-spatial-intelligence.vercel.app`)

### Preview Deployment
```powershell
npx.cmd vercel deploy --yes
```

### Production Deployment
```powershell
npx.cmd vercel deploy --prod --yes
```

---

## Post-Deployment Verification

- **Hostinger**: `https://arktech.live/`, `https://arktech.live/museum.html`, `https://arktech.live/memorial.html`
- **Vercel**: `https://kwibuka-spatial-intelligence.vercel.app/`, `/museum`, `/memorial`, `/api/gemini/config`
