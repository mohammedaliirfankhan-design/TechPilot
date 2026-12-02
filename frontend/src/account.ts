// account-helpers-version: 1
const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL ||
  "http://localhost:8000"
).replace(/\/+$/, "");

export type AccountRole = "owner" | "member";

/**
 * A readable name taken from the login email, because accounts only store an
 * email address: "uzaif.khan@company.com" becomes "Uzaif Khan".
 */
export function displayNameFromEmail(email: string): string {
  const local = (email.split("@")[0] ?? "").split("+")[0].trim();

  const words = local
    .split(/[._-]+/)
    .map((part) => part.replace(/\d+/g, ""))
    .filter((part) => part.length > 0)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase());

  if (words.length > 0) {
    return words.join(" ");
  }

  return local || email.trim() || "Account";
}

export function initialsFor(name: string): string {
  const words = name.split(/\s+/).filter(Boolean);

  if (words.length >= 2) {
    return (words[0].charAt(0) + words[1].charAt(0)).toUpperCase();
  }

  return name.replace(/\s+/g, "").slice(0, 2).toUpperCase() || "?";
}

/**
 * Asks the server whether this login is the account owner. Any problem (an older
 * server, a network error) gives null, and the sidebar then simply shows no role.
 */
export async function fetchAccountRole(token: string): Promise<AccountRole | null> {
  try {
    const response = await fetch(`${API_BASE_URL}/api/v1/notifications/whoami`, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (!response.ok) {
      return null;
    }

    const body = (await response.json()) as { role?: unknown };
    return body.role === "owner" || body.role === "member" ? body.role : null;
  } catch {
    return null;
  }
}
