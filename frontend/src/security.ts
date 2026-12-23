// security-api-version: 1
const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL ||
  "http://localhost:8000"
).replace(/\/+$/, "");

export type SignInRecord = {
  id: number;
  at: string;
  outcome: "SUCCESS" | "BAD_PASSWORD" | "BAD_CODE" | string;
  browser: string | null;
  ip: string | null;
  new_device: boolean;
};

export type SecurityStatus = {
  two_factor_enabled: boolean;
  enabled_at: string | null;
  recovery_codes_left: number;
  sign_ins: SignInRecord[];
};

export type TwoFactorSetup = {
  secret: string;
  otpauth_uri: string;
  setup_token: string;
};

async function call<T>(
  path: string,
  token: string,
  method: "GET" | "POST",
  body?: unknown,
): Promise<T> {
  let response: Response;

  try {
    response = await fetch(`${API_BASE_URL}/api/v1/account/security${path}`, {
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
    let message = `Something went wrong (${response.status}).`;

    try {
      const error = (await response.json()) as { detail?: unknown };

      if (typeof error.detail === "string" && error.detail) {
        message = error.detail;
      }
    } catch {
      // Keep the default message.
    }

    if (response.status === 404) {
      message = "This server does not have two-step sign-in yet. Deploy the latest backend, then refresh.";
    }

    throw new Error(message);
  }

  return (await response.json()) as T;
}

export function getSecurityStatus(token: string): Promise<SecurityStatus> {
  return call<SecurityStatus>("", token, "GET");
}

export function startTwoFactorSetup(token: string): Promise<TwoFactorSetup> {
  return call<TwoFactorSetup>("/two-factor/setup", token, "POST");
}

export function enableTwoFactor(
  token: string,
  setupToken: string,
  code: string,
): Promise<{ enabled: boolean; recovery_codes: string[] }> {
  return call("/two-factor/enable", token, "POST", { setup_token: setupToken, code });
}

export function disableTwoFactor(
  token: string,
  password: string,
  code: string,
): Promise<{ enabled: boolean }> {
  return call("/two-factor/disable", token, "POST", { password, code });
}

export function newRecoveryCodes(
  token: string,
  password: string,
  code: string,
): Promise<{ recovery_codes: string[] }> {
  return call("/two-factor/recovery-codes", token, "POST", { password, code });
}