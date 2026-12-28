// device-groups-api-version: 1
const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL ||
  "http://localhost:8000"
).replace(/\/+$/, "");

/** {device_id: group name}. A PC that is in no group is not listed. */
export type GroupMap = Record<string, string>;

export const NO_GROUP = "__none__";

/** The group list is a nice-to-have: an old server without it just means "no groups yet". */
export async function getDeviceGroups(token: string): Promise<GroupMap> {
  try {
    const response = await fetch(`${API_BASE_URL}/api/v1/device-groups`, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (!response.ok) {
      return {};
    }

    const data = await response.json();

    return data && typeof data.groups === "object" && data.groups !== null ? (data.groups as GroupMap) : {};
  } catch {
    return {};
  }
}

/** An empty name takes the PC out of its group. Returns the name the server kept. */
export async function setDeviceGroup(deviceId: string, groupName: string, token: string): Promise<string | null> {
  let response: Response;

  try {
    response = await fetch(`${API_BASE_URL}/api/v1/device-groups/${encodeURIComponent(deviceId)}`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ group_name: groupName.trim() || null }),
    });
  } catch {
    throw new Error("Could not reach the server. Check your connection and try again.");
  }

  if (!response.ok) {
    let message = `Could not save the group (${response.status}).`;

    if (response.status === 404) {
      message = "This server does not have groups yet. Deploy the latest backend, then refresh.";
    }

    try {
      const body = await response.json();

      if (typeof body.detail === "string") {
        message = body.detail;
      }
    } catch {
      // Keep the default message.
    }

    throw new Error(message);
  }

  const data = await response.json();

  return typeof data.group_name === "string" ? data.group_name : null;
}

/** The distinct group names, sorted, with how many PCs are in each. */
export function groupCounts(groups: GroupMap, deviceIds?: string[]): [string, number][] {
  const counts = new Map<string, number>();
  const allowed = deviceIds ? new Set(deviceIds) : null;

  for (const [deviceId, name] of Object.entries(groups)) {
    if (allowed && !allowed.has(deviceId)) {
      continue;
    }

    counts.set(name, (counts.get(name) ?? 0) + 1);
  }

  return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
}