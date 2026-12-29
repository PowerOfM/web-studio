import { ArrowRight } from "iconoir-react";
import type { SiteWithPermission, UserRecord } from "../../shared/types";
import { UserMenu } from "./UserMenu";

interface Props {
  user: UserRecord;
  sites: SiteWithPermission[];
  onSelectSite: (siteId: string) => void;
  onOpenAdmin: () => void;
  onLogout: () => void;
}

export function SiteSelector({
  user,
  sites,
  onSelectSite,
  onOpenAdmin,
  onLogout,
}: Props) {
  return (
    <div className="dashboard-shell">
      <header className="topbar">
        <div className="topbar-left">
          <div className="brand-pill">W</div>
          <strong>Web Studio</strong>
        </div>
        <div className="topbar-right">
          <UserMenu
            user={user}
            currentView="sites"
            onOpenAdmin={onOpenAdmin}
            onLogout={onLogout}
          />
        </div>
      </header>

      <main className="dashboard-main">
        <div className="dashboard-header">
          <div>
            <h2>Your Websites</h2>
            <p className="muted">
              Here are the websites that you have access to edit. Select one to
              begin making direct visual edits or ask the AI Assistant to do it
              for you.
            </p>
          </div>
        </div>

        {sites.length === 0 ? (
          <div className="empty-card">
            <h3>No websites assigned yet</h3>
            <p className="muted">
              {user.isAdmin
                ? "Open the Admin Panel to connect your first GitHub website repository."
                : "Ask your administrator to grant your account access to a website."}
            </p>
          </div>
        ) : (
          <div className="site-grid">
            {sites.map((site) => (
              <div key={site.id} className="site-card">
                <div className="site-card-header">
                  <h3>{site.name}</h3>
                </div>

                <div className="site-card-meta">
                  {site.liveUrl && (
                    <a
                      href={site.liveUrl}
                      target="_blank"
                      rel="noreferrer"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {site.liveUrl}
                    </a>
                  )}
                </div>

                <div className="site-card-actions">
                  <button
                    className="btn btn-primary"
                    onClick={() => onSelectSite(site.slug || site.id)}
                  >
                    Open Editor
                    <ArrowRight />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
