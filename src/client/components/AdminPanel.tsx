import { useEffect, useState } from "react";
import {
  RiAddLine,
  RiCheckLine,
  RiCloseLine,
  RiDeleteBinLine,
  RiErrorWarningLine,
  RiListUnordered,
  RiRefreshLine,
  RiSparkling2Line,
  RiTimeLine,
} from "@remixicon/react";
import type {
  AiLogStatus,
  AiSessionLogRecord,
  LlmModelConfig,
  LlmProviderPreset,
  LlmSettingsPublic,
  SiteAccessRecord,
  SiteRecord,
  UserRecord,
} from "../../shared/types";
import { api } from "../lib/api";
import { useAppStore } from "../store/appStore";
import { UserMenu } from "./UserMenu";
import { useLocation } from "wouter";

const LLM_PROVIDER_PRESETS: Record<
  LlmProviderPreset,
  { label: string; baseUrl: string; sampleModel: string }
> = {
  fireworks: {
    label: "Fireworks.ai",
    baseUrl: "https://api.fireworks.ai/inference/v1",
    sampleModel: "accounts/fireworks/models/deepseek-v3",
  },
  "vercel-ai-gateway": {
    label: "Vercel AI Gateway",
    baseUrl: "https://ai-gateway.vercel.sh/v1",
    sampleModel: "deepseek/deepseek-v3",
  },
  openrouter: {
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    sampleModel: "deepseek/deepseek-chat-v3-0324",
  },
  openai: {
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    sampleModel: "gpt-4o-mini",
  },
  custom: {
    label: "Custom OpenAI-Compatible",
    baseUrl: "",
    sampleModel: "",
  },
};

const EMPTY_SITE_FORM = {
  id: "",
  name: "",
  slug: "",
  repoMode: "github" as "github" | "local",
  githubOwner: "",
  githubRepo: "",
  githubInstallationId: "",
  prodBranch: "main",
  draftBranch: "editor/draft",
  liveUrl: "",
  previewUrl: "",
  localPath: "",
};

const EMPTY_USER_FORM = {
  id: "",
  email: "",
  name: "",
  isAdmin: false,
};

function createDefaultModelConfig(id = ""): LlmModelConfig {
  return {
    id,
    label: "",
    contextWindowTokens: 128000,
    maxSteps: 25,
    pruningEnabled: true,
    maxReadFileChars: 24000,
    maxTotalReadCharsInTurn: 200000,
  };
}

function normalizeModelConfigsForCompare(
  configs: LlmModelConfig[]
): LlmModelConfig[] {
  return configs
    .map((m) => {
      const id = m.id.trim();
      const label = m.label?.trim() || "";
      return {
        id,
        ...(label ? { label } : {}),
        contextWindowTokens: Number(m.contextWindowTokens) || 128000,
        maxSteps: Number(m.maxSteps) || 25,
        pruningEnabled: Boolean(m.pruningEnabled),
        maxReadFileChars: Number(m.maxReadFileChars) || 24000,
        maxTotalReadCharsInTurn: Number(m.maxTotalReadCharsInTurn) || 200000,
      };
    })
    .filter((m) => Boolean(m.id));
}

export function AdminPanel() {
  const { user: currentUser, devBypassEnabled, refreshSites } = useAppStore();
  const [, setLocation] = useLocation();
  const [users, setUsers] = useState<UserRecord[]>([]);
  const [sites, setSites] = useState<SiteRecord[]>([]);
  const [siteAccess, setSiteAccess] = useState<SiteAccessRecord[]>([]);
  const [llmSettings, setLlmSettings] = useState<LlmSettingsPublic | null>(
    null
  );
  const [tab, setTab] = useState<"sites" | "users" | "ai" | "logs">("sites");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // AI Session Logs state
  const [aiLogs, setAiLogs] = useState<AiSessionLogRecord[]>([]);
  const [aiLogsLoading, setAiLogsLoading] = useState(false);
  const [logSiteFilter, setLogSiteFilter] = useState("");
  const [logStatusFilter, setLogStatusFilter] = useState<"" | AiLogStatus>("");
  const [selectedLogId, setSelectedLogId] = useState<string | null>(null);

  // AI Settings form state
  const [llmForm, setLlmForm] = useState({
    providerPreset: "fireworks" as LlmProviderPreset,
    baseUrl: LLM_PROVIDER_PRESETS.fireworks.baseUrl,
    apiKey: "",
    defaultModel: LLM_PROVIDER_PRESETS.fireworks.sampleModel,
    modelConfigs: [
      createDefaultModelConfig(LLM_PROVIDER_PRESETS.fireworks.sampleModel),
    ] as LlmModelConfig[],
  });
  const [llmSaving, setLlmSaving] = useState(false);
  const [llmTesting, setLlmTesting] = useState(false);
  const [llmTestResult, setLlmTestResult] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  // Conditional right-hand detail panels (null = closed)
  const [sitePanelMode, setSitePanelMode] = useState<null | "create" | "edit">(
    null
  );
  const [siteForm, setSiteForm] = useState(EMPTY_SITE_FORM);

  const [userPanelMode, setUserPanelMode] = useState<null | "create" | "edit">(
    null
  );
  const [userForm, setUserForm] = useState(EMPTY_USER_FORM);

  async function reload() {
    setError("");
    try {
      const data = await api.getAdminOverview();
      setUsers(data.users);
      setSites(data.sites);
      setSiteAccess(data.siteAccess);
      if (data.llmSettings) {
        setLlmSettings(data.llmSettings);
        const loadedConfigs =
          data.llmSettings.modelConfigs?.length > 0
            ? data.llmSettings.modelConfigs.map((m) => ({
                ...m,
                label: m.label ?? "",
              }))
            : data.llmSettings.allowedModels.map((id) =>
                createDefaultModelConfig(id)
              );
        setLlmForm({
          providerPreset: data.llmSettings.providerPreset,
          baseUrl: data.llmSettings.baseUrl,
          apiKey: "",
          defaultModel: data.llmSettings.defaultModel,
          modelConfigs:
            loadedConfigs.length > 0
              ? loadedConfigs
              : [createDefaultModelConfig(data.llmSettings.defaultModel)],
        });
      }
    } catch (err: any) {
      setError(err?.message || "Failed to load admin overview");
    }
  }

  async function loadAiLogs(
    siteFilter = logSiteFilter,
    statusFilter = logStatusFilter
  ) {
    setAiLogsLoading(true);
    try {
      const res = await api.listAiLogs({
        siteId: siteFilter || undefined,
        status: statusFilter || undefined,
        limit: 100,
      });
      setAiLogs(res.logs);
      setSelectedLogId((prev) =>
        prev && res.logs.some((l) => l.id === prev) ? prev : null
      );
    } catch (err: any) {
      setError(err?.message || "Failed to load AI session logs");
    } finally {
      setAiLogsLoading(false);
    }
  }

  async function handleClearAiLogs() {
    if (!confirm("Clear all recorded AI session logs? This cannot be undone.")) {
      return;
    }
    setError("");
    setNotice("");
    try {
      await api.clearAiLogs();
      setAiLogs([]);
      setSelectedLogId(null);
      setNotice("AI session logs cleared.");
    } catch (err: any) {
      setError(err?.message || "Failed to clear AI session logs");
    }
  }

  useEffect(() => {
    reload();
    loadAiLogs("", "");
  }, []);

  function switchTab(nextTab: "sites" | "users" | "ai" | "logs") {
    setTab(nextTab);
    setSitePanelMode(null);
    setUserPanelMode(null);
    setError("");
    setNotice("");
    setLlmTestResult(null);
    if (nextTab === "logs") {
      loadAiLogs(logSiteFilter, logStatusFilter);
    }
  }

  function handlePresetChange(preset: LlmProviderPreset) {
    const info = LLM_PROVIDER_PRESETS[preset];
    setLlmForm((f) => {
      const nextBaseUrl = preset === "custom" ? f.baseUrl : info.baseUrl;
      const isSingleSampleModel =
        f.modelConfigs.length === 1 &&
        (!f.modelConfigs[0].id.trim() ||
          Object.values(LLM_PROVIDER_PRESETS).some(
            (p) => p.sampleModel && p.sampleModel === f.modelConfigs[0].id.trim()
          ));
      if (preset !== "custom" && info.sampleModel && isSingleSampleModel) {
        return {
          ...f,
          providerPreset: preset,
          baseUrl: nextBaseUrl,
          defaultModel: info.sampleModel,
          modelConfigs: [{ ...f.modelConfigs[0], id: info.sampleModel }],
        };
      }
      return {
        ...f,
        providerPreset: preset,
        baseUrl: nextBaseUrl,
      };
    });
  }

  function handleAddModelConfig() {
    setLlmForm((f) => ({
      ...f,
      modelConfigs: [...f.modelConfigs, createDefaultModelConfig("")],
    }));
  }

  function handleUpdateModelConfig(
    index: number,
    patch: Partial<LlmModelConfig>
  ) {
    setLlmForm((f) => {
      const prevRow = f.modelConfigs[index];
      const nextConfigs = f.modelConfigs.map((m, i) =>
        i === index ? { ...m, ...patch } : m
      );
      let nextDefault = f.defaultModel;
      if (
        patch.id !== undefined &&
        prevRow &&
        prevRow.id === f.defaultModel
      ) {
        nextDefault = patch.id;
      }
      return {
        ...f,
        defaultModel: nextDefault,
        modelConfigs: nextConfigs,
      };
    });
  }

  function handleRemoveModelConfig(index: number) {
    setLlmForm((f) => {
      if (f.modelConfigs.length <= 1) return f;
      const removed = f.modelConfigs[index];
      const nextConfigs = f.modelConfigs.filter((_, i) => i !== index);
      const nextDefault =
        removed && removed.id === f.defaultModel
          ? nextConfigs[0]?.id || ""
          : f.defaultModel;
      return {
        ...f,
        defaultModel: nextDefault,
        modelConfigs: nextConfigs,
      };
    });
  }

  function handleSetDefaultModel(index: number) {
    setLlmForm((f) => {
      const target = f.modelConfigs[index];
      if (!target) return f;
      return { ...f, defaultModel: target.id };
    });
  }

  function resolveEffectiveDefaultModel(configs: LlmModelConfig[]): string {
    const cleaned = normalizeModelConfigsForCompare(configs);
    const trimmedDefault = llmForm.defaultModel.trim();
    if (trimmedDefault && cleaned.some((m) => m.id === trimmedDefault)) {
      return trimmedDefault;
    }
    return cleaned[0]?.id || trimmedDefault;
  }

  async function handleSaveLlmSettings(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setNotice("");
    setLlmTestResult(null);

    const cleanedModels = normalizeModelConfigsForCompare(llmForm.modelConfigs);
    if (cleanedModels.length === 0) {
      setError("At least one Model ID is required.");
      return;
    }
    const effectiveDefault = resolveEffectiveDefaultModel(llmForm.modelConfigs);

    setLlmSaving(true);
    try {
      const res = await api.saveLlmSettings({
        providerPreset: llmForm.providerPreset,
        baseUrl: llmForm.baseUrl.trim(),
        apiKey: llmForm.apiKey.trim() || undefined,
        defaultModel: effectiveDefault,
        allowedModels: cleanedModels.map((m) => m.id),
        modelConfigs: cleanedModels,
      });
      setLlmSettings(res.llmSettings);
      setLlmForm((f) => ({
        ...f,
        apiKey: "",
        defaultModel: res.llmSettings.defaultModel,
        modelConfigs: res.llmSettings.modelConfigs.map((m) => ({
          ...m,
          label: m.label ?? "",
        })),
      }));
      setNotice(
        "Global AI settings saved. The API key is encrypted at rest and takes effect immediately."
      );
    } catch (err: any) {
      setError(err?.message || "Failed to save AI settings");
    } finally {
      setLlmSaving(false);
    }
  }

  async function handleClearStoredKey() {
    if (
      !confirm(
        "Remove the saved API key? AI Assistant requests will stop working until a new key is saved."
      )
    ) {
      return;
    }
    setError("");
    setNotice("");
    const cleanedModels = normalizeModelConfigsForCompare(llmForm.modelConfigs);
    const effectiveDefault = resolveEffectiveDefaultModel(llmForm.modelConfigs);
    setLlmSaving(true);
    try {
      const res = await api.saveLlmSettings({
        providerPreset: llmForm.providerPreset,
        baseUrl: llmForm.baseUrl.trim(),
        clearApiKey: true,
        defaultModel: effectiveDefault,
        allowedModels: cleanedModels.map((m) => m.id),
        modelConfigs: cleanedModels,
      });
      setLlmSettings(res.llmSettings);
      setNotice("Stored API key cleared.");
    } catch (err: any) {
      setError(err?.message || "Failed to clear API key");
    } finally {
      setLlmSaving(false);
    }
  }

  const llmFormDirty = Boolean(
    llmSettings &&
      (llmForm.baseUrl.trim() !== llmSettings.baseUrl ||
        resolveEffectiveDefaultModel(llmForm.modelConfigs) !==
          llmSettings.defaultModel ||
        JSON.stringify(normalizeModelConfigsForCompare(llmForm.modelConfigs)) !==
          JSON.stringify(
            normalizeModelConfigsForCompare(llmSettings.modelConfigs || [])
          ) ||
        llmForm.apiKey.trim().length > 0)
  );

  async function handleTestLlmConnection() {
    setError("");
    setLlmTestResult(null);
    setLlmTesting(true);
    try {
      const effectiveDefault = resolveEffectiveDefaultModel(
        llmForm.modelConfigs
      );
      const res = await api.testLlmSettings({
        baseUrl: llmForm.baseUrl.trim(),
        defaultModel: effectiveDefault,
        apiKey: llmForm.apiKey.trim() || undefined,
      });
      if (res.ok) {
        const unsavedHint = llmFormDirty
          ? ' — Click "Save AI Settings" below to apply to the editor!'
          : "";
        setLlmTestResult({
          ok: true,
          text: `Connected to ${res.model} in ${res.latencyMs}ms (reply: "${res.reply}")${unsavedHint}`,
        });
      } else {
        setLlmTestResult({
          ok: false,
          text: res.error || "Connection test failed",
        });
      }
    } catch (err: any) {
      setLlmTestResult({
        ok: false,
        text: err?.message || "Connection test failed",
      });
    } finally {
      setLlmTesting(false);
    }
  }

  function openCreateSite() {
    setError("");
    setNotice("");
    setSiteForm(EMPTY_SITE_FORM);
    setSitePanelMode("create");
  }

  function openEditSite(site: SiteRecord) {
    setError("");
    setNotice("");
    setSiteForm({ ...site });
    setSitePanelMode("edit");
  }

  function closeSitePanel() {
    setSitePanelMode(null);
    setSiteForm(EMPTY_SITE_FORM);
  }

  function openCreateUser() {
    setError("");
    setNotice("");
    setUserForm(EMPTY_USER_FORM);
    setUserPanelMode("create");
  }

  function openEditUser(u: UserRecord) {
    setError("");
    setNotice("");
    setUserForm({
      id: u.id,
      email: u.email,
      name: u.name || "",
      isAdmin: u.isAdmin,
    });
    setUserPanelMode("edit");
  }

  function closeUserPanel() {
    setUserPanelMode(null);
    setUserForm(EMPTY_USER_FORM);
  }

  async function handleSaveSite(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setNotice("");
    try {
      await api.upsertSite({
        ...siteForm,
        id: siteForm.id || undefined,
      });
      closeSitePanel();
      setNotice("Website configuration saved.");
      await reload();
      await refreshSites();
    } catch (err: any) {
      setError(err?.message || "Failed to save site");
    }
  }

  async function handleDeleteSite(siteId: string) {
    if (!confirm("Remove this website configuration from Web Studio?")) return;
    setError("");
    try {
      await api.deleteSite(siteId);
      if (siteForm.id === siteId) closeSitePanel();
      await reload();
      await refreshSites();
    } catch (err: any) {
      setError(err?.message || "Failed to delete site");
    }
  }

  async function handleSaveUser(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setNotice("");
    try {
      await api.upsertUser({
        id: userForm.id || undefined,
        email: userForm.email,
        name: userForm.name || undefined,
        isAdmin: userForm.isAdmin,
      });
      const wasEdit = Boolean(userForm.id);
      closeUserPanel();
      setNotice(wasEdit ? "User updated." : "Authorized user added.");
      await reload();
    } catch (err: any) {
      setError(err?.message || "Failed to save user");
    }
  }

  async function handleDeleteUser(userId: string) {
    if (!confirm("Revoke this user's access completely?")) return;
    setError("");
    try {
      await api.deleteUser(userId);
      if (userForm.id === userId) closeUserPanel();
      await reload();
    } catch (err: any) {
      setError(err?.message || "Failed to delete user");
    }
  }

  function getAccess(
    userId: string,
    siteId: string
  ): SiteAccessRecord | undefined {
    return siteAccess.find((a) => a.userId === userId && a.siteId === siteId);
  }

  async function handleAccessChange(
    userId: string,
    siteId: string,
    mode: "none" | "draft" | "publish"
  ) {
    setError("");
    try {
      if (mode === "none") {
        await api.removeSiteAccess(userId, siteId);
      } else {
        await api.setSiteAccess(userId, siteId, mode === "publish");
      }
      await reload();
      await refreshSites();
    } catch (err: any) {
      setError(err?.message || "Failed to update site permission");
    }
  }

  function handleLogoClick(e: React.MouseEvent<HTMLAnchorElement>) {
    e.preventDefault()
    setLocation('/')
  }

  return (
    <div className="dashboard-shell">
      <header className="topbar">
        <a className="topbar-left" href="/" onClick={handleLogoClick}>
          <div className="brand-pill">W</div>
          <strong>Web Studio</strong>
        </a>
        <div className="topbar-right">
          <UserMenu />
        </div>
      </header>

      <main className="dashboard-main">
        <div className="admin-header">
          <h1 className="admin-page-title">Admin Console</h1>
        </div>

        <div className="admin-tabs" role="tablist" aria-label="Admin sections">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "sites"}
            className={`admin-tab${tab === "sites" ? " active" : ""}`}
            onClick={() => switchTab("sites")}
          >
            Websites &amp; Git
            <span className="admin-tab-count">{sites.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "users"}
            className={`admin-tab${tab === "users" ? " active" : ""}`}
            onClick={() => switchTab("users")}
          >
            Users &amp; Permissions
            <span className="admin-tab-count">{users.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "ai"}
            className={`admin-tab${tab === "ai" ? " active" : ""}`}
            onClick={() => switchTab("ai")}
          >
            <RiSparkling2Line />
            AI Settings
            {llmSettings && (
              <span
                className={`badge ${llmSettings.hasApiKey ? "badge-green" : "badge-amber"}`}
              >
                {llmSettings.hasApiKey ? "Active" : "Not Set"}
              </span>
            )}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "logs"}
            className={`admin-tab${tab === "logs" ? " active" : ""}`}
            onClick={() => switchTab("logs")}
          >
            <RiListUnordered />
            AI Logs
            <span className="admin-tab-count">{aiLogs.length}</span>
            {aiLogs.some(
              (l) => l.status === "max_steps" || l.status === "error"
            ) && (
              <span className="badge badge-amber" title="Stuck or failed turns">
                !
              </span>
            )}
          </button>
        </div>

        {error && <div className="banner banner-error">{error}</div>}
        {notice && <div className="banner banner-success">{notice}</div>}

        {tab === "sites" ? (
          <div
            className={`admin-layout${sitePanelMode ? " admin-layout--split" : ""}`}
          >
            <section className="panel-card">
              <div className="panel-card-header">
                <h3>Configured Websites</h3>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={openCreateSite}
                >
                  <RiAddLine />
                  Add Website
                </button>
              </div>

              {sites.length === 0 ? (
                <p className="muted small" style={{ margin: 0 }}>
                  No websites configured yet. Click{" "}
                  <strong>Add Website</strong> to connect a repository.
                </p>
              ) : (
                <div className="list-stack">
                  {sites.map((s) => {
                    const isEditing =
                      sitePanelMode === "edit" && siteForm.id === s.id;
                    return (
                      <div
                        key={s.id}
                        className={`admin-list-item${isEditing ? " admin-list-item--active" : ""}`}
                      >
                        <div className="admin-list-item-main">
                          <div className="admin-list-item-title">
                            <strong>{s.name}</strong>
                            <span className="muted small">({s.slug})</span>
                          </div>
                          <div className="muted small">
                            {s.repoMode === "local"
                              ? `Local: ${s.localPath}`
                              : `GitHub: ${s.githubOwner}/${s.githubRepo}`}{" "}
                            • <code>{s.draftBranch}</code> →{" "}
                            <code>{s.prodBranch}</code>
                          </div>
                        </div>
                        <div className="field-row">
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => openEditSite(s)}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            onClick={() => handleDeleteSite(s.id)}
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {sitePanelMode && (
              <section className="panel-card">
                <div className="panel-card-header">
                  <h3>
                    {sitePanelMode === "edit"
                      ? "Edit Website"
                      : "Connect a Website"}
                  </h3>
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    aria-label="Close panel"
                    onClick={closeSitePanel}
                  >
                    <RiCloseLine />
                  </button>
                </div>

                <form onSubmit={handleSaveSite} className="stack-form">
                  <label className="field">
                    <span>Display Name *</span>
                    <input
                      className="input"
                      value={siteForm.name}
                      onChange={(e) => {
                        const name = e.target.value;
                        setSiteForm((f) => ({
                          ...f,
                          name,
                          slug:
                            f.id || f.slug
                              ? f.slug
                              : name
                                  .toLowerCase()
                                  .replace(/[^a-z0-9]+/g, "-")
                                  .replace(/^-|-$/g, ""),
                        }));
                      }}
                      placeholder="Escola Portuguesa Vancouver"
                      required
                    />
                  </label>

                  <label className="field">
                    <span>URL Slug *</span>
                    <input
                      className="input"
                      value={siteForm.slug}
                      onChange={(e) =>
                        setSiteForm((f) => ({ ...f, slug: e.target.value }))
                      }
                      placeholder="escola-portguesa"
                      required
                    />
                  </label>

                  {devBypassEnabled && (
                    <label className="field">
                      <span>Repository Source</span>
                      <select
                        className="input"
                        value={siteForm.repoMode}
                        onChange={(e) =>
                          setSiteForm((f) => ({
                            ...f,
                            repoMode: e.target.value as "github" | "local",
                          }))
                        }
                      >
                        <option value="github">
                          GitHub Repository (Prod)
                        </option>
                        <option value="local">
                          Local Filesystem Repo (Dev Only)
                        </option>
                      </select>
                    </label>
                  )}

                  {siteForm.repoMode === "github" ? (
                    <>
                      <div className="field-grid-2">
                        <label className="field">
                          <span>GitHub Owner / Org *</span>
                          <input
                            className="input"
                            value={siteForm.githubOwner}
                            onChange={(e) =>
                              setSiteForm((f) => ({
                                ...f,
                                githubOwner: e.target.value.trim(),
                              }))
                            }
                            placeholder="your-github-org"
                            required
                          />
                        </label>
                        <label className="field">
                          <span>GitHub Repo Name *</span>
                          <input
                            className="input"
                            value={siteForm.githubRepo}
                            onChange={(e) =>
                              setSiteForm((f) => ({
                                ...f,
                                githubRepo: e.target.value.trim(),
                              }))
                            }
                            placeholder="escola-portguesa"
                            required
                          />
                        </label>
                      </div>
                      <label className="field">
                        <span>
                          GitHub App Installation ID (optional — auto-detected)
                        </span>
                        <input
                          className="input"
                          value={siteForm.githubInstallationId}
                          onChange={(e) =>
                            setSiteForm((f) => ({
                              ...f,
                              githubInstallationId: e.target.value.trim(),
                            }))
                          }
                          placeholder="Auto-detected from repo installation"
                        />
                      </label>
                    </>
                  ) : (
                    <label className="field">
                      <span>Local Repo Path *</span>
                      <input
                        className="input"
                        value={siteForm.localPath}
                        onChange={(e) =>
                          setSiteForm((f) => ({
                            ...f,
                            localPath: e.target.value,
                          }))
                        }
                        placeholder="../escola-portguesa"
                        required
                      />
                    </label>
                  )}

                  <div className="field-grid-2">
                    <label className="field">
                      <span>Production Branch</span>
                      <input
                        className="input"
                        value={siteForm.prodBranch}
                        onChange={(e) =>
                          setSiteForm((f) => ({
                            ...f,
                            prodBranch: e.target.value,
                          }))
                        }
                      />
                    </label>
                    <label className="field">
                      <span>Draft Branch</span>
                      <input
                        className="input"
                        value={siteForm.draftBranch}
                        onChange={(e) =>
                          setSiteForm((f) => ({
                            ...f,
                            draftBranch: e.target.value,
                          }))
                        }
                      />
                    </label>
                  </div>

                  <label className="field">
                    <span>Live Production URL</span>
                    <input
                      className="input"
                      value={siteForm.liveUrl}
                      onChange={(e) =>
                        setSiteForm((f) => ({ ...f, liveUrl: e.target.value }))
                      }
                      placeholder="https://escolaportuguesavancouver.ca"
                    />
                  </label>

                  <label className="field">
                    <span>Draft / Branch Preview URL</span>
                    <input
                      className="input"
                      value={siteForm.previewUrl}
                      onChange={(e) =>
                        setSiteForm((f) => ({
                          ...f,
                          previewUrl: e.target.value,
                        }))
                      }
                      placeholder="https://editor-draft.escola-portguesa.pages.dev"
                    />
                  </label>

                  <div className="field-row">
                    <button type="submit" className="btn btn-primary">
                      {sitePanelMode === "edit"
                        ? "Save Changes"
                        : "Add Website"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={closeSitePanel}
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              </section>
            )}
          </div>
        ) : tab === "users" ? (
          <div
            className={`admin-layout${userPanelMode ? " admin-layout--split" : ""}`}
          >
            <section className="panel-card">
              <div className="panel-card-header">
                <h3>Users &amp; Per-Website Permissions</h3>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={openCreateUser}
                >
                  <RiAddLine />
                  Add User
                </button>
              </div>

              {users.length === 0 ? (
                <p className="muted small" style={{ margin: 0 }}>
                  No authorized users yet. Click <strong>Add User</strong> to
                  grant access.
                </p>
              ) : (
                <div className="list-stack">
                  {users.map((u) => {
                    const isEditing =
                      userPanelMode === "edit" && userForm.id === u.id;
                    return (
                      <div
                        key={u.id}
                        className={`user-perm-card${isEditing ? " admin-list-item--active" : ""}`}
                      >
                        <div className="user-perm-header">
                          <div className="admin-list-item-title">
                            <strong>{u.name || u.email}</strong>
                            <span className="muted small">{u.email}</span>
                            {u.isAdmin && (
                              <span className="badge badge-blue">Admin</span>
                            )}
                          </div>
                          <div className="field-row">
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => openEditUser(u)}
                            >
                              Edit
                            </button>
                            {u.id !== currentUser?.id && (
                              <button
                                type="button"
                                className="btn btn-danger btn-sm"
                                onClick={() => handleDeleteUser(u.id)}
                              >
                                Remove
                              </button>
                            )}
                          </div>
                        </div>

                        {!u.isAdmin && sites.length > 0 && (
                          <div className="perm-matrix">
                            {sites.map((s) => {
                              const acc = getAccess(u.id, s.id);
                              const val = !acc
                                ? "none"
                                : acc.canPublish
                                  ? "publish"
                                  : "draft";
                              return (
                                <div key={s.id} className="perm-row">
                                  <span>{s.name}</span>
                                  <select
                                    className="input input-sm perm-select"
                                    value={val}
                                    onChange={(e) =>
                                      handleAccessChange(
                                        u.id,
                                        s.id,
                                        e.target.value as any
                                      )
                                    }
                                  >
                                    <option value="none">No Access</option>
                                    <option value="draft">
                                      Editor (Save Draft Only)
                                    </option>
                                    <option value="publish">
                                      Publisher (Draft + Publish Live)
                                    </option>
                                  </select>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {userPanelMode && (
              <section className="panel-card">
                <div className="panel-card-header">
                  <h3>
                    {userPanelMode === "edit"
                      ? "Edit User"
                      : "Authorize Google Account"}
                  </h3>
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    aria-label="Close panel"
                    onClick={closeUserPanel}
                  >
                    <RiCloseLine />
                  </button>
                </div>

                <form onSubmit={handleSaveUser} className="stack-form">
                  <label className="field">
                    <span>Client Google Email *</span>
                    <input
                      type="email"
                      className="input"
                      value={userForm.email}
                      onChange={(e) =>
                        setUserForm((f) => ({ ...f, email: e.target.value }))
                      }
                      placeholder="client@gmail.com"
                      required
                    />
                  </label>
                  <label className="field">
                    <span>Display Name</span>
                    <input
                      className="input"
                      value={userForm.name}
                      onChange={(e) =>
                        setUserForm((f) => ({ ...f, name: e.target.value }))
                      }
                      placeholder="Rosa Marques"
                    />
                  </label>
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={userForm.isAdmin}
                      disabled={userForm.id === currentUser?.id}
                      onChange={(e) =>
                        setUserForm((f) => ({
                          ...f,
                          isAdmin: e.target.checked,
                        }))
                      }
                    />
                    <span>
                      Grant full Admin Panel access (access all sites)
                    </span>
                  </label>
                  <div className="field-row">
                    <button type="submit" className="btn btn-primary">
                      {userPanelMode === "edit"
                        ? "Save Changes"
                        : "Authorize User"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={closeUserPanel}
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              </section>
            )}
          </div>
        ) : null}

        {tab === "ai" && (
          <div className="admin-layout admin-layout--wide">
            <section className="panel-card">
              <div className="panel-card-header">
                <div>
                  <h3>Global AI Provider &amp; Models</h3>
                  <p className="muted small" style={{ margin: "4px 0 0" }}>
                    Applies to all websites in Web Studio. API keys are
                    encrypted with AES-256-GCM before being saved and are never
                    sent back to the browser.
                  </p>
                </div>
              </div>

              {llmTestResult && (
                <div
                  className={`banner ${llmTestResult.ok ? "banner-success" : "banner-error"}`}
                >
                  {llmTestResult.text}
                </div>
              )}

              <form onSubmit={handleSaveLlmSettings} className="stack-form">
                <label className="field">
                  <span>LLM Provider Preset</span>
                  <select
                    className="input"
                    value={llmForm.providerPreset}
                    onChange={(e) =>
                      handlePresetChange(e.target.value as LlmProviderPreset)
                    }
                  >
                    {(
                      Object.entries(LLM_PROVIDER_PRESETS) as Array<
                        [
                          LlmProviderPreset,
                          { label: string; baseUrl: string; sampleModel: string },
                        ]
                      >
                    ).map(([key, info]) => (
                      <option key={key} value={key}>
                        {info.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="field">
                  <span>OpenAI-Compatible Base URL *</span>
                  <input
                    type="url"
                    className="input"
                    value={llmForm.baseUrl}
                    onChange={(e) =>
                      setLlmForm((f) => ({ ...f, baseUrl: e.target.value }))
                    }
                    placeholder="https://api.fireworks.ai/inference/v1"
                    required
                  />
                </label>

                <div className="field">
                  <span>
                    API Key{" "}
                    {llmSettings?.hasApiKey
                      ? `(leave blank to keep ${llmSettings.apiKeyHint})`
                      : "*"}
                  </span>
                  <div className="field-row">
                    <input
                      type="password"
                      className="input"
                      autoComplete="new-password"
                      value={llmForm.apiKey}
                      onChange={(e) =>
                        setLlmForm((f) => ({ ...f, apiKey: e.target.value }))
                      }
                      placeholder={
                        llmSettings?.hasApiKey
                          ? "Enter a new key to replace the saved key..."
                          : "fw_... or vck_... or sk-or-..."
                      }
                    />
                    {llmSettings?.hasApiKey && (
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        disabled={llmSaving}
                        onClick={handleClearStoredKey}
                      >
                        Clear Key
                      </button>
                    )}
                  </div>
                </div>

                <div className="llm-models-section">
                  <div className="llm-models-header">
                    <div>
                      <span className="llm-models-title">
                        Configured Models
                      </span>
                      <p className="muted small" style={{ margin: "2px 0 0" }}>
                        Configure per-model context windows, step limits, and
                        read-file pruning budgets. Users can switch between
                        models in the AI Assistant.
                      </p>
                    </div>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={handleAddModelConfig}
                    >
                      <RiAddLine />
                      Add Model
                    </button>
                  </div>

                  <div className="llm-model-list">
                    {llmForm.modelConfigs.map((model, idx) => {
                      const isDefault =
                        model.id === llmForm.defaultModel ||
                        (idx === 0 &&
                          !llmForm.modelConfigs.some(
                            (m) => m.id === llmForm.defaultModel
                          ));
                      return (
                        <div
                          key={idx}
                          className={`llm-model-card${isDefault ? " llm-model-card--default" : ""}`}
                        >
                          <div className="llm-model-card-header">
                            <label className="llm-model-default-radio">
                              <input
                                type="radio"
                                name="defaultLlmModel"
                                checked={isDefault}
                                onChange={() => handleSetDefaultModel(idx)}
                              />
                              <span>Default Model</span>
                              {isDefault && (
                                <span className="badge badge-green">
                                  Default
                                </span>
                              )}
                            </label>
                            <button
                              type="button"
                              className="btn btn-ghost btn-xs icon-btn"
                              disabled={llmForm.modelConfigs.length <= 1}
                              onClick={() => handleRemoveModelConfig(idx)}
                              title={
                                llmForm.modelConfigs.length <= 1
                                  ? "At least one model is required"
                                  : "Remove model"
                              }
                              aria-label="Remove model"
                            >
                              <RiDeleteBinLine />
                            </button>
                          </div>

                          <div className="field-grid-2">
                            <label className="field">
                              <span>Model ID *</span>
                              <input
                                className="input input-sm"
                                value={model.id}
                                onChange={(e) =>
                                  handleUpdateModelConfig(idx, {
                                    id: e.target.value,
                                  })
                                }
                                placeholder="accounts/fireworks/models/deepseek-v3"
                                required
                              />
                            </label>
                            <label className="field">
                              <span>Display Label (optional)</span>
                              <input
                                className="input input-sm"
                                value={model.label ?? ""}
                                onChange={(e) =>
                                  handleUpdateModelConfig(idx, {
                                    label: e.target.value,
                                  })
                                }
                                placeholder="e.g. DeepSeek Flash, Qwen3 Coder"
                              />
                            </label>
                          </div>

                          <div className="llm-model-metrics-grid">
                            <label className="field">
                              <span>Context Window (tokens)</span>
                              <input
                                type="number"
                                className="input input-sm"
                                min={4096}
                                max={2000000}
                                step={1000}
                                value={model.contextWindowTokens}
                                onChange={(e) =>
                                  handleUpdateModelConfig(idx, {
                                    contextWindowTokens: Number(e.target.value),
                                  })
                                }
                              />
                            </label>
                            <label className="field">
                              <span>Max Steps</span>
                              <input
                                type="number"
                                className="input input-sm"
                                min={1}
                                max={100}
                                step={1}
                                value={model.maxSteps}
                                onChange={(e) =>
                                  handleUpdateModelConfig(idx, {
                                    maxSteps: Number(e.target.value),
                                  })
                                }
                              />
                            </label>
                            <label className="field">
                              <span>Max Read Budget (chars)</span>
                              <input
                                type="number"
                                className="input input-sm"
                                min={4000}
                                max={2000000}
                                step={1000}
                                disabled={!model.pruningEnabled}
                                value={model.maxTotalReadCharsInTurn}
                                onChange={(e) =>
                                  handleUpdateModelConfig(idx, {
                                    maxTotalReadCharsInTurn: Number(
                                      e.target.value
                                    ),
                                  })
                                }
                              />
                            </label>
                            <label className="field">
                              <span>Max Single File (chars)</span>
                              <input
                                type="number"
                                className="input input-sm"
                                min={1000}
                                max={500000}
                                step={1000}
                                value={model.maxReadFileChars}
                                onChange={(e) =>
                                  handleUpdateModelConfig(idx, {
                                    maxReadFileChars: Number(e.target.value),
                                  })
                                }
                              />
                            </label>
                          </div>

                          <label className="checkbox-row llm-model-pruning-toggle">
                            <input
                              type="checkbox"
                              checked={model.pruningEnabled}
                              onChange={(e) =>
                                handleUpdateModelConfig(idx, {
                                  pruningEnabled: e.target.checked,
                                })
                              }
                            />
                            <span>
                              Enable context pruning (omit older read_file
                              payloads when total read chars exceed budget)
                            </span>
                          </label>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="field-row">
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={llmSaving}
                  >
                    <RiCheckLine />
                    {llmSaving ? "Saving..." : "Save AI Settings"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={llmTesting}
                    onClick={handleTestLlmConnection}
                  >
                    {llmTesting ? "Testing..." : "Test Connection"}
                  </button>
                  {llmFormDirty && (
                    <span className="badge badge-amber">Unsaved changes</span>
                  )}
                </div>
              </form>
            </section>
          </div>
        )}

        {tab === "logs" && (() => {
          const selectedLog =
            aiLogs.find((l) => l.id === selectedLogId) || null;
          const issueCount = aiLogs.filter(
            (l) =>
              l.status === "max_steps" ||
              l.status === "error" ||
              l.events.some((e) => e.type === "warning")
          ).length;
          const avgDurationMs = aiLogs.length
            ? Math.round(
                aiLogs.reduce((acc, l) => acc + l.durationMs, 0) / aiLogs.length
              )
            : 0;
          const totalTools = aiLogs.reduce(
            (acc, l) => acc + l.toolCallsCount,
            0
          );

          function fmtMs(ms: number) {
            if (ms < 1000) return `${ms}ms`;
            return `${(ms / 1000).toFixed(1)}s`;
          }

          function shortModel(model: string) {
            const parts = model.split("/");
            return parts[parts.length - 1] || model;
          }

          function statusBadge(status: AiLogStatus) {
            if (status === "completed") {
              return <span className="badge badge-green">Completed</span>;
            }
            if (status === "max_steps") {
              return (
                <span className="badge badge-amber">Stuck (Max Steps)</span>
              );
            }
            if (status === "aborted") {
              return <span className="badge badge-amber">Stopped</span>;
            }
            return <span className="badge badge-red">Error</span>;
          }

          return (
            <div className="ai-logs-section">
              <div className="ai-log-stats">
                <div className="ai-log-stat-card">
                  <span className="muted small">Recorded Turns</span>
                  <strong>{aiLogs.length}</strong>
                </div>
                <div className="ai-log-stat-card">
                  <span className="muted small">Stuck / Warnings</span>
                  <strong className={issueCount > 0 ? "text-amber" : ""}>
                    {issueCount}
                  </strong>
                </div>
                <div className="ai-log-stat-card">
                  <span className="muted small">Avg Turn Duration</span>
                  <strong>{fmtMs(avgDurationMs)}</strong>
                </div>
                <div className="ai-log-stat-card">
                  <span className="muted small">Total Tool Calls</span>
                  <strong>{totalTools}</strong>
                </div>
              </div>

              <div
                className={`admin-layout${selectedLog ? " admin-layout--split" : ""}`}
              >
                <section className="panel-card">
                  <div className="panel-card-header">
                    <h3>AI Assistant Session Logs</h3>
                    <div className="field-row">
                      <select
                        className="input input-sm"
                        aria-label="Filter by website"
                        value={logSiteFilter}
                        onChange={(e) => {
                          const next = e.target.value;
                          setLogSiteFilter(next);
                          loadAiLogs(next, logStatusFilter);
                        }}
                      >
                        <option value="">All Websites</option>
                        {sites.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                      <select
                        className="input input-sm"
                        aria-label="Filter by status"
                        value={logStatusFilter}
                        onChange={(e) => {
                          const next = e.target.value as "" | AiLogStatus;
                          setLogStatusFilter(next);
                          loadAiLogs(logSiteFilter, next);
                        }}
                      >
                        <option value="">All Statuses</option>
                        <option value="completed">Completed</option>
                        <option value="max_steps">Stuck (Max Steps)</option>
                        <option value="error">Error</option>
                        <option value="aborted">Stopped</option>
                      </select>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={aiLogsLoading}
                        onClick={() =>
                          loadAiLogs(logSiteFilter, logStatusFilter)
                        }
                        title="Refresh logs"
                      >
                        <RiRefreshLine />
                        Refresh
                      </button>
                      {aiLogs.length > 0 && (
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          onClick={handleClearAiLogs}
                          title="Clear all AI logs"
                        >
                          <RiDeleteBinLine />
                          Clear
                        </button>
                      )}
                    </div>
                  </div>

                  {aiLogsLoading && aiLogs.length === 0 ? (
                    <p className="muted small" style={{ margin: 0 }}>
                      Loading AI session logs...
                    </p>
                  ) : aiLogs.length === 0 ? (
                    <p className="muted small" style={{ margin: 0 }}>
                      No AI sessions recorded yet. Send a prompt in the AI
                      Assistant panel and its full tool trace will appear here.
                    </p>
                  ) : (
                    <div className="list-stack">
                      {aiLogs.map((log) => {
                        const hasWarnings = log.events.some(
                          (e) => e.type === "warning"
                        );
                        const isSelected = selectedLogId === log.id;
                        return (
                          <button
                            key={log.id}
                            type="button"
                            className={`admin-list-item ai-log-row${isSelected ? " admin-list-item--active" : ""}`}
                            onClick={() => setSelectedLogId(log.id)}
                          >
                            <div className="admin-list-item-main">
                              <div className="admin-list-item-title">
                                {statusBadge(log.status)}
                                {hasWarnings && (
                                  <span
                                    className="badge badge-amber"
                                    title="Loop or repeated-read warning detected"
                                  >
                                    <RiErrorWarningLine /> Loop Warning
                                  </span>
                                )}
                                <strong className="ai-log-prompt-preview">
                                  {log.prompt}
                                </strong>
                              </div>
                              <div className="muted small ai-log-meta-row">
                                <span>{log.siteName || log.siteId}</span>
                                <span>•</span>
                                <span>{log.userEmail}</span>
                                <span>•</span>
                                <code>{shortModel(log.model)}</code>
                                <span>•</span>
                                <span>
                                  {log.stepsCount} step
                                  {log.stepsCount === 1 ? "" : "s"},{" "}
                                  {log.toolCallsCount} tool
                                  {log.toolCallsCount === 1 ? "" : "s"}
                                </span>
                                <span>•</span>
                                <span>
                                  <RiTimeLine /> {fmtMs(log.durationMs)}
                                </span>
                                <span>•</span>
                                <span>
                                  {new Date(log.createdAt).toLocaleString()}
                                </span>
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </section>

                {selectedLog && (
                  <section className="panel-card ai-log-detail-card">
                    <div className="panel-card-header">
                      <div className="admin-list-item-title">
                        <h3>Session Trace</h3>
                        {statusBadge(selectedLog.status)}
                      </div>
                      <button
                        type="button"
                        className="btn btn-ghost btn-xs"
                        aria-label="Close trace"
                        onClick={() => setSelectedLogId(null)}
                      >
                        <RiCloseLine />
                      </button>
                    </div>

                    <div className="ai-log-prompt-box">
                      <span className="muted small">User Prompt</span>
                      <p>{selectedLog.prompt}</p>
                    </div>

                    <div className="ai-log-meta-grid">
                      <div>
                        <span className="muted small">Website</span>
                        <div>{selectedLog.siteName || selectedLog.siteId}</div>
                      </div>
                      <div>
                        <span className="muted small">User</span>
                        <div>{selectedLog.userEmail}</div>
                      </div>
                      <div>
                        <span className="muted small">Page</span>
                        <div>
                          <code>{selectedLog.pagePath}</code>
                        </div>
                      </div>
                      <div>
                        <span className="muted small">Model</span>
                        <div>
                          <code>{selectedLog.model}</code>
                        </div>
                      </div>
                      <div>
                        <span className="muted small">Duration</span>
                        <div>
                          {fmtMs(selectedLog.durationMs)} (
                          {selectedLog.stepsCount} steps,{" "}
                          {selectedLog.toolCallsCount} tools)
                        </div>
                      </div>
                      <div>
                        <span className="muted small">Tokens</span>
                        <div>
                          {selectedLog.promptTokens ||
                          selectedLog.completionTokens
                            ? `${selectedLog.promptTokens ?? 0} in / ${selectedLog.completionTokens ?? 0} out`
                            : "Not reported"}
                        </div>
                      </div>
                    </div>

                    {selectedLog.errorMessage && (
                      <div className="banner banner-error">
                        {selectedLog.errorMessage}
                      </div>
                    )}

                    {selectedLog.modifiedPaths.length > 0 && (
                      <div className="ai-log-block">
                        <span className="muted small">Modified Files</span>
                        <div className="tool-chip-list">
                          {selectedLog.modifiedPaths.map((p) => (
                            <span key={p} className="tool-chip tool-ok">
                              {p}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {selectedLog.replyPreview && (
                      <div className="ai-log-block">
                        <span className="muted small">Assistant Reply</span>
                        <div className="ai-log-reply-box">
                          {selectedLog.replyPreview}
                        </div>
                      </div>
                    )}

                    <div className="ai-log-block">
                      <span className="muted small">
                        Step-by-Step Timeline ({selectedLog.events.length}{" "}
                        events)
                      </span>
                      <div className="ai-log-timeline">
                        {selectedLog.events.map((ev, idx) => (
                          <div
                            key={idx}
                            className={`ai-log-event ai-log-event--${ev.type}${ev.ok === false ? " ai-log-event--error" : ""}`}
                          >
                            <div className="ai-log-event-head">
                              <span className="ai-log-step-pill">
                                Step {ev.step}
                              </span>
                              <span className="ai-log-type-pill">
                                {ev.type === "llm_step"
                                  ? "LLM"
                                  : ev.type === "tool_call"
                                    ? "TOOL"
                                    : ev.type === "warning"
                                      ? "WARN"
                                      : "ERR"}
                              </span>
                              <span className="ai-log-event-summary">
                                {ev.summary}
                              </span>
                              <span className="muted small ai-log-event-time">
                                +{fmtMs(ev.atMs)}
                                {typeof ev.durationMs === "number"
                                  ? ` (${fmtMs(ev.durationMs)})`
                                  : ""}
                              </span>
                            </div>
                            {ev.argsPreview && (
                              <code className="ai-log-args">
                                {ev.argsPreview}
                              </code>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  </section>
                )}
              </div>
            </div>
          );
        })()}
      </main>
    </div>
  );
}
