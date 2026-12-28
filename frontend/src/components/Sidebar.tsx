// sidebar-version: 10
import { useEffect } from "react";
import type { ReactNode } from "react";

import Logo from "./Logo";
import ThemeToggle from "./ThemeToggle";
import { displayNameFromEmail, initialsFor } from "../account";
import type { AccountRole } from "../account";
import type { PermissionRole } from "../team";
import type { NavBadge } from "../overview";

type Page = "home" | "devices" | "network-security" | "file-activity" | "notifications" | "security" | "activity" | "scripts" | "reports" | "team";

type SidebarProps = {
  page: Page;
  email: string;
  role?: AccountRole | null;
  // The exact role (Owner, Technician or Viewer). Used for the line under your name.
  permission?: PermissionRole | null;
  // Small numbers on menu items, for example PCs that are offline.
  badges?: Partial<Record<Page, NavBadge>>;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onNavigate: (page: Page) => void;
  onLogout: () => void;
};

type NavigationItem = {
  key: Page;
  label: string;
  icon: ReactNode;
};

const NAVIGATION: NavigationItem[] = [
  {
    key: "home",
    label: "Home",
    icon: (
      <>
        <path d="M3 10.5 12 3l9 7.5" />
        <path d="M5 9.5V21h14V9.5" />
      </>
    ),
  },
  {
    key: "devices",
    label: "Devices",
    icon: (
      <>
        <rect x="3" y="4" width="18" height="12" rx="2" />
        <path d="M8 20h8" />
        <path d="M12 16v4" />
      </>
    ),
  },
  {
    key: "network-security",
    label: "Network security",
    icon: (
      <>
        <path d="M12 3 4 6v6c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V6l-8-3Z" />
        <path d="m9 12 2 2 4-4" />
      </>
    ),
  },
  {
    key: "file-activity",
    label: "Files & downloads",
    icon: (
      <>
        <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z" />
        <path d="M14 3v5h5" />
        <path d="M12 11.5v5" />
        <path d="m9.5 14.5 2.5 2.5 2.5-2.5" />
      </>
    ),
  },
  {
    key: "notifications",
    label: "Notifications",
    icon: (
      <>
        <path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
        <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
      </>
    ),
  },
  {
    key: "activity",
    label: "Activity",
    icon: (
      <>
        <path d="M3 12h4l3-8 4 16 3-8h4" />
      </>
    ),
  },
  {
    key: "scripts",
    label: "Scripts",
    icon: (
      <>
        <path d="m5 8 4 4-4 4" />
        <path d="M12 17h7" />
        <rect x="3" y="4" width="18" height="16" rx="2" />
      </>
    ),
  },
  {
    key: "reports",
    label: "Reports",
    icon: (
      <>
        <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z" />
        <path d="M14 3v5h5" />
        <path d="M9 17v-3" />
        <path d="M12 17v-5" />
        <path d="M15 17v-2" />
      </>
    ),
  },
  {
    key: "team",
    label: "Team",
    icon: (
      <>
        <circle cx="9" cy="8" r="3.2" />
        <path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6" />
        <path d="M16 5.2a3.2 3.2 0 0 1 0 5.6" />
        <path d="M18 14.4c1.9.8 3 2.7 3 5.6" />
      </>
    ),
  },
  {
    key: "security",
    label: "Account security",
    icon: (
      <>
        <rect x="5" y="11" width="14" height="9" rx="2" />
        <path d="M8 11V8a4 4 0 0 1 8 0v3" />
      </>
    ),
  },
];

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg
      aria-hidden="true"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  );
}

function Sidebar({
  page,
  email,
  role = null,
  permission = null,
  badges = {},
  mobileOpen,
  onCloseMobile,
  onNavigate,
  onLogout,
}: SidebarProps) {
  // Escape closes the mobile drawer; lock page scroll while it is open.
  useEffect(() => {
    if (!mobileOpen) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onCloseMobile();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    document.body.style.overflow = "hidden";

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = "";
    };
  }, [mobileOpen, onCloseMobile]);

  const handleNavigate = (nextPage: Page) => {
    onNavigate(nextPage);
    onCloseMobile();
  };

  const name = displayNameFromEmail(email);
  const initials = initialsFor(name);
  const secondLine =
    role === "owner"
      ? "Owner"
      : permission === "TECHNICIAN"
        ? "Technician"
        : permission === "VIEWER"
          ? "Viewer"
          : role === "member"
            ? "Member"
            : email;

  return (
    <>
      {mobileOpen && (
        <button
          type="button"
          className="tpa-backdrop"
          onClick={onCloseMobile}
          aria-label="Close navigation"
        />
      )}

      <aside
        id="tpa-sidebar"
        className={`tpa-sidebar ${mobileOpen ? "is-open" : ""}`}
        aria-label="Primary navigation"
      >
        <div className="tpa-sidebar-top">
          <button
            type="button"
            className="tpa-brand"
            onClick={() => handleNavigate("home")}
            aria-label="TechAIPILOT home"
          >
            <Logo size={30} />
            <span className="tpa-brand-name">TechAIPILOT</span>
          </button>

          <button
            type="button"
            className="tpa-icon-btn tpa-sidebar-close"
            onClick={onCloseMobile}
            aria-label="Close navigation"
          >
            <Icon>
              <path d="M6 6l12 12M18 6 6 18" />
            </Icon>
          </button>
        </div>

        <nav className="tpa-nav" aria-label="Workspace">
          <p className="tpa-nav-label">Workspace</p>

          {NAVIGATION.filter((item) => (item.key !== "scripts" && item.key !== "team") || role === "owner").map((item) => {
            const active = page === item.key;
            const badge = badges[item.key];

            return (
              <button
                key={item.key}
                type="button"
                className={`tpa-nav-item ${active ? "is-active" : ""}`}
                onClick={() => handleNavigate(item.key)}
                aria-current={active ? "page" : undefined}
              >
                <Icon>{item.icon}</Icon>
                <span>{item.label}</span>
                {badge && (
                  <span className={`tpa-nav-badge tpa-nav-badge-${badge.tone}`} title={badge.label}>
                    {badge.count > 99 ? "99+" : badge.count}
                    <span className="tpa-sr-only"> ({badge.label})</span>
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="tpa-sidebar-bottom">
          <div className="tpa-account">
            <span className="tpa-avatar" aria-hidden="true">
              {initials}
            </span>
            <span className="tpa-account-text" title={email}>
              <span className="tpa-account-name">{name}</span>
              <span className="tpa-account-role">{secondLine}</span>
            </span>
          </div>

          <ThemeToggle />

          <button type="button" className="tpa-signout" onClick={onLogout}>
            <Icon>
              <path d="M15 4h4v16h-4" />
              <path d="M10 8l-4 4 4 4" />
              <path d="M6 12h10" />
            </Icon>
            Sign out
          </button>
        </div>
      </aside>
    </>
  );
}

export default Sidebar;
