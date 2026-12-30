import { RiArrowRightLine } from "@remixicon/react";
import { useLocation } from "wouter";
import { useAppStore } from "../store/appStore";
import { UserMenu } from "./UserMenu";

export function SiteSelector() {
  const { user, sites } = useAppStore();
  const [, setLocation] = useLocation();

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
        <div className="dashboard-header">
          <div>
            <h1>Your Websites</h1>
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
              {user?.isAdmin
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
                    onClick={() =>
                      setLocation(
                        `/editor/${encodeURIComponent(site.slug || site.id)}`
                      )
                    }
                  >
                    Open Editor
                    <RiArrowRightLine />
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
