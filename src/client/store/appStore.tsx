import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useLocation } from "wouter";
import type { SiteWithPermission, UserRecord } from "../../shared/types";
import { api } from "../lib/api";

export interface AppStoreValue {
  booting: boolean;
  user: UserRecord | null;
  googleClientId: string;
  devBypassEnabled: boolean;
  sites: SiteWithPermission[];
  refreshSites: () => Promise<void>;
  loginWithGoogle: (credential: string) => Promise<void>;
  devLogin: (email?: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AppStoreContext = createContext<AppStoreValue | null>(null);

export function AppStoreProvider({ children }: { children: ReactNode }) {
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

  const loginWithGoogle = useCallback(
    async (credential: string) => {
      const { user: authedUser } = await api.loginWithGoogle(credential);
      setUser(authedUser);
      await refreshSites();
    },
    [refreshSites]
  );

  const devLogin = useCallback(
    async (email?: string) => {
      const { user: authedUser } = await api.devLogin(email);
      setUser(authedUser);
      await refreshSites();
    },
    [refreshSites]
  );

  const logout = useCallback(async () => {
    await api.logout();
    setUser(null);
    setSites([]);
    setLocation("/");
  }, [setLocation]);

  const value = useMemo<AppStoreValue>(
    () => ({
      booting,
      user,
      googleClientId,
      devBypassEnabled,
      sites,
      refreshSites,
      loginWithGoogle,
      devLogin,
      logout,
    }),
    [
      booting,
      user,
      googleClientId,
      devBypassEnabled,
      sites,
      refreshSites,
      loginWithGoogle,
      devLogin,
      logout,
    ]
  );

  return (
    <AppStoreContext.Provider value={value}>
      {children}
    </AppStoreContext.Provider>
  );
}

export function useAppStore(): AppStoreValue {
  const ctx = useContext(AppStoreContext);
  if (!ctx) {
    throw new Error("useAppStore must be used inside <AppStoreProvider>");
  }
  return ctx;
}
