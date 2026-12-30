import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type {
  AiLogStatus,
  CreateAiSessionLogRequest,
  LlmModelConfig,
  LlmProviderPreset,
  LlmSettingsPublic,
  SaveDraftRequest,
  SaveLlmSettingsRequest,
  SessionPayload,
  SiteRecord,
  SiteWithPermission,
} from "../shared/types";
import {
  decryptSecret,
  encryptSecret,
  maskApiKey,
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

const SESSION_COOKIE = "ws_session";

function getSessionSecret(env: AppBindings): string {
  if (env.SESSION_SECRET && env.SESSION_SECRET.length >= 16) {
    return env.SESSION_SECRET;
  }
  if (env.DEV_BYPASS_AUTH === "true") {
    return "dev-only-local-session-secret-do-not-use-in-prod";
  }
  throw new Error("SESSION_SECRET environment variable must be configured");
}

const LLM_SETTINGS_KEY = "llm_config";

const DEFAULT_MODEL_CONTEXT_WINDOW_TOKENS = 128000;
const DEFAULT_MODEL_MAX_STEPS = 25;
const DEFAULT_MODEL_PRUNING_ENABLED = true;
const DEFAULT_MODEL_MAX_READ_FILE_CHARS = 24000;
const DEFAULT_MODEL_MAX_TOTAL_READ_CHARS_IN_TURN = 200000;

function clampInt(
  val: unknown,
  fallback: number,
  min: number,
  max: number
): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

function normalizeModelConfig(
  raw: Partial<LlmModelConfig> & { id: string }
): LlmModelConfig {
  const id = String(raw.id || "").trim();
  const label =
    typeof raw.label === "string" && raw.label.trim()
      ? raw.label.trim().slice(0, 80)
      : undefined;
  return {
    id,
    ...(label ? { label } : {}),
    contextWindowTokens: clampInt(
      raw.contextWindowTokens,
      DEFAULT_MODEL_CONTEXT_WINDOW_TOKENS,
      4096,
      2000000
    ),
    maxSteps: clampInt(raw.maxSteps, DEFAULT_MODEL_MAX_STEPS, 1, 100),
    pruningEnabled:
      typeof raw.pruningEnabled === "boolean"
        ? raw.pruningEnabled
        : DEFAULT_MODEL_PRUNING_ENABLED,
    maxReadFileChars: clampInt(
      raw.maxReadFileChars,
      DEFAULT_MODEL_MAX_READ_FILE_CHARS,
      1000,
      500000
    ),
    maxTotalReadCharsInTurn: clampInt(
      raw.maxTotalReadCharsInTurn,
      DEFAULT_MODEL_MAX_TOTAL_READ_CHARS_IN_TURN,
      4000,
      2000000
    ),
  };
}

function normalizeModelConfigsList(
  defaultModel: string,
  rawModelConfigs?: unknown,
  rawAllowedModels?: unknown
): LlmModelConfig[] {
  const result: LlmModelConfig[] = [];
  const seen = new Set<string>();

  if (Array.isArray(rawModelConfigs) && rawModelConfigs.length > 0) {
    for (const item of rawModelConfigs) {
      if (!item || typeof item !== "object") continue;
      const id = String((item as any).id || "").trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      result.push(normalizeModelConfig({ ...(item as any), id }));
    }
  } else if (Array.isArray(rawAllowedModels)) {
    for (const item of rawAllowedModels) {
      const id = String(item || "").trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      result.push(normalizeModelConfig({ id }));
    }
  }

  const cleanDefault = defaultModel.trim();
  if (cleanDefault && !seen.has(cleanDefault)) {
    result.unshift(normalizeModelConfig({ id: cleanDefault }));
  }

  return result;
}

interface StoredLlmConfig {
  providerPreset?: LlmProviderPreset;
  baseUrl?: string;
  encryptedApiKey?: string;
  apiKeyHint?: string;
  defaultModel?: string;
  allowedModels?: string[];
  modelConfigs?: LlmModelConfig[];
}

interface ResolvedLlmConfig {
  providerPreset: LlmProviderPreset;
  baseUrl: string;
  apiKey: string;
  apiKeyHint: string;
  defaultModel: string;
  allowedModels: string[];
  modelConfigs: LlmModelConfig[];
  source: "db" | "none";
}

function inferProviderPreset(baseUrl: string): LlmProviderPreset {
  const lower = baseUrl.toLowerCase();
  if (lower.includes("fireworks.ai")) return "fireworks";
  if (lower.includes("ai-gateway.vercel.sh")) return "vercel-ai-gateway";
  if (lower.includes("openrouter.ai")) return "openrouter";
  if (lower.includes("api.openai.com")) return "openai";
  return "custom";
}

async function resolveLlmRuntimeConfig(
  db: EditorDatabase,
  env: AppBindings
): Promise<ResolvedLlmConfig> {
  const rawStored = await db.getSetting(LLM_SETTINGS_KEY);
  let stored: StoredLlmConfig | null = null;
  if (rawStored) {
    try {
      stored = JSON.parse(rawStored) as StoredLlmConfig;
    } catch {
      stored = null;
    }
  }

  const baseUrl = (
    stored?.baseUrl?.trim() || "https://api.fireworks.ai/inference/v1"
  ).replace(/\/+$/, "");
  const providerPreset = stored?.providerPreset || inferProviderPreset(baseUrl);
  const defaultModel =
    stored?.defaultModel?.trim() || "accounts/fireworks/models/deepseek-v3";

  const modelConfigs = normalizeModelConfigsList(
    defaultModel,
    stored?.modelConfigs,
    stored?.allowedModels
  );
  const allowedModels = modelConfigs.map((m) => m.id);

  let apiKey = "";
  let apiKeyHint = "";
  let source: "db" | "none" = stored ? "db" : "none";

  if (stored?.encryptedApiKey) {
    try {
      apiKey = await decryptSecret(
        stored.encryptedApiKey,
        getSessionSecret(env)
      );
      apiKeyHint = stored.apiKeyHint || maskApiKey(apiKey);
      source = "db";
    } catch {
      // If SESSION_SECRET rotated and decryption fails, treat key as unset until re-saved
    }
  }

  return {
    providerPreset,
    baseUrl,
    apiKey,
    apiKeyHint,
    defaultModel,
    allowedModels,
    modelConfigs,
    source,
  };
}

function toPublicLlmSettings(cfg: ResolvedLlmConfig): LlmSettingsPublic {
  return {
    providerPreset: cfg.providerPreset,
    baseUrl: cfg.baseUrl,
    defaultModel: cfg.defaultModel,
    allowedModels: cfg.allowedModels,
    modelConfigs: cfg.modelConfigs,
    hasApiKey: Boolean(cfg.apiKey),
    apiKeyHint: cfg.apiKeyHint,
    source: cfg.source,
  };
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
      const llmCfg = await resolveLlmRuntimeConfig(c.get("db"), c.env);
      return c.json({
        site: siteOrRes,
        ...snapshot,
        llmConfig: {
          defaultModel: llmCfg.defaultModel,
          allowedModels: llmCfg.allowedModels,
          modelConfigs: llmCfg.modelConfigs,
        },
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

    const llmCfg = await resolveLlmRuntimeConfig(c.get("db"), c.env);
    if (!llmCfg.apiKey) {
      return c.json(
        {
          error:
            "LLM API key is not configured. Open Admin Console → AI Settings to add your provider and API key.",
        },
        503
      );
    }

    const body = await c.req.json<Record<string, any>>();
    const requestedModel = String(body.model || llmCfg.defaultModel);
    const model = llmCfg.allowedModels.includes(requestedModel)
      ? requestedModel
      : llmCfg.defaultModel;

    const upstreamRes = await fetch(`${llmCfg.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${llmCfg.apiKey}`,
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

    if (!upstreamRes.ok) {
      const errText = await upstreamRes.text();
      let upstreamMsg = errText;
      try {
        const parsed = JSON.parse(errText);
        upstreamMsg =
          parsed?.error?.message || parsed?.error || parsed?.message || errText;
      } catch {
        // keep raw text
      }
      return c.json(
        {
          error: `[${model}] ${upstreamMsg}`,
        },
        upstreamRes.status as any
      );
    }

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

  // Record an AI Assistant session turn (tool trace, timing, stuck/error diagnostics)
  app.post("/sites/:siteId/ai/logs", async (c) => {
    const siteOrRes = await resolveAuthorizedSite(c);
    if (siteOrRes instanceof Response) return siteOrRes;

    try {
      const body = await c.req.json<CreateAiSessionLogRequest>();
      const session = c.get("session");
      const db = c.get("db");
      const log = await db.insertAiSessionLog({
        siteId: siteOrRes.id,
        siteName: siteOrRes.name,
        userId: session.sub,
        userEmail: session.email,
        model: String(body.model || "").slice(0, 180),
        pagePath: String(body.pagePath || "/").slice(0, 200),
        prompt: String(body.prompt || "").slice(0, 4000),
        status: body.status || "completed",
        stepsCount: Number(body.stepsCount || 0),
        toolCallsCount: Number(body.toolCallsCount || 0),
        promptTokens: Number(body.promptTokens || 0),
        completionTokens: Number(body.completionTokens || 0),
        durationMs: Number(body.durationMs || 0),
        modifiedPaths: Array.isArray(body.modifiedPaths)
          ? body.modifiedPaths.slice(0, 100)
          : [],
        replyPreview: String(body.replyPreview || "").slice(0, 1500),
        errorMessage: String(body.errorMessage || "").slice(0, 1000),
        events: Array.isArray(body.events) ? body.events.slice(0, 200) : [],
      });
      return c.json({ id: log.id });
    } catch (err: any) {
      return c.json({ error: err?.message || "Failed to store AI log" }, 400);
    }
  });

  // --- Admin Routes (/api/admin/*) ---

  app.get("/admin/overview", async (c) => {
    const db = c.get("db");
    const [users, sites, siteAccess, llmCfg] = await Promise.all([
      db.listUsers(),
      db.listSites(),
      db.listSiteAccess(),
      resolveLlmRuntimeConfig(db, c.env),
    ]);
    return c.json({
      users,
      sites,
      siteAccess,
      llmSettings: toPublicLlmSettings(llmCfg),
    });
  });

  app.post("/admin/llm-settings", async (c) => {
    const body = await c.req.json<SaveLlmSettingsRequest>();
    const baseUrl = String(body.baseUrl || "").trim().replace(/\/+$/, "");
    const defaultModel = String(body.defaultModel || "").trim();

    if (!baseUrl || !/^https?:\/\/.+/.test(baseUrl)) {
      return c.json(
        { error: "A valid provider Base URL (https://...) is required" },
        400
      );
    }
    if (!defaultModel) {
      return c.json({ error: "Default model ID is required" }, 400);
    }

    const db = c.get("db");
    const prevRaw = await db.getSetting(LLM_SETTINGS_KEY);
    let prev: StoredLlmConfig = {};
    if (prevRaw) {
      try {
        prev = JSON.parse(prevRaw);
      } catch {
        prev = {};
      }
    }

    const modelConfigs = normalizeModelConfigsList(
      defaultModel,
      body.modelConfigs,
      body.allowedModels
    );
    const allowedModels = modelConfigs.map((m) => m.id);

    let encryptedApiKey = prev.encryptedApiKey;
    let apiKeyHint = prev.apiKeyHint;

    if (body.clearApiKey) {
      encryptedApiKey = undefined;
      apiKeyHint = undefined;
    } else if (body.apiKey && body.apiKey.trim()) {
      const cleanKey = body.apiKey.trim();
      encryptedApiKey = await encryptSecret(cleanKey, getSessionSecret(c.env));
      apiKeyHint = maskApiKey(cleanKey);
    }

    const nextStored: StoredLlmConfig = {
      providerPreset: body.providerPreset || inferProviderPreset(baseUrl),
      baseUrl,
      encryptedApiKey,
      apiKeyHint,
      defaultModel,
      allowedModels,
      modelConfigs,
    };

    await db.setSetting(LLM_SETTINGS_KEY, JSON.stringify(nextStored));
    const resolved = await resolveLlmRuntimeConfig(db, c.env);
    return c.json({ llmSettings: toPublicLlmSettings(resolved) });
  });

  app.post("/admin/llm-settings/test", async (c) => {
    const body = await c.req
      .json<Partial<SaveLlmSettingsRequest>>()
      .catch((): Partial<SaveLlmSettingsRequest> => ({}));
    const saved = await resolveLlmRuntimeConfig(c.get("db"), c.env);

    const baseUrl = (body.baseUrl?.trim() || saved.baseUrl).replace(/\/+$/, "");
    const model = body.defaultModel?.trim() || saved.defaultModel;
    const apiKey = body.apiKey?.trim() || saved.apiKey;

    if (!baseUrl || !model) {
      return c.json(
        { ok: false, error: "Provider Base URL and Default Model are required" },
        400
      );
    }
    if (!apiKey) {
      return c.json(
        { ok: false, error: "No API key provided or saved yet" },
        400
      );
    }

    const started = Date.now();
    try {
      const upstream = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages: [{ role: "user", content: "Reply with the word OK." }],
          max_tokens: 16,
          temperature: 0,
          stream: false,
        }),
      });
      const latencyMs = Date.now() - started;
      const text = await upstream.text();
      let parsed: any = null;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        parsed = null;
      }

      if (!upstream.ok) {
        const msg =
          parsed?.error?.message ||
          parsed?.error ||
          parsed?.message ||
          text.slice(0, 220) ||
          `HTTP ${upstream.status}`;
        return c.json({ ok: false, latencyMs, error: String(msg) });
      }

      const reply = String(
        parsed?.choices?.[0]?.message?.content ?? "Connected"
      ).trim();
      return c.json({ ok: true, model, latencyMs, reply });
    } catch (err: any) {
      return c.json({
        ok: false,
        latencyMs: Date.now() - started,
        error: err?.message || "Network error contacting LLM provider",
      });
    }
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

  app.get("/admin/ai-logs", async (c) => {
    const db = c.get("db");
    const siteId = c.req.query("siteId") || undefined;
    const status = (c.req.query("status") || undefined) as
      | AiLogStatus
      | undefined;
    const limit = Number(c.req.query("limit") || "100");
    const logs = await db.listAiSessionLogs({ siteId, status, limit });
    return c.json({ logs });
  });

  app.delete("/admin/ai-logs", async (c) => {
    const db = c.get("db");
    await db.clearAiSessionLogs();
    return c.json({ ok: true });
  });

  return app;
}
