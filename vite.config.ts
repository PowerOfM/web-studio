import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type Plugin } from "vite";
import { createApiApp, type AppBindings } from "./src/server/app";
import { MemoryEditorDatabase, type MemoryDbState } from "./src/server/db";
import { GitHubRepoProvider } from "./src/server/github";
import { LocalFsRepoProvider } from "./src/server/local-git";

function parseDevVars(root: string): Record<string, string> {
  const devVarsPath = path.join(root, ".dev.vars");
  if (!fs.existsSync(devVarsPath)) return {};
  const lines = fs.readFileSync(devVarsPath, "utf-8").split(/\r?\n/);
  const out: Record<string, string> = {};
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

function localHonoDevPlugin(): Plugin {
  return {
    name: "web-editor-hono-dev",
    configureServer(server) {
      const root = server.config.root;
      const localDataFile = path.join(root, ".local-data", "db.json");

      let initialState: Partial<MemoryDbState> = {};
      if (fs.existsSync(localDataFile)) {
        try {
          initialState = JSON.parse(fs.readFileSync(localDataFile, "utf-8"));
        } catch {
          initialState = {};
        }
      }

      const devVars = {
        ...loadEnv("development", root, ""),
        ...parseDevVars(root),
      };

      const envBindings: AppBindings = {
        SESSION_SECRET:
          devVars.SESSION_SECRET ||
          "dev-only-local-session-secret-32-chars-minimum",
        GOOGLE_CLIENT_ID: devVars.GOOGLE_CLIENT_ID || "",
        BOOTSTRAP_ADMIN_EMAIL:
          devVars.BOOTSTRAP_ADMIN_EMAIL || "admin@localhost",
        GITHUB_APP_ID: devVars.GITHUB_APP_ID || "",
        GITHUB_APP_PRIVATE_KEY: devVars.GITHUB_APP_PRIVATE_KEY || "",
        GITHUB_PAT: devVars.GITHUB_PAT || "",
        LLM_BASE_URL:
          devVars.LLM_BASE_URL || "https://api.fireworks.ai/inference/v1",
        LLM_API_KEY: devVars.LLM_API_KEY || "",
        LLM_DEFAULT_MODEL:
          devVars.LLM_DEFAULT_MODEL ||
          "accounts/fireworks/models/deepseek-v3",
        LLM_ALLOWED_MODELS: devVars.LLM_ALLOWED_MODELS || "",
        DEV_BYPASS_AUTH: devVars.DEV_BYPASS_AUTH ?? "true",
      };

      const memDb = new MemoryEditorDatabase(initialState, async (state) => {
        await fsp.mkdir(path.dirname(localDataFile), { recursive: true });
        await fsp.writeFile(localDataFile, JSON.stringify(state, null, 2));
      });

      // Pre-seed Escola Portuguesa in local dev if database is empty
      memDb.listSites().then(async (sites) => {
        if (sites.length === 0) {
          await memDb.upsertSite({
            name: "Escola Portuguesa Vancouver",
            slug: "escola-portguesa",
            repoMode: "local",
            localPath: devVars.DEV_LOCAL_SITE_PATH || "../escola-portguesa",
            prodBranch: "main",
            draftBranch: "editor/draft",
            liveUrl: "https://escolaportuguesavancouver.ca",
            previewUrl:
              devVars.DEV_LOCAL_SITE_PREVIEW_URL || "http://localhost:4321",
          });
        }
      });

      const localProvider = new LocalFsRepoProvider(root);
      const apiApp = createApiApp({
        getDb: () => memDb,
        getRepoProvider: (site, env) =>
          site.repoMode === "local"
            ? localProvider
            : new GitHubRepoProvider(env),
      });

      // Also serve static assets from local repo (`/__local_assets/*`) when previewing without running astro dev
      server.middlewares.use(async (req, res, next) => {
        if (!req.url) return next();

        if (req.url.startsWith("/__local_assets/")) {
          const relAsset = decodeURIComponent(
            req.url.replace(/^\/__local_assets\//, "").split("?")[0]
          );
          const localSiteRoot = path.resolve(
            root,
            devVars.DEV_LOCAL_SITE_PATH || "../escola-portguesa",
            "public"
          );
          const assetFile = path.resolve(localSiteRoot, relAsset);
          if (
            assetFile.startsWith(localSiteRoot) &&
            fs.existsSync(assetFile) &&
            fs.statSync(assetFile).isFile()
          ) {
            const ext = path.extname(assetFile).toLowerCase();
            const mimeMap: Record<string, string> = {
              ".css": "text/css; charset=utf-8",
              ".js": "application/javascript; charset=utf-8",
              ".svg": "image/svg+xml",
              ".png": "image/png",
              ".jpg": "image/jpeg",
              ".jpeg": "image/jpeg",
              ".webp": "image/webp",
              ".ico": "image/x-icon",
            };
            res.setHeader(
              "Content-Type",
              mimeMap[ext] || "application/octet-stream"
            );
            fs.createReadStream(assetFile).pipe(res);
            return;
          }
        }

        if (!req.url.startsWith("/api/")) return next();

        const host = req.headers.host || "localhost:5173";
        const url = `http://${host}${req.url}`;
        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers)) {
          if (Array.isArray(v)) v.forEach((item) => headers.append(k, item));
          else if (v !== undefined) headers.set(k, v);
        }

        let body: Buffer | undefined;
        if (req.method !== "GET" && req.method !== "HEAD") {
          const chunks: Buffer[] = [];
          for await (const chunk of req) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          }
          body = Buffer.concat(chunks);
        }

        const webReq = new Request(url, {
          method: req.method,
          headers,
          body: body ? new Uint8Array(body) : undefined,
        });

        const webRes = await apiApp.fetch(webReq, envBindings);
        res.statusCode = webRes.status;
        webRes.headers.forEach((val, key) => {
          res.setHeader(key, val);
        });

        if (!webRes.body) {
          res.end();
          return;
        }
        const reader = webRes.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          res.write(Buffer.from(value));
        }
        res.end();
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), localHonoDevPlugin()],
  server: {
    port: 5173,
  },
});
