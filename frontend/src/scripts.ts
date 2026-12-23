// scripts-api-version: 1
const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL ||
  "http://localhost:8000"
).replace(/\/+$/, "");

export type SavedScript = {
  id: number;
  name: string;
  shell_type: "POWERSHELL" | "CMD" | string;
  body: string;
  updated_at: string | null;
};

export type ScriptInput = {
  name: string;
  shell_type: string;
  body: string;
};

async function call<T>(path: string, token: string, method: string, body?: unknown): Promise<T> {
  let response: Response;

  try {
    response = await fetch(`${API_BASE_URL}/api/v1/scripts${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error("Could not reach the server. Check your connection and try again.");
  }

  if (!response.ok) {
    if (response.status === 404 && path === "") {
      throw new Error("This server does not have scripts yet. Deploy the latest backend, then refresh.");
    }

    let message = `Something went wrong (${response.status}).`;

    try {
      const error = (await response.json()) as { detail?: unknown };

      if (typeof error.detail === "string" && error.detail) {
        message = error.detail;
      } else if (Array.isArray(error.detail) && response.status === 422) {
        message = "Check the name and the script: both are needed, and the script can be up to 8,192 characters.";
      }
    } catch {
      // Keep the default message.
    }

    throw new Error(message);
  }

  return (await response.json()) as T;
}

export async function listScripts(token: string): Promise<SavedScript[]> {
  const result = await call<{ items: SavedScript[] }>("", token, "GET");
  return result.items;
}

export function createScript(token: string, input: ScriptInput): Promise<SavedScript> {
  return call<SavedScript>("", token, "POST", input);
}

export function updateScript(token: string, id: number, input: ScriptInput): Promise<SavedScript> {
  return call<SavedScript>(`/${id}`, token, "PUT", input);
}

export async function deleteScript(token: string, id: number): Promise<void> {
  await call<unknown>(`/${id}`, token, "DELETE");
}

/** One audit entry when a run starts. A problem here never stops the run. */
export async function logBulkRun(
  token: string,
  info: { name: string | null; shell_type: string; device_count: number },
): Promise<void> {
  try {
    await call<unknown>("/run-log", token, "POST", info);
  } catch {
    // The commands themselves are audited one by one anyway.
  }
}

export type OnlineMap = Record<string, boolean>;

/** Which PCs have reported recently. Any problem gives null, and the page then allows every PC. */
export async function fetchOnline(token: string): Promise<OnlineMap | null> {
  try {
    const response = await fetch(`${API_BASE_URL}/api/v1/notifications/overview`, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (!response.ok) {
      return null;
    }

    const body = (await response.json()) as {
      devices?: { items?: { device_id: string; online: boolean }[] };
    };
    const items = body.devices?.items;

    if (!Array.isArray(items)) {
      return null;
    }

    const map: OnlineMap = {};

    for (const item of items) {
      map[item.device_id] = Boolean(item.online);
    }

    return map;
  } catch {
    return null;
  }
}