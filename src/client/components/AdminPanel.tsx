import { useEffect, useState } from "react";
import { Plus, Xmark } from "iconoir-react";
import type {
  SiteAccessRecord,
  SiteRecord,
  UserRecord,
} from "../../shared/types";
import { api } from "../lib/api";
import { useAppStore } from "../store/appStore";
import { UserMenu } from "./UserMenu";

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

export function AdminPanel() {
  const { user: currentUser, devBypassEnabled, refreshSites } = useAppStore();
  const [users, setUsers] = useState<UserRecord[]>([]);
  const [sites, setSites] = useState<SiteRecord[]>([]);
  const [siteAccess, setSiteAccess] = useState<SiteAccessRecord[]>([]);
  const [tab, setTab] = useState<"sites" | "users">("sites");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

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
    } catch (err: any) {
      setError(err?.message || "Failed to load admin overview");
    }
  }

  useEffect(() => {
    reload();
  }, []);

  function switchTab(nextTab: "sites" | "users") {
    setTab(nextTab);
    setSitePanelMode(null);
    setUserPanelMode(null);
    setError("");
    setNotice("");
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
    if (!confirm("Remove this website configuration from Web Editor?")) return;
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

  return (
    <div className="dashboard-shell">
      <header className="topbar">
        <div className="topbar-left">
          <div className="brand-pill">W</div>
          <strong>Web Studio</strong>
        </div>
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
                  <Plus />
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
                    <Xmark />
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
        ) : (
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
                  <Plus />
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
                    <Xmark />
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
        )}
      </main>
    </div>
  );
}
