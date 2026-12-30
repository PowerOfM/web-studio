import type {
  AiLogEvent,
  AiLogStatus,
  AiSessionLogRecord,
  SiteAccessRecord,
  SiteRecord,
  SiteWithPermission,
  UserRecord,
} from "../shared/types";

export interface EditorDatabase {
  ensureBootstrapAdmin(email: string): Promise<void>;
  getUserByEmail(email: string): Promise<UserRecord | null>;
  getUserById(id: string): Promise<UserRecord | null>;
  listUsers(): Promise<UserRecord[]>;
  upsertUser(input: {
    id?: string;
    email: string;
    name?: string;
    avatarUrl?: string;
    isAdmin?: boolean;
  }): Promise<UserRecord>;
  deleteUser(id: string): Promise<void>;

  listSites(): Promise<SiteRecord[]>;
  listSitesForUser(userId: string, isAdmin: boolean): Promise<SiteWithPermission[]>;
  getSiteById(siteId: string): Promise<SiteRecord | null>;
  getSiteForUser(
    siteId: string,
    userId: string,
    isAdmin: boolean
  ): Promise<SiteWithPermission | null>;
  upsertSite(
    input: Partial<SiteRecord> & { name: string; slug: string }
  ): Promise<SiteRecord>;
  deleteSite(siteId: string): Promise<void>;

  listSiteAccess(siteId?: string): Promise<SiteAccessRecord[]>;
  setSiteAccess(
    userId: string,
    siteId: string,
    canPublish: boolean
  ): Promise<void>;
  removeSiteAccess(userId: string, siteId: string): Promise<void>;

  getSetting(key: string): Promise<string | null>;
  setSetting(key: string, value: string): Promise<void>;
  deleteSetting(key: string): Promise<void>;

  insertAiSessionLog(
    input: Omit<AiSessionLogRecord, "id" | "createdAt">
  ): Promise<AiSessionLogRecord>;
  listAiSessionLogs(options?: {
    siteId?: string;
    status?: AiLogStatus;
    limit?: number;
  }): Promise<AiSessionLogRecord[]>;
  clearAiSessionLogs(): Promise<void>;
}

function mapUserRow(row: any): UserRecord {
  return {
    id: String(row.id),
    email: String(row.email).toLowerCase(),
    name: String(row.name ?? ""),
    avatarUrl: String(row.avatar_url ?? ""),
    isAdmin: Boolean(row.is_admin),
    createdAt: String(row.created_at ?? ""),
  };
}

function mapSiteRow(row: any): SiteRecord {
  return {
    id: String(row.id),
    name: String(row.name),
    slug: String(row.slug),
    repoMode: row.repo_mode === "local" ? "local" : "github",
    githubOwner: String(row.github_owner ?? ""),
    githubRepo: String(row.github_repo ?? ""),
    githubInstallationId: String(row.github_installation_id ?? ""),
    prodBranch: String(row.prod_branch || "main"),
    draftBranch: String(row.draft_branch || "editor/draft"),
    liveUrl: String(row.live_url ?? ""),
    previewUrl: String(row.preview_url ?? ""),
    localPath: String(row.local_path ?? ""),
    createdAt: String(row.created_at ?? ""),
  };
}

function mapAiLogRow(row: any): AiSessionLogRecord {
  let modifiedPaths: string[] = [];
  let events: AiLogEvent[] = [];
  try {
    modifiedPaths = JSON.parse(String(row.modified_paths || "[]"));
  } catch {
    modifiedPaths = [];
  }
  try {
    events = JSON.parse(String(row.events_json || "[]"));
  } catch {
    events = [];
  }
  return {
    id: String(row.id),
    siteId: String(row.site_id),
    siteName: String(row.site_name ?? ""),
    userId: String(row.user_id),
    userEmail: String(row.user_email ?? ""),
    model: String(row.model ?? ""),
    pagePath: String(row.page_path ?? "/"),
    prompt: String(row.prompt ?? ""),
    status: (row.status || "completed") as AiLogStatus,
    stepsCount: Number(row.steps_count ?? 0),
    toolCallsCount: Number(row.tool_calls_count ?? 0),
    promptTokens: Number(row.prompt_tokens ?? 0),
    completionTokens: Number(row.completion_tokens ?? 0),
    durationMs: Number(row.duration_ms ?? 0),
    modifiedPaths,
    replyPreview: String(row.reply_preview ?? ""),
    errorMessage: String(row.error_message ?? ""),
    events,
    createdAt: String(row.created_at ?? ""),
  };
}

export interface D1PreparedStatementLike {
  bind(...values: any[]): D1PreparedStatementLike;
  first<T = Record<string, any>>(): Promise<T | null>;
  all<T = Record<string, any>>(): Promise<{ results?: T[] }>;
  run(): Promise<unknown>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
}

/**
 * Cloudflare D1 Database Adapter (Production & Wrangler Pages Dev)
 */
export class D1EditorDatabase implements EditorDatabase {
  constructor(private db: D1DatabaseLike) {}

  async ensureBootstrapAdmin(email: string): Promise<void> {
    if (!email) return;
    const clean = email.trim().toLowerCase();
    const existing = await this.getUserByEmail(clean);
    if (!existing) {
      await this.upsertUser({
        email: clean,
        name: clean.split("@")[0],
        isAdmin: true,
      });
    } else if (!existing.isAdmin) {
      await this.db
        .prepare("UPDATE users SET is_admin = 1 WHERE id = ?")
        .bind(existing.id)
        .run();
    }
  }

  async getUserByEmail(email: string): Promise<UserRecord | null> {
    const row = await this.db
      .prepare("SELECT * FROM users WHERE lower(email) = lower(?) LIMIT 1")
      .bind(email.trim())
      .first();
    return row ? mapUserRow(row) : null;
  }

  async getUserById(id: string): Promise<UserRecord | null> {
    const row = await this.db
      .prepare("SELECT * FROM users WHERE id = ? LIMIT 1")
      .bind(id)
      .first();
    return row ? mapUserRow(row) : null;
  }

  async listUsers(): Promise<UserRecord[]> {
    const res = await this.db
      .prepare("SELECT * FROM users ORDER BY is_admin DESC, email ASC")
      .all();
    return (res.results ?? []).map(mapUserRow);
  }

  async upsertUser(input: {
    id?: string;
    email: string;
    name?: string;
    avatarUrl?: string;
    isAdmin?: boolean;
  }): Promise<UserRecord> {
    const cleanEmail = input.email.trim().toLowerCase();
    const existing = input.id
      ? await this.getUserById(input.id)
      : await this.getUserByEmail(cleanEmail);

    if (existing) {
      const name = input.name ?? existing.name;
      const avatarUrl = input.avatarUrl ?? existing.avatarUrl;
      const isAdmin =
        input.isAdmin !== undefined ? input.isAdmin : existing.isAdmin;
      await this.db
        .prepare(
          "UPDATE users SET email = ?, name = ?, avatar_url = ?, is_admin = ? WHERE id = ?"
        )
        .bind(cleanEmail, name, avatarUrl, isAdmin ? 1 : 0, existing.id)
        .run();
      return (await this.getUserById(existing.id))!;
    }

    const id = input.id || crypto.randomUUID();
    await this.db
      .prepare(
        "INSERT INTO users (id, email, name, avatar_url, is_admin) VALUES (?, ?, ?, ?, ?)"
      )
      .bind(
        id,
        cleanEmail,
        input.name ?? cleanEmail.split("@")[0],
        input.avatarUrl ?? "",
        input.isAdmin ? 1 : 0
      )
      .run();
    return (await this.getUserById(id))!;
  }

  async deleteUser(id: string): Promise<void> {
    await this.db.prepare("DELETE FROM site_access WHERE user_id = ?").bind(id).run();
    await this.db.prepare("DELETE FROM users WHERE id = ?").bind(id).run();
  }

  async listSites(): Promise<SiteRecord[]> {
    const res = await this.db
      .prepare("SELECT * FROM sites ORDER BY name ASC")
      .all();
    return (res.results ?? []).map(mapSiteRow);
  }

  async listSitesForUser(
    userId: string,
    isAdmin: boolean
  ): Promise<SiteWithPermission[]> {
    if (isAdmin) {
      const sites = await this.listSites();
      return sites.map((s) => ({ ...s, canPublish: true }));
    }
    const res = await this.db
      .prepare(
        `SELECT s.*, sa.can_publish
         FROM sites s
         INNER JOIN site_access sa ON sa.site_id = s.id
         WHERE sa.user_id = ?
         ORDER BY s.name ASC`
      )
      .bind(userId)
      .all();
    return (res.results ?? []).map((row: any) => ({
      ...mapSiteRow(row),
      canPublish: Boolean(row.can_publish),
    }));
  }

  async getSiteById(siteId: string): Promise<SiteRecord | null> {
    const row = await this.db
      .prepare("SELECT * FROM sites WHERE id = ? OR slug = ? LIMIT 1")
      .bind(siteId, siteId)
      .first();
    return row ? mapSiteRow(row) : null;
  }

  async getSiteForUser(
    siteId: string,
    userId: string,
    isAdmin: boolean
  ): Promise<SiteWithPermission | null> {
    const site = await this.getSiteById(siteId);
    if (!site) return null;
    if (isAdmin) return { ...site, canPublish: true };

    const access = await this.db
      .prepare(
        "SELECT can_publish FROM site_access WHERE user_id = ? AND site_id = ? LIMIT 1"
      )
      .bind(userId, site.id)
      .first<{ can_publish: number }>();
    if (!access) return null;
    return { ...site, canPublish: Boolean(access.can_publish) };
  }

  async upsertSite(
    input: Partial<SiteRecord> & { name: string; slug: string }
  ): Promise<SiteRecord> {
    const existing = input.id ? await this.getSiteById(input.id) : null;
    const id = existing?.id || input.id || crypto.randomUUID();
    const repoMode = input.repoMode ?? existing?.repoMode ?? "github";
    const githubOwner = input.githubOwner ?? existing?.githubOwner ?? "";
    const githubRepo = input.githubRepo ?? existing?.githubRepo ?? "";
    const githubInstallationId =
      input.githubInstallationId ?? existing?.githubInstallationId ?? "";
    const prodBranch = input.prodBranch || existing?.prodBranch || "main";
    const draftBranch =
      input.draftBranch || existing?.draftBranch || "editor/draft";
    const liveUrl = input.liveUrl ?? existing?.liveUrl ?? "";
    const previewUrl = input.previewUrl ?? existing?.previewUrl ?? "";
    const localPath = input.localPath ?? existing?.localPath ?? "";

    if (existing) {
      await this.db
        .prepare(
          `UPDATE sites SET
            name = ?, slug = ?, repo_mode = ?, github_owner = ?, github_repo = ?,
            github_installation_id = ?, prod_branch = ?, draft_branch = ?,
            live_url = ?, preview_url = ?, local_path = ?
           WHERE id = ?`
        )
        .bind(
          input.name,
          input.slug,
          repoMode,
          githubOwner,
          githubRepo,
          githubInstallationId,
          prodBranch,
          draftBranch,
          liveUrl,
          previewUrl,
          localPath,
          id
        )
        .run();
    } else {
      await this.db
        .prepare(
          `INSERT INTO sites (
            id, name, slug, repo_mode, github_owner, github_repo,
            github_installation_id, prod_branch, draft_branch,
            live_url, preview_url, local_path
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          id,
          input.name,
          input.slug,
          repoMode,
          githubOwner,
          githubRepo,
          githubInstallationId,
          prodBranch,
          draftBranch,
          liveUrl,
          previewUrl,
          localPath
        )
        .run();
    }
    return (await this.getSiteById(id))!;
  }

  async deleteSite(siteId: string): Promise<void> {
    await this.db
      .prepare("DELETE FROM site_access WHERE site_id = ?")
      .bind(siteId)
      .run();
    await this.db.prepare("DELETE FROM sites WHERE id = ?").bind(siteId).run();
  }

  async listSiteAccess(siteId?: string): Promise<SiteAccessRecord[]> {
    const res = siteId
      ? await this.db
          .prepare("SELECT * FROM site_access WHERE site_id = ?")
          .bind(siteId)
          .all()
      : await this.db.prepare("SELECT * FROM site_access").all();
    return (res.results ?? []).map((r: any) => ({
      userId: String(r.user_id),
      siteId: String(r.site_id),
      canPublish: Boolean(r.can_publish),
      createdAt: String(r.created_at ?? ""),
    }));
  }

  async setSiteAccess(
    userId: string,
    siteId: string,
    canPublish: boolean
  ): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO site_access (user_id, site_id, can_publish)
         VALUES (?, ?, ?)
         ON CONFLICT(user_id, site_id) DO UPDATE SET can_publish = excluded.can_publish`
      )
      .bind(userId, siteId, canPublish ? 1 : 0)
      .run();
  }

  async removeSiteAccess(userId: string, siteId: string): Promise<void> {
    await this.db
      .prepare("DELETE FROM site_access WHERE user_id = ? AND site_id = ?")
      .bind(userId, siteId)
      .run();
  }

  private async ensureSettingsTable(): Promise<void> {
    await this.db
      .prepare(
        "CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT (datetime('now')))"
      )
      .run();
  }

  async getSetting(key: string): Promise<string | null> {
    try {
      const row = await this.db
        .prepare("SELECT value FROM app_settings WHERE key = ? LIMIT 1")
        .bind(key)
        .first<{ value: string }>();
      return row ? String(row.value) : null;
    } catch {
      return null;
    }
  }

  async setSetting(key: string, value: string): Promise<void> {
    await this.ensureSettingsTable();
    await this.db
      .prepare(
        `INSERT INTO app_settings (key, value, updated_at)
         VALUES (?, ?, datetime('now'))
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
      )
      .bind(key, value)
      .run();
  }

  async deleteSetting(key: string): Promise<void> {
    try {
      await this.db
        .prepare("DELETE FROM app_settings WHERE key = ?")
        .bind(key)
        .run();
    } catch {
      // table may not exist yet
    }
  }

  private async ensureAiLogsTable(): Promise<void> {
    await this.db
      .prepare(
        `CREATE TABLE IF NOT EXISTS ai_session_logs (
          id TEXT PRIMARY KEY,
          site_id TEXT NOT NULL,
          site_name TEXT NOT NULL DEFAULT '',
          user_id TEXT NOT NULL,
          user_email TEXT NOT NULL DEFAULT '',
          model TEXT NOT NULL DEFAULT '',
          page_path TEXT NOT NULL DEFAULT '/',
          prompt TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'completed',
          steps_count INTEGER NOT NULL DEFAULT 0,
          tool_calls_count INTEGER NOT NULL DEFAULT 0,
          prompt_tokens INTEGER NOT NULL DEFAULT 0,
          completion_tokens INTEGER NOT NULL DEFAULT 0,
          duration_ms INTEGER NOT NULL DEFAULT 0,
          modified_paths TEXT NOT NULL DEFAULT '[]',
          reply_preview TEXT NOT NULL DEFAULT '',
          error_message TEXT NOT NULL DEFAULT '',
          events_json TEXT NOT NULL DEFAULT '[]',
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        )`
      )
      .run();
  }

  async insertAiSessionLog(
    input: Omit<AiSessionLogRecord, "id" | "createdAt">
  ): Promise<AiSessionLogRecord> {
    await this.ensureAiLogsTable();
    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    await this.db
      .prepare(
        `INSERT INTO ai_session_logs (
          id, site_id, site_name, user_id, user_email, model, page_path,
          prompt, status, steps_count, tool_calls_count, prompt_tokens,
          completion_tokens, duration_ms, modified_paths, reply_preview,
          error_message, events_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        id,
        input.siteId,
        input.siteName,
        input.userId,
        input.userEmail,
        input.model,
        input.pagePath,
        input.prompt,
        input.status,
        input.stepsCount,
        input.toolCallsCount,
        input.promptTokens,
        input.completionTokens,
        input.durationMs,
        JSON.stringify(input.modifiedPaths ?? []),
        input.replyPreview ?? "",
        input.errorMessage ?? "",
        JSON.stringify(input.events ?? []),
        createdAt
      )
      .run();
    return { id, createdAt, ...input };
  }

  async listAiSessionLogs(options?: {
    siteId?: string;
    status?: AiLogStatus;
    limit?: number;
  }): Promise<AiSessionLogRecord[]> {
    try {
      const limit = Math.min(Math.max(options?.limit ?? 100, 1), 200);
      const clauses: string[] = [];
      const bindings: any[] = [];
      if (options?.siteId) {
        clauses.push("site_id = ?");
        bindings.push(options.siteId);
      }
      if (options?.status) {
        clauses.push("status = ?");
        bindings.push(options.status);
      }
      const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
      const res = await this.db
        .prepare(
          `SELECT * FROM ai_session_logs ${where} ORDER BY created_at DESC LIMIT ?`
        )
        .bind(...bindings, limit)
        .all();
      return (res.results ?? []).map(mapAiLogRow);
    } catch {
      return [];
    }
  }

  async clearAiSessionLogs(): Promise<void> {
    try {
      await this.db.prepare("DELETE FROM ai_session_logs").run();
    } catch {
      // table may not exist yet
    }
  }
}

/**
 * In-Memory / JSON-persisted Database Adapter for zero-setup local dev & unit tests
 */
export interface MemoryDbState {
  users: UserRecord[];
  sites: SiteRecord[];
  siteAccess: SiteAccessRecord[];
  settings: Record<string, string>;
  aiLogs: AiSessionLogRecord[];
}

export class MemoryEditorDatabase implements EditorDatabase {
  private state: MemoryDbState;
  private onPersist?: (state: MemoryDbState) => Promise<void> | void;

  constructor(
    initial?: Partial<MemoryDbState>,
    onPersist?: (state: MemoryDbState) => Promise<void> | void
  ) {
    this.state = {
      users: initial?.users ?? [],
      sites: initial?.sites ?? [],
      siteAccess: initial?.siteAccess ?? [],
      settings: initial?.settings ?? {},
      aiLogs: initial?.aiLogs ?? [],
    };
    this.onPersist = onPersist;
  }

  private async save() {
    if (this.onPersist) await this.onPersist(this.state);
  }

  async ensureBootstrapAdmin(email: string): Promise<void> {
    if (!email) return;
    const clean = email.trim().toLowerCase();
    const existing = await this.getUserByEmail(clean);
    if (!existing) {
      await this.upsertUser({
        email: clean,
        name: clean.split("@")[0],
        isAdmin: true,
      });
    } else if (!existing.isAdmin) {
      existing.isAdmin = true;
      await this.save();
    }
  }

  async getUserByEmail(email: string): Promise<UserRecord | null> {
    const clean = email.trim().toLowerCase();
    return this.state.users.find((u) => u.email === clean) ?? null;
  }

  async getUserById(id: string): Promise<UserRecord | null> {
    return this.state.users.find((u) => u.id === id) ?? null;
  }

  async listUsers(): Promise<UserRecord[]> {
    return [...this.state.users].sort(
      (a, b) => Number(b.isAdmin) - Number(a.isAdmin) || a.email.localeCompare(b.email)
    );
  }

  async upsertUser(input: {
    id?: string;
    email: string;
    name?: string;
    avatarUrl?: string;
    isAdmin?: boolean;
  }): Promise<UserRecord> {
    const clean = input.email.trim().toLowerCase();
    const existing = input.id
      ? await this.getUserById(input.id)
      : await this.getUserByEmail(clean);
    if (existing) {
      existing.email = clean;
      if (input.name !== undefined) existing.name = input.name;
      if (input.avatarUrl !== undefined) existing.avatarUrl = input.avatarUrl;
      if (input.isAdmin !== undefined) existing.isAdmin = input.isAdmin;
      await this.save();
      return existing;
    }
    const created: UserRecord = {
      id: input.id || crypto.randomUUID(),
      email: clean,
      name: input.name ?? clean.split("@")[0],
      avatarUrl: input.avatarUrl ?? "",
      isAdmin: Boolean(input.isAdmin),
      createdAt: new Date().toISOString(),
    };
    this.state.users.push(created);
    await this.save();
    return created;
  }

  async deleteUser(id: string): Promise<void> {
    this.state.users = this.state.users.filter((u) => u.id !== id);
    this.state.siteAccess = this.state.siteAccess.filter((a) => a.userId !== id);
    await this.save();
  }

  async listSites(): Promise<SiteRecord[]> {
    return [...this.state.sites].sort((a, b) => a.name.localeCompare(b.name));
  }

  async listSitesForUser(
    userId: string,
    isAdmin: boolean
  ): Promise<SiteWithPermission[]> {
    if (isAdmin) {
      return (await this.listSites()).map((s) => ({ ...s, canPublish: true }));
    }
    const allowed = new Map(
      this.state.siteAccess
        .filter((a) => a.userId === userId)
        .map((a) => [a.siteId, a.canPublish])
    );
    return (await this.listSites())
      .filter((s) => allowed.has(s.id))
      .map((s) => ({ ...s, canPublish: Boolean(allowed.get(s.id)) }));
  }

  async getSiteById(siteId: string): Promise<SiteRecord | null> {
    return (
      this.state.sites.find((s) => s.id === siteId || s.slug === siteId) ?? null
    );
  }

  async getSiteForUser(
    siteId: string,
    userId: string,
    isAdmin: boolean
  ): Promise<SiteWithPermission | null> {
    const site = await this.getSiteById(siteId);
    if (!site) return null;
    if (isAdmin) return { ...site, canPublish: true };
    const acc = this.state.siteAccess.find(
      (a) => a.userId === userId && a.siteId === site.id
    );
    if (!acc) return null;
    return { ...site, canPublish: acc.canPublish };
  }

  async upsertSite(
    input: Partial<SiteRecord> & { name: string; slug: string }
  ): Promise<SiteRecord> {
    const existing = input.id ? await this.getSiteById(input.id) : null;
    if (existing) {
      Object.assign(existing, {
        ...input,
        id: existing.id,
        prodBranch: input.prodBranch || existing.prodBranch || "main",
        draftBranch: input.draftBranch || existing.draftBranch || "editor/draft",
      });
      await this.save();
      return existing;
    }
    const created: SiteRecord = {
      id: input.id || crypto.randomUUID(),
      name: input.name,
      slug: input.slug,
      repoMode: input.repoMode ?? "github",
      githubOwner: input.githubOwner ?? "",
      githubRepo: input.githubRepo ?? "",
      githubInstallationId: input.githubInstallationId ?? "",
      prodBranch: input.prodBranch || "main",
      draftBranch: input.draftBranch || "editor/draft",
      liveUrl: input.liveUrl ?? "",
      previewUrl: input.previewUrl ?? "",
      localPath: input.localPath ?? "",
      createdAt: new Date().toISOString(),
    };
    this.state.sites.push(created);
    await this.save();
    return created;
  }

  async deleteSite(siteId: string): Promise<void> {
    this.state.sites = this.state.sites.filter((s) => s.id !== siteId);
    this.state.siteAccess = this.state.siteAccess.filter(
      (a) => a.siteId !== siteId
    );
    await this.save();
  }

  async listSiteAccess(siteId?: string): Promise<SiteAccessRecord[]> {
    return siteId
      ? this.state.siteAccess.filter((a) => a.siteId === siteId)
      : [...this.state.siteAccess];
  }

  async setSiteAccess(
    userId: string,
    siteId: string,
    canPublish: boolean
  ): Promise<void> {
    const existing = this.state.siteAccess.find(
      (a) => a.userId === userId && a.siteId === siteId
    );
    if (existing) {
      existing.canPublish = canPublish;
    } else {
      this.state.siteAccess.push({
        userId,
        siteId,
        canPublish,
        createdAt: new Date().toISOString(),
      });
    }
    await this.save();
  }

  async removeSiteAccess(userId: string, siteId: string): Promise<void> {
    this.state.siteAccess = this.state.siteAccess.filter(
      (a) => !(a.userId === userId && a.siteId === siteId)
    );
    await this.save();
  }

  async getSetting(key: string): Promise<string | null> {
    return Object.prototype.hasOwnProperty.call(this.state.settings, key)
      ? this.state.settings[key]
      : null;
  }

  async setSetting(key: string, value: string): Promise<void> {
    this.state.settings[key] = value;
    await this.save();
  }

  async deleteSetting(key: string): Promise<void> {
    delete this.state.settings[key];
    await this.save();
  }

  async insertAiSessionLog(
    input: Omit<AiSessionLogRecord, "id" | "createdAt">
  ): Promise<AiSessionLogRecord> {
    const record: AiSessionLogRecord = {
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      ...input,
    };
    this.state.aiLogs.unshift(record);
    // Cap local JSON log history to latest 200 sessions
    if (this.state.aiLogs.length > 200) {
      this.state.aiLogs = this.state.aiLogs.slice(0, 200);
    }
    await this.save();
    return record;
  }

  async listAiSessionLogs(options?: {
    siteId?: string;
    status?: AiLogStatus;
    limit?: number;
  }): Promise<AiSessionLogRecord[]> {
    const limit = Math.min(Math.max(options?.limit ?? 100, 1), 200);
    return this.state.aiLogs
      .filter((log) => {
        if (options?.siteId && log.siteId !== options.siteId) return false;
        if (options?.status && log.status !== options.status) return false;
        return true;
      })
      .slice(0, limit);
  }

  async clearAiSessionLogs(): Promise<void> {
    this.state.aiLogs = [];
    await this.save();
  }
}
