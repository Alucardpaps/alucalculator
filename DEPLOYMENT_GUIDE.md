# Deployment

The live site (`alucalculator.com`) is a static export hosted on **Hostinger**. There is no Vercel, Render or other server deployment.

## How a release goes live

1. Push to `main`.
2. GitHub Actions runs [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml):
   - `npm install --legacy-peer-deps`
   - `npm run build` → static site in `./out/`
   - FTP upload of `./out/` to `public_html/` on `srv2070.hstgr.io`
3. A full run takes about 30 minutes.

To push without deploying (docs-only changes), put `[skip ci]` in the commit message.

## Required GitHub secrets

| Secret | Used for |
| :--- | :--- |
| `FTP_USERNAME` | Hostinger FTP login |
| `FTP_PASSWORD` | Hostinger FTP password |

Never commit credentials; see `.agents/rules/security-hardening.md`.

## Manual upload

`npm run build` locally (about 15 minutes), then upload the **contents** of `out/` to `public_html/`.

The build rewrites a few generated files (`public/ads.txt`, `public/release-manifest.json`, `public/robots.txt`, `public/sitemap*.xml`, `public/reports/sample-vdi-2230-bolt-torque.pdf`). Discard those changes unless you mean to commit them:

```
git checkout -- public/ads.txt public/release-manifest.json public/robots.txt public/sitemap-0.xml public/sitemap.xml public/reports/sample-vdi-2230-bolt-torque.pdf
```
