import {
  useCallback,
  useEffect,
  useState,
} from "react";

import Home from "./pages/Home";
import Devices from "./pages/Devices";
import DeviceDetails from "./pages/DeviceDetails";
import NetworkSecurity from "./pages/NetworkSecurity";
import FileActivity from "./pages/FileActivity";
import Notifications from "./pages/Notifications";
import Activity from "./pages/Activity";
import Scripts from "./pages/Scripts";
import Reports from "./pages/Reports";
import Team from "./pages/Team";
import AcceptInvite from "./pages/AcceptInvite";
import { fetchMyRole } from "./team";
import type { PermissionRole } from "./team";
import Security from "./pages/Security";
import RemoteSession from "./pages/RemoteSession";
import Login from "./pages/login";
import CreateAccount from "./pages/CreateAccount";
import Landing from "./pages/Landing";

import Logo from "./components/Logo";
import Sidebar from "./components/Sidebar";
import Topbar from "./components/Topbar";

import {
  getCurrentUser,
} from "./api";

import type {
  User,
} from "./api";

import "./tokens.css";
import "./shell.css";

import { fetchAccountRole } from "./account";
import { badgesFromOverview, useOverview } from "./overview";
import type { AccountRole } from "./account";

type Page = "home" | "devices" | "network-security" | "file-activity" | "notifications" | "security" | "activity" | "scripts" | "reports" | "team";

type AuthScreen =
  | "login"
  | "register";

const TOKEN_KEY =
  "techpilot_access_token";

const pageTitles: Record<Page, string> = {
  home: "Home",
  devices: "Devices",
  "network-security": "Network security",
  "file-activity": "Files & downloads",
  notifications: "Notifications",
  security: "Account security",
  activity: "Activity",
  scripts: "Scripts",
  reports: "Reports",
  team: "Team",
};

const pageDescriptions: Record<Page, string> = {
  home: "An overview of your enrolled devices and their network findings.",
  devices: "Enrolled TechAIPILOT agents. Open a device to start a shell or a remote session.",
    "network-security": "Is each device safe, protected, and only talking to what it should?",
  "file-activity": "What is being downloaded to your devices and what is copied to USB drives. Only file names, sizes and sources are recorded, never what is inside the files.",
  notifications: "Choose which alerts are emailed to you, and when a quiet PC counts as a problem.",
  security: "Two-step sign-in for your account, and your recent sign-ins.",
  activity: "Everything done in your account, and the commands run in shell sessions.",
  scripts: "Save scripts and run one on several PCs at once.",
  reports: "Download your devices, alerts and activity as a spreadsheet (CSV) or a PDF.",
  team: "Who can sign in, and what each person may do.",
};

function App() {
  const remoteParams =
    new URLSearchParams(
      window.location.search,
    );

  const remoteSessionId =
    remoteParams.get(
      "remote_session",
    );

  // An invitation link (?invite=...) opens the "Join" page before anything else.
  const [inviteToken, setInviteToken] = useState<string | null>(() => remoteParams.get("invite"));

  const [token, setToken] =
    useState<string | null>(() =>
      localStorage.getItem(
        TOKEN_KEY,
      ),
    );

  const [currentUser, setCurrentUser] =
    useState<User | null>(null);

  const [authLoading, setAuthLoading] =
    useState(true);

  const [authScreen, setAuthScreen] =
    useState<AuthScreen>("login");

  const [showLanding, setShowLanding] =
    useState(true);

  const [page, setPage] =
    useState<Page>("home");

  const [query, setQuery] =
    useState("");

  const [selectedDeviceId, setSelectedDeviceId] =
    useState<string | null>(null);

  const [navOpen, setNavOpen] =
    useState(false);

  const [role, setRole] =
    useState<AccountRole | null>(null);

  const [myRole, setMyRole] = useState<PermissionRole | null>(null);

  const signedIn = Boolean(token && currentUser);

  // Owner or Member, shown under your name in the sidebar. Any problem: no role line.
  useEffect(() => {
    if (!token || !signedIn) {
      setRole(null);
      return;
    }

    let cancelled = false;

    void fetchAccountRole(token).then((value) => {
      if (!cancelled) {
        setRole(value);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [token, signedIn]);

  // Owner, Technician or Viewer decides which buttons are shown. The server enforces it as well.
  useEffect(() => {
    if (!token || !signedIn) {
      setMyRole(null);
      return;
    }

    let cancelled = false;

    void fetchMyRole(token).then((value) => {
      if (!cancelled) {
        setMyRole(value);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [token, signedIn]);

  // PCs offline and open findings, shown as small numbers in the sidebar.
  const overview = useOverview(signedIn ? token : null);

  useEffect(() => {
    let cancelled = false;

    const validateSession =
      async () => {
        const storedToken =
          localStorage.getItem(
            TOKEN_KEY,
          );

        if (!storedToken) {
          if (!cancelled) {
            setToken(null);
            setCurrentUser(null);
            setAuthLoading(false);
          }

          return;
        }

        try {
          const user =
            await getCurrentUser(
              storedToken,
            );

          if (cancelled) {
            return;
          }

          setToken(storedToken);
          setCurrentUser(user);
        } catch {
          localStorage.removeItem(
            TOKEN_KEY,
          );

          if (!cancelled) {
            setToken(null);
            setCurrentUser(null);
            setAuthScreen("login");
            setShowLanding(true);
          }
        } finally {
          if (!cancelled) {
            setAuthLoading(false);
          }
        }
      };

    void validateSession();

    return () => {
      cancelled = true;
    };
  }, []);

  const handleAuthenticated = (
    accessToken: string,
  ) => {
    localStorage.setItem(
      TOKEN_KEY,
      accessToken,
    );

    setToken(accessToken);

    void getCurrentUser(
      accessToken,
    )
      .then((user) => {
        setCurrentUser(user);
        setAuthLoading(false);
      })
      .catch(() => {
        localStorage.removeItem(
          TOKEN_KEY,
        );

        setToken(null);
        setCurrentUser(null);
        setAuthScreen("login");
        setShowLanding(true);
        setAuthLoading(false);
      });
  };

  const handleLogout = () => {
    localStorage.removeItem(
      TOKEN_KEY,
    );

    setToken(null);
    setCurrentUser(null);
    setSelectedDeviceId(null);
    setQuery("");
    setPage("home");
    setNavOpen(false);
    setAuthScreen("login");
    setShowLanding(true);
  };

  const handleNavigate = (
    nextPage: Page,
  ) => {
    setPage(nextPage);
    setQuery("");
    setSelectedDeviceId(null);
  };

  const handleOpenDevice = (
    deviceId: string,
  ) => {
    setPage("devices");
    setQuery("");
    setSelectedDeviceId(deviceId);
  };

  const closeNav = useCallback(
    () => setNavOpen(false),
    [],
  );

  if (authLoading) {
    return (
      <div className="tpa-loading" role="status">
        <Logo size={44} />
        <p>Checking your session…</p>
      </div>
    );
  }

  if (!token || !currentUser) {
    if (inviteToken) {
      const leaveInvite = () => {
        window.history.replaceState(null, "", window.location.pathname);
        setInviteToken(null);
      };

      return (
        <AcceptInvite
          inviteToken={inviteToken}
          onDone={(accessToken) => {
            leaveInvite();
            handleAuthenticated(accessToken);
          }}
          onCancel={() => {
            leaveInvite();
            setShowLanding(false);
            setAuthScreen("login");
          }}
        />
      );
    }

    if (showLanding) {
      return (
        <Landing
          onGetStarted={() => {
            setShowLanding(false);
            setAuthScreen("register");
          }}
          onLogin={() => {
            setShowLanding(false);
            setAuthScreen("login");
          }}
        />
      );
    }

    if (authScreen === "register") {
      return (
        <CreateAccount
          onRegisterSuccess={
            handleAuthenticated
          }
          onLogin={() => {
            setAuthScreen("login");
          }}
          onBack={() => setShowLanding(true)}
        />
      );
    }

    return (
      <Login
        onLoginSuccess={
          handleAuthenticated
        }
        onCreateAccount={() => {
          setAuthScreen("register");
        }}
        onBack={() => setShowLanding(true)}
      />
    );
  }

  if (
    remoteSessionId &&
    Number.isFinite(
      Number(remoteSessionId),
    )
  ) {
    return (
      <RemoteSession
        sessionId={Number(
          remoteSessionId,
        )}
        token={token}
      />
    );
  }

  const renderPage = () => {
    if (page === "home") {
      return (
        <Home
          token={token}
          onNavigate={handleNavigate}
          onOpenDevice={handleOpenDevice}
        />
      );
    }

    if (page === "notifications") {
      return <Notifications token={token} />;
    }

    if (page === "security") {
      return <Security token={token} />;
    }

    if (page === "activity") {
      return <Activity token={token} />;
    }

    if (page === "scripts") {
      return <Scripts token={token} />;
    }

    if (page === "reports") {
      return <Reports token={token} />;
    }

    if (page === "team") {
      return <Team token={token} />;
    }

    if (page === "file-activity") {
      return <FileActivity token={token} />;
    }
    if (page === "network-security") {
      return <NetworkSecurity token={token} />;
    }

    // details-permission: v1
    if (selectedDeviceId) {
      return (
        <DeviceDetails
          deviceId={selectedDeviceId}
          token={token}
          permission={myRole}
          onBack={() =>
            setSelectedDeviceId(null)
          }
        />
      );
    }

    return (
      <Devices
        searchQuery={query}
        token={token}
        permission={myRole}
        onDeviceSelect={
          setSelectedDeviceId
        }
      />
    );
  };

  return (
    <div className="tpa">
      <a className="tpa-skip" href="#tpa-content">
        Skip to content
      </a>

      <Sidebar
        page={page}
        email={currentUser.email}
        role={role}
        permission={myRole}
        badges={badgesFromOverview(overview)}
        mobileOpen={navOpen}
        onCloseMobile={closeNav}
        onNavigate={handleNavigate}
        onLogout={handleLogout}
      />

      <div className="tpa-main">
        <Topbar
          page={page === "security" || page === "activity" || page === "scripts" || page === "reports" || page === "team" ? "home" : page}
          title={pageTitles[page]}
          query={query}
          onQueryChange={setQuery}
          onOpenNav={() => setNavOpen(true)}
        />

        <main id="tpa-content" className="tpa-content">
          <header className="tpa-page-header">
            <h1>{pageTitles[page]}</h1>
            <p>{pageDescriptions[page]}</p>
          </header>

          {renderPage()}
        </main>
      </div>
    </div>
  );
}

export default App;
