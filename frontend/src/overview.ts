// overview-helpers-version: 1
import { useEffect, useSyncExternalStore } from "react";

const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL ||
  "http://localhost:8000"
).replace(/\/+$/, "");

const REFRESH_MS = 60_000;

export type DeviceState = {
  device_id: string;
  online: boolean;
  last_seen: string | null;
};

export type Overview = {
  devices: { total: number; online: number; offline: number; items: DeviceState[] };
  findings: { open: number; serious: number };
};

export type NavBadge = { count: number; tone: "warn" | "danger"; label: string };

// One shared copy of the numbers: the sidebar, the Home summary and the online dots all
// read it, and it is fetched once a minute no matter how many of them are on screen.
let current: Overview | null = null;
let currentToken: string | null = null;
let users = 0;
let timer: number | undefined;
let ticket = 0;
const listeners = new Set<() => void>();

function publish(next: Overview | null) {
  current = next;
  listeners.forEach((listener) => listener());
}

function valid(data: unknown): data is Overview {
  const d = data as Overview | null;
  return Boolean(
    d &&
      d.devices &&
      Array.isArray(d.devices.items) &&
      typeof d.devices.total === "number" &&
      typeof d.devices.online === "number" &&
      typeof d.devices.offline === "number" &&
      d.findings &&
      typeof d.findings.open === "number" &&
      typeof d.findings.serious === "number",
  );
}

export async function refreshOverview(): Promise<void> {
  const token = currentToken;

  if (!token) {
    return;
  }

  const mine = ++ticket;

  try {
    const response = await fetch(`${API_BASE_URL}/api/v1/notifications/overview`, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (!response.ok) {
      // An older server has no overview: show nothing rather than guess.
      if (mine === ticket && token === currentToken && response.status === 404) {
        publish(null);
      }
      return;
    }

    const data: unknown = await response.json();

    if (mine === ticket && token === currentToken && valid(data)) {
      publish(data);
    }
  } catch {
    // Keep what is shown. A network hiccup must never disturb the console.
  }
}

function start(token: string | null) {
  if (token !== currentToken) {
    currentToken = token;
    ticket++;
    publish(null);
  }

  users++;

  if (users === 1) {
    void refreshOverview();
    timer = window.setInterval(() => void refreshOverview(), REFRESH_MS);
  }
}

function stop() {
  users = Math.max(0, users - 1);

  if (users === 0 && timer !== undefined) {
    window.clearInterval(timer);
    timer = undefined;
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useOverview(token: string | null): Overview | null {
  const snapshot = useSyncExternalStore(subscribe, () => current);

  useEffect(() => {
    if (!token) {
      return;
    }

    start(token);
    return stop;
  }, [token]);

  // After signing out (or before signing in) nothing from a previous account is shown.
  return token && token === currentToken ? snapshot : null;
}

/** Numbers shown on sidebar items. Nothing is shown for zero. */
export function badgesFromOverview(
  overview: Overview | null,
): Partial<Record<"devices" | "file-activity", NavBadge>> {
  const badges: Partial<Record<"devices" | "file-activity", NavBadge>> = {};

  if (!overview) {
    return badges;
  }

  if (overview.devices.offline > 0) {
    const n = overview.devices.offline;
    badges.devices = { count: n, tone: "warn", label: n === 1 ? "1 PC offline" : `${n} PCs offline` };
  }

  if (overview.findings.open > 0) {
    const n = overview.findings.open;
    badges["file-activity"] = {
      count: n,
      tone: overview.findings.serious > 0 ? "danger" : "warn",
      label: n === 1 ? "1 open finding" : `${n} open findings`,
    };
  }

  return badges;
}

/** Test helper: forget everything. */
export function resetOverviewForTests() {
  if (timer !== undefined) {
    window.clearInterval(timer);
  }
  timer = undefined;
  users = 0;
  currentToken = null;
  current = null;
  ticket++;
  listeners.clear();
}
