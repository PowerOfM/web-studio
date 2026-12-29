import { useEffect, useRef, useState } from "react";
import { Globe, LogOut, Shield, User } from "iconoir-react";
import type { UserRecord } from "../../shared/types";

interface Props {
  user: UserRecord;
  currentView?: "sites" | "admin" | "editor";
  onOpenSites?: () => void;
  onOpenAdmin?: () => void;
  onLogout: () => void;
}

function getUserInitials(user: UserRecord): string {
  const source = (user.name || user.email || "").trim();
  if (!source) return "";
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export function UserMenu({
  user,
  currentView = "sites",
  onOpenSites,
  onOpenAdmin,
  onLogout,
}: Props) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [avatarError, setAvatarError] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setAvatarError(false);
  }, [user.avatarUrl]);

  useEffect(() => {
    if (!menuOpen) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenuOpen(false);
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [menuOpen]);

  const displayName = user.name?.trim() || user.email;
  const roleLabel = user.isAdmin ? "Admin" : "Editor";
  const initials = getUserInitials(user);

  return (
    <div className="user-menu" ref={menuRef}>
      <button
        type="button"
        className="user-avatar-btn"
        onClick={() => setMenuOpen((open) => !open)}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        aria-label="User menu"
        title={displayName}
      >
        {user.avatarUrl && !avatarError ? (
          <img
            src={user.avatarUrl}
            alt={displayName}
            className="user-avatar-img"
            onError={() => setAvatarError(true)}
          />
        ) : initials ? (
          <span className="user-avatar-initials">{initials}</span>
        ) : (
          <User width={18} height={18} />
        )}
      </button>

      {menuOpen && (
        <div className="user-menu-popover" role="menu">
          <div className="user-menu-header">
            <div className="user-menu-name">{displayName}</div>
            {user.name && <div className="user-menu-email">{user.email}</div>}
            <span
              className={`badge ${user.isAdmin ? "badge-blue" : "badge-green"}`}
            >
              {roleLabel}
            </span>
          </div>

          <div className="user-menu-divider" />

          <div className="user-menu-items">
            {onOpenSites ? (
              <button
                type="button"
                className={`user-menu-item${currentView === "sites" ? " user-menu-item-active" : ""}`}
                role="menuitem"
                aria-current={currentView === "sites" ? "page" : undefined}
                onClick={() => {
                  setMenuOpen(false);
                  onOpenSites();
                }}
              >
                <Globe width={16} height={16} />
                <span>Site Selector</span>
              </button>
            ) : (
              <a
                href="#/"
                className={`user-menu-item${currentView === "sites" ? " user-menu-item-active" : ""}`}
                role="menuitem"
                aria-current={currentView === "sites" ? "page" : undefined}
                onClick={() => setMenuOpen(false)}
              >
                <Globe width={16} height={16} />
                <span>Site Selector</span>
              </a>
            )}

            {user.isAdmin && onOpenAdmin && (
              <button
                type="button"
                className={`user-menu-item${currentView === "admin" ? " user-menu-item-active" : ""}`}
                role="menuitem"
                aria-current={currentView === "admin" ? "page" : undefined}
                onClick={() => {
                  setMenuOpen(false);
                  onOpenAdmin();
                }}
              >
                <Shield width={16} height={16} />
                <span>Admin Panel</span>
              </button>
            )}
          </div>

          <div className="user-menu-divider" />

          <div className="user-menu-items">
            <button
              type="button"
              className="user-menu-item user-menu-item-danger"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                onLogout();
              }}
            >
              <LogOut width={16} height={16} />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
