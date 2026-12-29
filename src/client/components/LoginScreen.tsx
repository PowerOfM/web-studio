import { useEffect, useRef, useState } from "react";
import type { UserRecord } from "../../shared/types";
import { api } from "../lib/api";

declare global {
  interface Window {
    google?: any;
  }
}

interface Props {
  googleClientId: string;
  devBypassEnabled: boolean;
  onAuthenticated: (user: UserRecord) => void;
}

export function LoginScreen({
  googleClientId,
  devBypassEnabled,
  onAuthenticated,
}: Props) {
  const googleBtnRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [devEmail, setDevEmail] = useState("admin@localhost");

  useEffect(() => {
    if (!googleClientId || !googleBtnRef.current) return;

    const tryInit = () => {
      if (!window.google?.accounts?.id || !googleBtnRef.current) return false;
      window.google.accounts.id.initialize({
        client_id: googleClientId,
        callback: async (response: { credential?: string }) => {
          if (!response.credential) return;
          setError("");
          setLoading(true);
          try {
            const { user } = await api.loginWithGoogle(response.credential);
            onAuthenticated(user);
          } catch (err: any) {
            setError(err?.message || "Google authentication failed");
          } finally {
            setLoading(false);
          }
        },
      });
      window.google.accounts.id.renderButton(googleBtnRef.current, {
        theme: "outline",
        size: "large",
        width: 320,
        text: "signin_with",
      });
      return true;
    };

    if (!tryInit()) {
      const timer = setInterval(() => {
        if (tryInit()) clearInterval(timer);
      }, 250);
      return () => clearInterval(timer);
    }
  }, [googleClientId, onAuthenticated]);

  async function handleDevLogin(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const { user } = await api.devLogin(devEmail);
      onAuthenticated(user);
    } catch (err: any) {
      setError(err?.message || "Dev sign-in failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="auth-shell">
      <div className="auth-card">
        <div className="auth-brand">
          <div className="auth-logo-mark">W</div>
          <div>
            <h1>Web Editor Studio</h1>
            <p>Visual &amp; AI Website Editor backed by GitHub</p>
          </div>
        </div>

        {error && <div className="banner banner-error">{error}</div>}

        {googleClientId ? (
          <div className="google-btn-wrap">
            <div ref={googleBtnRef} />
          </div>
        ) : (
          <div className="banner banner-muted">
            Set <code>GOOGLE_CLIENT_ID</code> in environment secrets to enable
            Sign in with Google.
          </div>
        )}

        {devBypassEnabled && (
          <form onSubmit={handleDevLogin} className="dev-login-box">
            <div className="dev-login-title">Local Development Sign-In</div>
            <div className="field-row">
              <input
                type="email"
                className="input"
                value={devEmail}
                onChange={(e) => setDevEmail(e.target.value)}
                placeholder="admin@localhost"
                required
              />
              <button
                type="submit"
                className="btn btn-primary"
                disabled={loading}
              >
                {loading ? "Signing in..." : "Continue"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
