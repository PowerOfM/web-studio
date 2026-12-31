# Web Studio

A zero-always-on-server visual WYSIWYG & AI co-editor for GitHub-hosted static websites (Astro, Eleventy, Next.js, plain HTML). Hosted as a static SPA + lightweight Hono edge functions on **Cloudflare Pages + D1 (SQLite)**.

## Key Features

- **On-Page Visual Editing (`<10ms` live preview):** Click headings, paragraphs, rich HTML, Markdown sections, or images directly inside the live preview iframe to edit inline. Zero runtime cost (`0 bytes`) for normal visitors on the production website.
- **Structured Collections & Browser Image Compression:** Add, edit, or delete collection items (e.g., Teachers, Curriculum `.md` files, Calendar dates, Gallery photos). Client-uploaded photos are resized (`<= 1920px`) and compressed to WebP/JPEG via browser Canvas before touching Git.
- **In-Browser AI Co-Editor (Path 3A Edge Stream Pipe):** Runs an OpenAI-compatible tool-calling agent loop (`list_files`, `read_file`, `update_json_field`, `patch_file`, `write_file`, `delete_file`) directly against the browser's Draft Virtual File System, piped through a ~15-line Cloudflare Worker stream endpoint compatible with **Fireworks.ai**, **Vercel AI Gateway**, **OpenRouter**, or **Cloudflare AI Gateway**. Includes unified diff review and 1-click Undo per AI turn.
- **Conflict-Free Git Drafts & Publishing:** Uses a single `editor/draft` branch per site with atomic multi-file commits via GitHub's Git Data API (`git/trees` + `git/commits`) and clean squash-commits to `main` upon publishing.
- **Stateless Google OAuth + Role-Based Admin Panel (`/admin`):** Verifies Google OIDC ID Tokens via Web Crypto (`crypto.subtle`), stores authorized users and per-site permissions (`Draft Only` vs `Publisher`) in 3 tiny SQLite tables on Cloudflare D1.

---

## Local Development Quickstart

1. Copy `.dev.vars.example` to `.dev.vars` (optional — local dev works out of the box with `DEV_BYPASS_AUTH=true`):
   ```bash
   cp .dev.vars.example .dev.vars
   ```
2. Start the target website dev server in a separate terminal so the visual iframe can connect:
   ```bash
   cd ../escola-portguesa
   npm install && npm start
   ```
3. Install dependencies and start Web Studio:
   ```bash
   npm install
   npm run dev
   ```
4. Open `http://localhost:5173`. In local dev (`DEV_BYPASS_AUTH=true`), `Escola Portuguesa Vancouver` is automatically pre-seeded pointing at `../escola-portguesa` and `http://localhost:4321`.

---

## Production Deployment (Cloudflare Pages + D1)

1. **Create the D1 SQLite Database:**
   ```bash
   npx wrangler d1 create web-studio-db
   ```
   Paste the returned `database_id` into `wrangler.toml`, then apply the schema:
   ```bash
   npm run cf:migrate:remote
   ```

2. **Create a Private GitHub App:**
   - Go to **GitHub Settings → Developer settings → GitHub Apps → New GitHub App**.
   - Repository permissions: **Contents: Read and write**, **Metadata: Read-only**.
   - Generate a Private Key (`.pem`) and install the GitHub App on your client repositories (e.g. `escola-portguesa`).

3. **Create a Google OAuth 2.0 Web Client ID:**
   - In Google Cloud Console → **APIs & Services → Credentials**, create an **OAuth client ID (Web application)** and add `https://studio.greatby.design` (and `http://localhost:5173` for local dev) to **Authorized JavaScript origins**.

4. **Set Cloudflare Pages Secrets:**
   Configure these environment secrets in your Cloudflare Pages project dashboard (or via `wrangler pages secret put`):
   - `SESSION_SECRET`: 32+ random hex characters
   - `GOOGLE_CLIENT_ID`: `xxx.apps.googleusercontent.com`
   - `BOOTSTRAP_ADMIN_EMAIL`: your Google email (auto-granted Admin Panel access)
   - `GITHUB_APP_ID`: your GitHub App ID
   - `GITHUB_APP_PRIVATE_KEY`: contents of your GitHub App `.pem` file

   *(LLM provider, API key, and allowed models are configured directly in **Admin Console → AI Settings** and stored encrypted in D1.)*

5. **Deploy:**
   ```bash
   npm run cf:deploy
   ```

---

## Connecting a Website (Visual Bridge Snippet)

All bridge-loading logic lives centrally in [`public/bridge-loader.js`](./public/bridge-loader.js). Client websites (Astro, Next.js, Eleventy, plain HTML) only need this 1-line inline gate in `<head>` (0 network requests for regular visitors outside Web Studio):

```html
<!-- Web Studio visual bridge (zero cost for regular site visitors) -->
<script is:inline>if(window.self!==window.top){var s=document.createElement("script");s.src=(location.hostname==="localhost"||location.hostname==="127.0.0.1"?"http://localhost:5173":"https://studio.greatby.design")+"/bridge-loader.js";s.dataset.siteScript="/assets/js/web-studio-site.js";document.head.appendChild(s);}</script>
```

*(Omit `s.dataset.siteScript=...` if the site does not have a custom `web-studio-site.js`, and omit `is:inline` on non-Astro sites.)*

For a complete step-by-step agent guide on structuring JSON/Markdown data files, wiring `data-edit` / `data-show-if` / collection attributes, and authoring `.web-studio.json` for a new website, see [`docs/SITE_ONBOARDING_AGENT_GUIDE.md`](./docs/SITE_ONBOARDING_AGENT_GUIDE.md).
