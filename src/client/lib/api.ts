import type {
  AiLogStatus,
  AiSessionLogRecord,
  BranchStatus,
  CreateAiSessionLogRequest,
  LlmSettingsPublic,
  SaveDraftRequest,
  SaveLlmSettingsRequest,
  SiteAccessRecord,
  SiteRecord,
  SiteWithPermission,
  TestLlmSettingsResponse,
  UserRecord,
  WorkspacePayload,
} from "../../shared/types";

async function jsonFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  getAuthConfig: () =>
    jsonFetch<{ googleClientId: string; devBypassEnabled: boolean }>(
      "/api/auth/config"
    ),
  getMe: () => jsonFetch<{ user: UserRecord | null }>("/api/auth/me"),
  loginWithGoogle: (credential: string) =>
    jsonFetch<{ user: UserRecord }>("/api/auth/google", {
      method: "POST",
      body: JSON.stringify({ credential }),
    }),
  devLogin: (email?: string) =>
    jsonFetch<{ user: UserRecord }>("/api/auth/dev-login", {
      method: "POST",
      body: JSON.stringify({ email }),
    }),
  logout: () => jsonFetch<{ ok: boolean }>("/api/auth/logout", { method: "POST" }),

  listSites: () => jsonFetch<{ sites: SiteWithPermission[] }>("/api/sites"),
  loadWorkspace: (siteId: string) =>
    jsonFetch<WorkspacePayload>(`/api/sites/${encodeURIComponent(siteId)}/workspace`),
  saveDraft: (siteId: string, payload: SaveDraftRequest) =>
    jsonFetch<{ branchStatus: BranchStatus }>(
      `/api/sites/${encodeURIComponent(siteId)}/save-draft`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),
  publishDraft: (siteId: string, message?: string) =>
    jsonFetch<{ branchStatus: BranchStatus }>(
      `/api/sites/${encodeURIComponent(siteId)}/publish`,
      {
        method: "POST",
        body: JSON.stringify({ message }),
      }
    ),
  discardDraft: (siteId: string) =>
    jsonFetch<{ branchStatus: BranchStatus }>(
      `/api/sites/${encodeURIComponent(siteId)}/discard`,
      { method: "POST" }
    ),
  syncDraft: (siteId: string) =>
    jsonFetch<{ branchStatus: BranchStatus }>(
      `/api/sites/${encodeURIComponent(siteId)}/sync`,
      { method: "POST" }
    ),
  recordAiSessionLog: (siteId: string, payload: CreateAiSessionLogRequest) =>
    jsonFetch<{ id: string }>(
      `/api/sites/${encodeURIComponent(siteId)}/ai/logs`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),

  // Admin endpoints
  getAdminOverview: () =>
    jsonFetch<{
      users: UserRecord[];
      sites: SiteRecord[];
      siteAccess: SiteAccessRecord[];
      llmSettings: LlmSettingsPublic;
    }>("/api/admin/overview"),
  saveLlmSettings: (input: SaveLlmSettingsRequest) =>
    jsonFetch<{ llmSettings: LlmSettingsPublic }>("/api/admin/llm-settings", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  testLlmSettings: (input?: Partial<SaveLlmSettingsRequest>) =>
    jsonFetch<TestLlmSettingsResponse>("/api/admin/llm-settings/test", {
      method: "POST",
      body: JSON.stringify(input ?? {}),
    }),
  listAiLogs: (params?: { siteId?: string; status?: AiLogStatus; limit?: number }) => {
    const qs = new URLSearchParams();
    if (params?.siteId) qs.set("siteId", params.siteId);
    if (params?.status) qs.set("status", params.status);
    if (params?.limit) qs.set("limit", String(params.limit));
    const q = qs.toString();
    return jsonFetch<{ logs: AiSessionLogRecord[] }>(
      `/api/admin/ai-logs${q ? `?${q}` : ""}`
    );
  },
  clearAiLogs: () =>
    jsonFetch<{ ok: boolean }>("/api/admin/ai-logs", { method: "DELETE" }),
  upsertUser: (input: {
    id?: string;
    email: string;
    name?: string;
    isAdmin?: boolean;
  }) =>
    jsonFetch<{ user: UserRecord }>("/api/admin/users", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  deleteUser: (userId: string) =>
    jsonFetch<{ ok: boolean }>(`/api/admin/users/${encodeURIComponent(userId)}`, {
      method: "DELETE",
    }),
  upsertSite: (input: Partial<SiteRecord> & { name: string; slug: string }) =>
    jsonFetch<{ site: SiteRecord }>("/api/admin/sites", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  deleteSite: (siteId: string) =>
    jsonFetch<{ ok: boolean }>(`/api/admin/sites/${encodeURIComponent(siteId)}`, {
      method: "DELETE",
    }),
  setSiteAccess: (userId: string, siteId: string, canPublish: boolean) =>
    jsonFetch<{ ok: boolean }>("/api/admin/access", {
      method: "POST",
      body: JSON.stringify({ userId, siteId, canPublish }),
    }),
  removeSiteAccess: (userId: string, siteId: string) =>
    jsonFetch<{ ok: boolean }>(
      `/api/admin/access/${encodeURIComponent(siteId)}/${encodeURIComponent(userId)}`,
      { method: "DELETE" }
    ),
};
