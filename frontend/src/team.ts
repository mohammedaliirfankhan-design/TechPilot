// team-api-version: 1
const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL ||
  "http://localhost:8000"
).replace(/\/+$/, "");

export type PermissionRole = "OWNER" | "TECHNICIAN" | "VIEWER";

export type Member = {
  user_id: number;
  email: string;
  role: PermissionRole;
  joined_at: string | null;
  is_you: boolean;
  active: boolean;
};

export type PendingInvite = {
  id: number;
  email: string;
  role: string;
  expires_at: string;
  expired: boolean;
};

export type TeamData = { members: Member[]; invites: PendingInvite[] };

export type InviteResult = { id: number; email: string; role: string; link: string; emailed: boolean };

export const ROLE_LABELS: Record<string, string> = { OWNER: "Owner", TECHNICIAN: "Technician", VIEWER: "Viewer" };

export const ROLE_HELP: Record<string, string> = {
  TECHNICIAN: "Works on PCs: shells, remote sessions, renaming. Cannot run scripts or change settings, groups or the team.",
  VIEWER: "Looks only: devices, alerts, activity and reports. Cannot open shells or remote sessions.",
};

async function call<T>(path: string, token: string | null, method = "GET", body?: unknown): Promise<T> {
  let response: Response;

  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error("Could not reach the server. Check your connection and try again.");
  }

  if (!response.ok) {
    let message = `Something went wrong (${response.status}).`;

    const oldServer = response.status === 404 && path === "/api/v1/team";

    if (oldServer) {
      message = "This server does not have the team feature yet. Deploy the latest backend, then refresh.";
    }

    try {
      const error = (await response.json()) as { detail?: unknown };

      if (oldServer) {
        // keep the clearer message above
      } else if (typeof error.detail === "string" && error.detail) {
        message = error.detail;
      } else if (Array.isArray(error.detail) && response.status === 422) {
        message = "Check the email address and use a password of at least 8 characters.";
      }
    } catch {
      // Keep the default message.
    }

    throw new Error(message);
  }

  return (await response.json()) as T;
}

/** Owner, Technician or Viewer. Any problem (an older server) gives null and the console behaves as before. */
export async function fetchMyRole(token: string): Promise<PermissionRole | null> {
  try {
    const body = await call<{ role: string | null }>("/api/v1/team/me", token);

    return body.role === "OWNER" || body.role === "TECHNICIAN" || body.role === "VIEWER" ? body.role : null;
  } catch {
    return null;
  }
}

export const getTeam = (token: string) => call<TeamData>("/api/v1/team", token);

export const createMember = (token: string, email: string, role: string, password: string) =>
  call<{ user_id: number }>("/api/v1/team/members", token, "POST", { email, role, password });

export const createInvite = (token: string, email: string, role: string) =>
  call<InviteResult>("/api/v1/team/invites", token, "POST", { email, role });

export const cancelInvite = (token: string, id: number) =>
  call<{ status: string }>(`/api/v1/team/invites/${id}`, token, "DELETE");

export const changeRole = (token: string, userId: number, role: string) =>
  call<{ role: string }>(`/api/v1/team/members/${userId}`, token, "PATCH", { role });

export const setMemberPassword = (token: string, userId: number, password: string) =>
  call<{ status: string }>(`/api/v1/team/members/${userId}/password`, token, "PUT", { password });

export const removeMember = (token: string, userId: number) =>
  call<{ status: string }>(`/api/v1/team/members/${userId}`, token, "DELETE");

export const getInviteInfo = (inviteToken: string) =>
  call<{ email: string; role: string }>(`/api/v1/auth/invite-info?token=${encodeURIComponent(inviteToken)}`, null);

export const acceptInvite = (inviteToken: string, password: string) =>
  call<{ access_token: string }>("/api/v1/auth/accept-invite", null, "POST", { token: inviteToken, password });