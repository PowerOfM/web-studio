import { Redirect, Route, Switch } from "wouter";
import { AdminPanel } from "./components/AdminPanel";
import { EditorWorkspace } from "./components/EditorWorkspace";
import { LoginScreen } from "./components/LoginScreen";
import { SiteSelector } from "./components/SiteSelector";
import { useAppStore } from "./store/appStore";

export function App() {
  const { booting, user } = useAppStore();

  if (booting) {
    return (
      <div className="loading-screen">
        <div className="spinner" />
      </div>
    );
  }

  if (!user) {
    return <LoginScreen />;
  }

  return (
    <Switch>
      <Route path="/admin">
        {user.isAdmin ? <AdminPanel /> : <Redirect to="/" />}
      </Route>

      <Route path="/editor/:siteId">
        {(params) => (
          <EditorWorkspace siteId={decodeURIComponent(params.siteId)} />
        )}
      </Route>

      <Route path="/">
        <SiteSelector />
      </Route>

      <Route>
        <Redirect to="/" />
      </Route>
    </Switch>
  );
}
