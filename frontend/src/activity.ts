// activity-api-version: 1
const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL ||
  "http://localhost:8000"
).replace(/\/+$/, "");

export type ActivityEvent = {
  id: number;
  at: string | null;
  event_type: string;
  category: string;
  action: string;
  status: string;
  risk: string;
  message: string;
  device_id: string | null;
  device_name: string | null;
  actor: string | null;
};

export type EventPage = {
  items: ActivityEvent[];
  next_before_id: number | null;
  categories: string[];
};

export type EventFilters = {
  category: string;
  risk: string;
  q: string;
};

export type ShellSessionRow = {
  id: number;
  device_id: string;
  device_name: string;
  user: string | null;
  shell_type: string;
  status: string;
  started_at: string | null;
  ended_at: string | null;
  command_count: number;
};

export type SessionPage = {
  items: ShellSessionRow[];
  next_before_id: number | null;
  sees_all: boolean;
};

export type ShellCommandRecord = {
  id: number;
  command: string;
  status: string;
  exit_code: number | null;
  created_at: string | null;
  started_at: string | null;
  completed_at: string | null;
  stdout: string | null;
  stderr: string | null;
  output_cut: boolean;
};

export type SessionDetail = Omit<ShellSessionRow, "command_count"> & {
  commands: ShellCommandRecord[];
  commands_cut: boolean;
};

async function get<T>(path: string, token: string): Promise<T> {
  let response: Response;

  try {
    response = await fetch(`${API_BASE_URL}/api/v1/activity${path}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch {
    throw new Error("Could not reach the server. Check your connection and try again.");
  }

  if (!response.ok) {
    if (response.status === 404) {
      throw new Error("This server does not have the Activity page yet. Deploy the latest backend, then refresh.");
    }

    let message = `Something went wrong (${response.status}).`;

    try {
      const error = (await response.json()) as { detail?: unknown };

      if (typeof error.detail === "string" && error.detail) {
        message = error.detail;
      }
    } catch {
      // Keep the default message.
    }

    throw new Error(message);
  }

  return (await response.json()) as T;
}

export function getEvents(
  token: string,
  filters: EventFilters,
  beforeId: number | null,
): Promise<EventPage> {
  const params = new URLSearchParams({ limit: "50" });

  if (filters.category) params.set("category", filters.category);
  if (filters.risk) params.set("risk", filters.risk);
  if (filters.q.trim()) params.set("q", filters.q.trim());
  if (beforeId !== null) params.set("before_id", String(beforeId));

  return get<EventPage>(`/events?${params.toString()}`, token);
}

export function getShellSessions(token: string, beforeId: number | null): Promise<SessionPage> {
  const params = new URLSearchParams({ limit: "25" });

  if (beforeId !== null) params.set("before_id", String(beforeId));

  return get<SessionPage>(`/shell-sessions?${params.toString()}`, token);
}

export function getShellSession(token: string, id: number): Promise<SessionDetail> {
  return get<SessionDetail>(`/shell-sessions/${id}`, token);
}

/** One spreadsheet cell, safe against formulas ("=", "+", "-", "@") and quotes. */
function csvCell(value: string | number | null | undefined): string {
  let text = value === null || value === undefined ? "" : String(value);

  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }

  return `"${text.replace(/"/g, '""')}"`;
}

export function eventsToCsv(events: ActivityEvent[]): string {
  const header = ["When", "Event", "Category", "Message", "Device", "By", "Risk", "Result"];
  const rows = events.map((event) => [
    event.at,
    event.event_type,
    event.category,
    event.message,
    event.device_name ?? event.device_id,
    event.actor ?? "System",
    event.risk,
    event.status,
  ]);

  return [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}