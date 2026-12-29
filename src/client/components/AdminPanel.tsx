import { useEffect, useState } from "react";
import type {
  SiteAccessRecord,
  SiteRecord,
  UserRecord,
} from "../../shared/types";
import { api } from "../lib/api";

interface Props {
  currentUser: UserRecord;
  devBypassEnabled: boolean;
  onBack: () => void;
  onSitesChanged: () => void;
}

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

export function AdminPanel({
  currentUser,
  devBypassEnabled,
  onBack,
  onSitesChanged,
}: Props) {
  const [users, setUsers] = useState<UserRecord[]>([]);
  const [sites, setSites] = useState<SiteRecord[]>([]);
  const [siteAccess, setSiteAccess] = useState<SiteAccessRecord[]>([]);
  const [tab, setTab] = useState<"sites" | "users">("sites");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Site form
  const [siteForm, setSiteForm] = useState(EMPTY_SITE_FORM);

  // User form
  const [newUserEmail, setNewUserEmail] = useState("");
  const [newUserName, setNewUserName] = useState("");
  const [newUserIsAdmin, setNewUserIsAdmin] = useState(false);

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

  async function handleSaveSite(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setNotice("");
    try {
      await api.upsertSite({
        ...siteForm,
        id: siteForm.id || undefined,
      });
      setSiteForm(EMPTY_SITE_FORM);
      setNotice("Website configuration saved.");
      await reload();
      onSitesChanged();
    } catch (err: any) {
      setError(err?.message || "Failed to save site");
    }
  }

  async function handleDeleteSite(siteId: string) {
    if (!confirm("Remove this website configuration from Web Editor?")) return;
    setError("");
    try {
      await api.deleteSite(siteId);
      await reload();
      onSitesChanged();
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
        email: newUserEmail,
        name: newUserName || undefined,
        isAdmin: newUserIsAdmin,
      });
      setNewUserEmail("");
      setNewUserName("");
      setNewUserIsAdmin(false);
      setNotice("Authorized user added.");
      await reload();
    } catch (err: any) {
      setError(err?.message || "Failed to add user");
    }
  }

  async function handleDeleteUser(userId: string) {
    if (!confirm("Revoke this user's access completely?")) return;
    setError("");
    try {
      await api.deleteUser(userId);
      await reload();
    } catch (err: any) {
      setError(err?.message || "Failed to delete user");
    }
  }

  function getAccess(userId: string, siteId: string): SiteAccessRecord | undefined {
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
      onSitesChanged();
    } catch (err: any) {
      setError(err?.message || "Failed to update site permission");
    }
  }

  return (
    <div className="dashboard-shell">
      <header className="topbar">
        <div className="topbar-left">
          <button className="btn btn-secondary" onClick={onBack}>
            ← Back to Websites
          </button>
          <strong>Admin Console</strong>
        </div>
        <div className="topbar-right">
          <div className="segmented">
            <button
              className={tab === "sites" ? "active" : ""}
              onClick={() => setTab("sites")}
            >
              Websites &amp; Git ({sites.length})
            </button>
            <button
              className={tab === "users" ? "active" : ""}
              onClick={() => setTab("users")}
            >
              Users &amp; Permissions ({users.length})
            </button>
          </div>
        </div>
      </header>

      <main className="dashboard-main">
        {error && <div className="banner banner-error">{error}</div>}
        {notice && <div className="banner banner-success">{notice}</div>}

        {tab === "sites" ? (
          <div className="admin-two-col">
            <section className="panel-card">
              <h3>{siteForm.id ? "Edit Website" : "Connect a Website"}</h3>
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
                      <option value="github">GitHub Repository (Prod)</option>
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
                      <span>GitHub App Installation ID (optional — auto-detected)</span>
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
                        setSiteForm((f) => ({ ...f, localPath: e.target.value }))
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
                        setSiteForm((f) => ({ ...f, prodBranch: e.target.value }))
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
                      setSiteForm((f) => ({ ...f, previewUrl: e.target.value }))
                    }
                    placeholder="https://editor-draft.escola-portguesa.pages.dev"
                  />
                </label>

                <div className="field-row">
                  <button type="submit" className="btn btn-primary">
                    {siteForm.id ? "Update Website" : "Add Website"}
                  </button>
                  {siteForm.id && (
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={() => setSiteForm(EMPTY_SITE_FORM)}
                    >
                      Cancel Edit
                    </button>
                  )}
                </div>
              </form>
            </section>

            <section className="panel-card">
              <h3>Configured Websites</h3>
              <div className="list-stack">
                {sites.map((s) => (
                  <div key={s.id} className="list-row">
                    <div>
                      <strong>{s.name}</strong>{" "}
                      <span className="muted">({s.slug})</span>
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
                        className="btn btn-secondary btn-sm"
                        onClick={() => setSiteForm({ ...s })}
                      >
                        Edit
                      </button>
                      <button
                        className="btn btn-danger btn-sm"
                        onClick={() => handleDeleteSite(s.id)}
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </div>
        ) : (
          <div className="admin-two-col">
            <section className="panel-card">
              <h3>Authorize Google Account</h3>
              <form onSubmit={handleSaveUser} className="stack-form">
                <label className="field">
                  <span>Client Google Email *</span>
                  <input
                    type="email"
                    className="input"
                    value={newUserEmail}
                    onChange={(e) => setNewUserEmail(e.target.value)}
                    placeholder="client@gmail.com"
                    required
                  />
                </label>
                <label className="field">
                  <span>Display Name</span>
                  <input
                    className="input"
                    value={newUserName}
                    onChange={(e) => setNewUserName(e.target.value)}
                    placeholder="Rosa Marques"
                  />
                </label>
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={newUserIsAdmin}
                    onChange={(e) => setNewUserIsAdmin(e.target.checked)}
                  />
                  <span>Grant full Admin Panel access (access all sites)</span>
                </label>
                <button type="submit" className="btn btn-primary">
                  Authorize User
                </button>
              </form>
            </section>

            <section className="panel-card">
              <h3>Users &amp; Per-Website Permissions</h3>
              <div className="list-stack">
                {users.map((u) => (
                  <div key={u.id} className="user-perm-card">
                    <div className="list-row">
                      <div>
                        <strong>{u.name || u.email}</strong>{" "}
                        <span className="muted">{u.email}</span>{" "}
                        {u.isAdmin && (
                          <span className="badge badge-blue">Admin</span>
                        )}
                      </div>
                      {u.id !== currentUser.id && (
                        <button
                          className="btn btn-danger btn-sm"
                          onClick={() => handleDeleteUser(u.id)}
                        >
                          Remove
                        </button>
                      )}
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
                                className="input input-sm"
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
                ))}
              </div>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
