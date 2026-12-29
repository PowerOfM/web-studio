import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type {
  SaveDraftRequest,
  SessionPayload,
  SiteRecord,
  SiteWithPermission,
} from "../shared/types";
import {
  signSessionJwt,
  verifyGoogleIdToken,
  verifySessionJwt,
} from "./crypto-jwt";
import {
  D1EditorDatabase,
  type D1DatabaseLike,
  type EditorDatabase,
} from "./db";
import { GitHubRepoProvider, type RepoProvider } from "./github";

export interface AppBindings {
  DB?: D1DatabaseLike;
  SESSION_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  BOOTSTRAP_ADMIN_EMAIL?: string;
  GITHUB_APP_ID?: string;
  GITHUB_APP_PRIVATE_KEY?: string;
  GITHUB_PAT?: string;
  LLM_BASE_URL?: string;
  LLM_API_KEY?: string;
  LLM_DEFAULT_MODEL?: string;
  LLM_ALLOWED_MODELS?: string;
  DEV_BYPASS_AUTH?: string;
}

export interface AppVariables {
  session: SessionPayload;
  db: EditorDatabase;
  repoProvider: (site: SiteRecord) => RepoProvider;
}

export interface CreateAppOptions {
  getDb?: (env: AppBindings) => EditorDatabase;
  getRepoProvider?: (site: SiteRecord, env: AppBindings) => RepoProvider;
}

const SESSION_COOKIE = "we_session";

function getSessionSecret(env: AppBindings): string {
  if (env.SESSION_SECRET && env.SESSION_SECRET.length >= 16) {
    return env.SESSION_SECRET;
  }
  if (env.DEV_BYPASS_AUTH === "true") {
    return "dev-only-local-session-secret-do-not-use-in-prod";
  }
  throw new Error("SESSION_SECRET environment variable must be configured");
}

function parseAllowedModels(env: AppBindings): {
  defaultModel: string;
  allowedModels: string[];
} {
  const defaultModel =
    env.LLM_DEFAULT_MODEL?.trim() ||
    "accounts/fireworks/models/deepseek-v3";
  const list = (env.LLM_ALLOWED_MODELS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (!list.includes(defaultModel)) {
    list.unshift(defaultModel);
  }
  return { defaultModel, allowedModels: list };
}

export function createApiApp(options?: CreateAppOptions) {
  const app = new Hono<{ Bindings: AppBindings; Variables: AppVariables }>().basePath(
    "/api"
  );

  // Inject DB and RepoProvider adapters per request
  app.use("*", async (c, next) => {
    const db = options?.getDb
      ? options.getDb(c.env)
      : c.env.DB
        ? new D1EditorDatabase(c.env.DB)
        : (() => {
            throw new Error("D1 Database binding (DB) is missing");
          })();

    if (c.env.BOOTSTRAP_ADMIN_EMAIL) {
      await db.ensureBootstrapAdmin(c.env.BOOTSTRAP_ADMIN_EMAIL);
    }

    c.set("db", db);
    c.set("repoProvider", (site: SiteRecord) =>
      options?.getRepoProvider
        ? options.getRepoProvider(site, c.env)
        : new GitHubRepoProvider(c.env)
    );
    await next();
  });

  // --- Public Auth Config & Login Endpoints ---

  app.get("/auth/config", (c) => {
    return c.json({
      googleClientId: c.env.GOOGLE_CLIENT_ID || "",
      devBypassEnabled: c.env.DEV_BYPASS_AUTH === "true",
    });
  });

  app.get("/auth/me", async (c) => {
    const token = getCookie(c, SESSION_COOKIE);
    if (!token) return c.json({ user: null });
    const session = await verifySessionJwt(token, getSessionSecret(c.env));
    if (!session) return c.json({ user: null });

    const db = c.get("db");
    const dbUser = await db.getUserByEmail(session.email);
    if (!dbUser) {
      deleteCookie(c, SESSION_COOKIE, { path: "/" });
      return c.json({ user: null });
    }
    return c.json({
      user: {
        id: dbUser.id,
        email: dbUser.email,
        name: dbUser.name,
        avatarUrl: dbUser.avatarUrl,
        isAdmin: dbUser.isAdmin,
      },
    });
  });

  app.post("/auth/google", async (c) => {
    try {
      const body = await c.req.json<{ credential?: string }>();
      if (!body.credential) {
        return c.json({ error: "Missing Google credential token" }, 400);
      }
      if (!c.env.GOOGLE_CLIENT_ID) {
        return c.json({ error: "GOOGLE_CLIENT_ID is not configured" }, 500);
      }

      const googleUser = await verifyGoogleIdToken(
        body.credential,
        c.env.GOOGLE_CLIENT_ID
      );

      const db = c.get("db");
      const allowedUser = await db.getUserByEmail(googleUser.email);
      if (!allowedUser) {
        return c.json(
          {
            error: `Account ${googleUser.email} is not authorized. Please ask the administrator to grant access.`,
          },
          403
        );
      }

      // Sync latest display name & Google avatar
      const updated = await db.upsertUser({
        id: allowedUser.id,
        email: allowedUser.email,
        name: googleUser.name || allowedUser.name,
        avatarUrl: googleUser.picture || allowedUser.avatarUrl,
      });

      const jwt = await signSessionJwt(
        {
          sub: updated.id,
          email: updated.email,
          name: updated.name,
          avatarUrl: updated.avatarUrl,
          isAdmin: updated.isAdmin,
        },
        getSessionSecret(c.env)
      );

      const isSecure = new URL(c.req.url).protocol === "https:";
      setCookie(c, SESSION_COOKIE, jwt, {
        httpOnly: true,
        secure: isSecure,
        sameSite: "Lax",
        path: "/",
        maxAge: 60 * 60 * 24 * 7,
      });

      return c.json({ user: updated });
    } catch (err: any) {
      return c.json({ error: err?.message || "Google sign-in failed" }, 401);
    }
  });

  // Strictly local development login helper (disabled in production)
  app.post("/auth/dev-login", async (c) => {
    if (c.env.DEV_BYPASS_AUTH !== "true") {
      return c.json({ error: "Dev login is disabled" }, 403);
    }
    const body = await c.req
      .json<{ email?: string }>()
      .catch((): { email?: string } => ({}));
    const db = c.get("db");
    const email = (
      body.email ||
      c.env.BOOTSTRAP_ADMIN_EMAIL ||
      "admin@localhost"
    )
      .trim()
      .toLowerCase();

    let user = await db.getUserByEmail(email);
    if (!user) {
      const allUsers = await db.listUsers();
      user = await db.upsertUser({
        email,
        name: email.split("@")[0],
        isAdmin: allUsers.length === 0,
      });
    }

    const jwt = await signSessionJwt(
      {
        sub: user.id,
        email: user.email,
        name: user.name,
        avatarUrl: user.avatarUrl,
        isAdmin: user.isAdmin,
      },
      getSessionSecret(c.env)
    );

    setCookie(c, SESSION_COOKIE, jwt, {
      httpOnly: true,
      secure: false,
      sameSite: "Lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 7,
    });

    return c.json({ user });
  });

  app.post("/auth/logout", (c) => {
    deleteCookie(c, SESSION_COOKIE, { path: "/" });
    return c.json({ ok: true });
  });

  // --- Protected Routes Middleware ---

  app.use("/sites/*", requireSession);
  app.use("/sites", requireSession);
  app.use("/admin/*", requireSession, requireAdmin);

  async function requireSession(c: any, next: () => Promise<void>) {
    const token = getCookie(c, SESSION_COOKIE);
    if (!token) return c.json({ error: "Authentication required" }, 401);
    const session = await verifySessionJwt(token, getSessionSecret(c.env));
    if (!session) return c.json({ error: "Invalid or expired session" }, 401);

    const db = c.get("db") as EditorDatabase;
    const liveUser = await db.getUserById(session.sub);
    if (!liveUser) return c.json({ error: "User access revoked" }, 403);

    c.set("session", {
      ...session,
      isAdmin: liveUser.isAdmin,
      email: liveUser.email,
      name: liveUser.name,
    });
    await next();
  }

  async function requireAdmin(c: any, next: () => Promise<void>) {
    const session = c.get("session") as SessionPayload;
    if (!session?.isAdmin) {
      return c.json({ error: "Administrator privileges required" }, 403);
    }
    await next();
  }

  // --- Client Site Routes ---

  app.get("/sites", async (c) => {
    const session = c.get("session");
    const db = c.get("db");
    const sites = await db.listSitesForUser(session.sub, session.isAdmin);
    return c.json({ sites });
  });

  async function resolveAuthorizedSite(
    c: any
  ): Promise<SiteWithPermission | Response> {
    const siteId = c.req.param("siteId");
    const session = c.get("session") as SessionPayload;
    const db = c.get("db") as EditorDatabase;
    const site = await db.getSiteForUser(siteId, session.sub, session.isAdmin);
    if (!site) {
      return c.json({ error: "Site not found or access denied" }, 404);
    }
    return site;
  }

  app.get("/sites/:siteId/workspace", async (c) => {
    const siteOrRes = await resolveAuthorizedSite(c);
    if (siteOrRes instanceof Response) return siteOrRes;

    try {
      const provider = c.get("repoProvider")(siteOrRes);
      const snapshot = await provider.loadWorkspace(siteOrRes);
      const llmConfig = parseAllowedModels(c.env);
      return c.json({
        site: siteOrRes,
        ...snapshot,
        llmConfig,
      });
    } catch (err: any) {
      return c.json(
        { error: err?.message || "Failed to load site workspace" },
        500
      );
    }
  });

  app.post("/sites/:siteId/save-draft", async (c) => {
    const siteOrRes = await resolveAuthorizedSite(c);
    if (siteOrRes instanceof Response) return siteOrRes;

    try {
      const req = await c.req.json<SaveDraftRequest>();
      const session = c.get("session");
      const provider = c.get("repoProvider")(siteOrRes);
      const branchStatus = await provider.saveDraft(siteOrRes, req, {
        name: session.name,
        email: session.email,
      });
      return c.json({ branchStatus });
    } catch (err: any) {
      return c.json({ error: err?.message || "Failed to save draft" }, 400);
    }
  });

  app.post("/sites/:siteId/publish", async (c) => {
    const siteOrRes = await resolveAuthorizedSite(c);
    if (siteOrRes instanceof Response) return siteOrRes;

    if (!siteOrRes.canPublish) {
      return c.json(
        { error: "Your account has draft-only permission on this site" },
        403
      );
    }

    try {
      const body = await c.req
        .json<{ message?: string }>()
        .catch((): { message?: string } => ({}));
      const session = c.get("session");
      const provider = c.get("repoProvider")(siteOrRes);
      const branchStatus = await provider.publishDraft(
        siteOrRes,
        body.message,
        {
          name: session.name,
          email: session.email,
        }
      );
      return c.json({ branchStatus });
    } catch (err: any) {
      return c.json({ error: err?.message || "Failed to publish draft" }, 400);
    }
  });

  app.post("/sites/:siteId/discard", async (c) => {
    const siteOrRes = await resolveAuthorizedSite(c);
    if (siteOrRes instanceof Response) return siteOrRes;

    try {
      const provider = c.get("repoProvider")(siteOrRes);
      const branchStatus = await provider.discardDraft(siteOrRes);
      return c.json({ branchStatus });
    } catch (err: any) {
      return c.json({ error: err?.message || "Failed to discard draft" }, 400);
    }
  });

  app.post("/sites/:siteId/sync", async (c) => {
    const siteOrRes = await resolveAuthorizedSite(c);
    if (siteOrRes instanceof Response) return siteOrRes;

    try {
      const session = c.get("session");
      const provider = c.get("repoProvider")(siteOrRes);
      const branchStatus = await provider.syncDraftWithProd(siteOrRes, {
        name: session.name,
        email: session.email,
      });
      return c.json({ branchStatus });
    } catch (err: any) {
      return c.json({ error: err?.message || "Failed to sync draft" }, 400);
    }
  });

  // --- Path 3A: Thin Edge SSE Stream Pipe to OpenAI-Compatible LLM Provider ---
  // Costs ~1-2ms active CPU time on Cloudflare Workers ($0 I/O stream wait).
  app.post("/sites/:siteId/ai/completions", async (c) => {
    const siteOrRes = await resolveAuthorizedSite(c);
    if (siteOrRes instanceof Response) return siteOrRes;

    const apiKey = c.env.LLM_API_KEY;
    const baseUrl = (
      c.env.LLM_BASE_URL || "https://api.fireworks.ai/inference/v1"
    ).replace(/\/+$/, "");

    if (!apiKey) {
      return c.json(
        {
          error:
            "LLM_API_KEY is not configured on the server. Add your Fireworks.ai, Vercel AI Gateway, or OpenRouter key to environment secrets.",
        },
        503
      );
    }

    const body = await c.req.json<Record<string, any>>();
    const { defaultModel, allowedModels } = parseAllowedModels(c.env);
    const requestedModel = String(body.model || defaultModel);
    const model = allowedModels.includes(requestedModel)
      ? requestedModel
      : defaultModel;

    const upstreamRes = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: body.messages ?? [],
        tools: body.tools,
        tool_choice: body.tool_choice,
        temperature: body.temperature ?? 0.2,
        max_tokens: Math.min(Number(body.max_tokens || 4096), 8192),
        stream: Boolean(body.stream),
      }),
    });

    return new Response(upstreamRes.body, {
      status: upstreamRes.status,
      headers: {
        "Content-Type":
          upstreamRes.headers.get("Content-Type") ||
          (body.stream ? "text/event-stream" : "application/json"),
        "Cache-Control": "no-cache",
      },
    });
  });

  // --- Admin Routes (/api/admin/*) ---

  app.get("/admin/overview", async (c) => {
    const db = c.get("db");
    const [users, sites, siteAccess] = await Promise.all([
      db.listUsers(),
      db.listSites(),
      db.listSiteAccess(),
    ]);
    return c.json({ users, sites, siteAccess });
  });

  app.post("/admin/users", async (c) => {
    const body = await c.req.json<{
      id?: string;
      email: string;
      name?: string;
      isAdmin?: boolean;
    }>();
    if (!body.email || !body.email.includes("@")) {
      return c.json({ error: "Valid email address is required" }, 400);
    }
    const db = c.get("db");
    const user = await db.upsertUser({
      id: body.id,
      email: body.email,
      name: body.name,
      isAdmin: body.isAdmin,
    });
    return c.json({ user });
  });

  app.delete("/admin/users/:userId", async (c) => {
    const userId = c.req.param("userId");
    const session = c.get("session");
    if (userId === session.sub) {
      return c.json({ error: "You cannot delete your own admin account" }, 400);
    }
    const db = c.get("db");
    await db.deleteUser(userId);
    return c.json({ ok: true });
  });

  app.post("/admin/sites", async (c) => {
    const body = await c.req.json<
      Partial<SiteRecord> & { name: string; slug: string }
    >();
    if (!body.name || !body.slug) {
      return c.json({ error: "Site name and slug are required" }, 400);
    }
    if (body.repoMode === "local" && c.env.DEV_BYPASS_AUTH !== "true") {
      return c.json(
        { error: "Local filesystem repo mode is only allowed in local dev" },
        400
      );
    }
    const db = c.get("db");
    const site = await db.upsertSite(body);
    return c.json({ site });
  });

  app.delete("/admin/sites/:siteId", async (c) => {
    const db = c.get("db");
    await db.deleteSite(c.req.param("siteId"));
    return c.json({ ok: true });
  });

  app.post("/admin/access", async (c) => {
    const body = await c.req.json<{
      userId: string;
      siteId: string;
      canPublish: boolean;
    }>();
    if (!body.userId || !body.siteId) {
      return c.json({ error: "userId and siteId are required" }, 400);
    }
    const db = c.get("db");
    await db.setSiteAccess(
      body.userId,
      body.siteId,
      body.canPublish !== false
    );
    return c.json({ ok: true });
  });

  app.delete("/admin/access/:siteId/:userId", async (c) => {
    const db = c.get("db");
    await db.removeSiteAccess(c.req.param("userId"), c.req.param("siteId"));
    return c.json({ ok: true });
  });

  return app;
}
