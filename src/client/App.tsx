import { useCallback, useEffect, useState } from "react";
import { Redirect, Route, Switch, useLocation } from "wouter";
import type { SiteWithPermission, UserRecord } from "../shared/types";
import { AdminPanel } from "./components/AdminPanel";
import { EditorWorkspace } from "./components/EditorWorkspace";
import { LoginScreen } from "./components/LoginScreen";
import { SiteSelector } from "./components/SiteSelector";
import { api } from "./lib/api";

export function App() {
  const [booting, setBooting] = useState(true);
  const [googleClientId, setGoogleClientId] = useState("");
  const [devBypassEnabled, setDevBypassEnabled] = useState(false);
  const [user, setUser] = useState<UserRecord | null>(null);
  const [sites, setSites] = useState<SiteWithPermission[]>([]);
  const [, setLocation] = useLocation();

  const refreshSites = useCallback(async () => {
    const res = await api.listSites();
    setSites(res.sites);
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const [cfg, me] = await Promise.all([api.getAuthConfig(), api.getMe()]);
        setGoogleClientId(cfg.googleClientId);
        setDevBypassEnabled(cfg.devBypassEnabled);
        if (me.user) {
          setUser(me.user);
          const s = await api.listSites();
          setSites(s.sites);
        }
      } finally {
        setBooting(false);
      }
    })();
  }, []);

  if (booting) {
    return (
      <div className="loading-screen">
        <div className="spinner" />
      </div>
    );
  }

  if (!user) {
    return (
      <LoginScreen
        googleClientId={googleClientId}
        devBypassEnabled={devBypassEnabled}
        onAuthenticated={async (authedUser) => {
          setUser(authedUser);
          await refreshSites();
        }}
      />
    );
  }

  return (
    <Switch>
      <Route path="/admin">
        {user.isAdmin ? (
          <AdminPanel
            currentUser={user}
            devBypassEnabled={devBypassEnabled}
            onBack={() => setLocation("/")}
            onSitesChanged={refreshSites}
          />
        ) : (
          <Redirect to="/" />
        )}
      </Route>

      <Route path="/editor/:siteId">
        {(params) => (
          <EditorWorkspace
            siteId={decodeURIComponent(params.siteId)}
            onExit={() => setLocation("/")}
          />
        )}
      </Route>

      <Route path="/">
        <SiteSelector
          user={user}
          sites={sites}
          onSelectSite={(siteId) =>
            setLocation(`/editor/${encodeURIComponent(siteId)}`)
          }
          onOpenAdmin={() => setLocation("/admin")}
          onLogout={async () => {
            await api.logout();
            setUser(null);
            setSites([]);
            setLocation("/");
          }}
        />
      </Route>

      <Route>
        <Redirect to="/" />
      </Route>
    </Switch>
  );
}
