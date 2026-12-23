// security-page: v1
import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { toString as qrToString } from "qrcode";

import {
  disableTwoFactor,
  enableTwoFactor,
  getSecurityStatus,
  newRecoveryCodes,
  startTwoFactorSetup,
} from "../security";
import type { SecurityStatus, SignInRecord, TwoFactorSetup } from "../security";

type SecurityProps = {
  token: string;
};

type Step = "idle" | "setup" | "codes" | "disable" | "renew";

const OUTCOMES: Record<string, { label: string; tone: "ok" | "bad" }> = {
  SUCCESS: { label: "Signed in", tone: "ok" },
  BAD_PASSWORD: { label: "Wrong password", tone: "bad" },
  BAD_CODE: { label: "Wrong code", tone: "bad" },
};

function whenText(value: string): string {
  // The server sends UTC times without a marker when the database drops it.
  const parsed = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(value) ? value : `${value}Z`);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString();
}

function groupSecret(secret: string): string {
  return secret.replace(/(.{4})/g, "$1 ").trim();
}

function Security({ token }: SecurityProps) {
  const [status, setStatus] = useState<SecurityStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [step, setStep] = useState<Step>("idle");
  const [setup, setSetup] = useState<TwoFactorSetup | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [codes, setCodes] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    setLoadError(null);

    try {
      setStatus(await getSecurityStatus(token));
    } catch (problem) {
      setLoadError(problem instanceof Error ? problem.message : "Could not load this page.");
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  const reset = () => {
    setStep("idle");
    setSetup(null);
    setQr(null);
    setCode("");
    setPassword("");
    setCodes([]);
    setSaved(false);
    setError("");
    setCopied(false);
  };

  const begin = async () => {
    setBusy(true);
    setError("");
    setNotice("");

    try {
      const started = await startTwoFactorSetup(token);
      setSetup(started);
      setCode("");
      setStep("setup");

      try {
        const svg = await qrToString(started.otpauth_uri, { type: "svg", margin: 1 });
        setQr(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
      } catch {
        // The key below can be typed in by hand.
        setQr(null);
      }
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not start the setup.");
    } finally {
      setBusy(false);
    }
  };

  const confirmSetup = async (event: FormEvent) => {
    event.preventDefault();

    if (!setup) {
      return;
    }

    setBusy(true);
    setError("");

    try {
      const result = await enableTwoFactor(token, setup.setup_token, code.trim());
      setCodes(result.recovery_codes);
      setSaved(false);
      setStep("codes");
      setSetup(null);
      setQr(null);
      setCode("");
      void load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not switch it on.");
    } finally {
      setBusy(false);
    }
  };

  const confirmChange = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");

    try {
      if (step === "disable") {
        await disableTwoFactor(token, password, code.trim());
        reset();
        setNotice("Two-step sign-in is off.");
      } else {
        const result = await newRecoveryCodes(token, password, code.trim());
        setCodes(result.recovery_codes);
        setSaved(false);
        setPassword("");
        setCode("");
        setStep("codes");
      }

      void load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not save the change.");
    } finally {
      setBusy(false);
    }
  };

  const copyCodes = async () => {
    try {
      await navigator.clipboard.writeText(codes.join("\n"));
      setCopied(true);
    } catch {
      setError("Could not copy. Select the codes and copy them by hand.");
    }
  };

  const downloadCodes = () => {
    const text =
      "TechAIPILOT recovery codes\n" +
      "Each code works once, in place of the code from your authenticator app.\n\n" +
      codes.join("\n") +
      "\n";
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "techaipilot-recovery-codes.txt";
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 10000);
  };

  if (loadError) {
    return (
      <div className="sc">
        <style>{STYLES}</style>
        <section className="tph-card">
          <p className="sc-error" role="alert">{loadError}</p>
          <button type="button" className="tpa-btn" onClick={() => void load()}>
            Try again
          </button>
        </section>
      </div>
    );
  }

  if (!status) {
    return (
      <div className="sc">
        <style>{STYLES}</style>
        <div className="tpa-skel-list" role="status" aria-label="Loading your security settings">
          <span className="tpa-skel tpa-skel-block" style={{ height: 150 }} />
          <span className="tpa-skel tpa-skel-block" style={{ height: 220 }} />
        </div>
      </div>
    );
  }

  const on = status.two_factor_enabled;

  return (
    <div className="sc">
      <style>{STYLES}</style>

      {notice && (
        <p className="sc-notice" role="status">
          {notice}
        </p>
      )}

      <section className="tph-card sc-card" aria-labelledby="sc-2fa-title">
        <div className="sc-row">
          <div>
            <h2 id="sc-2fa-title">Two-step sign-in</h2>
            <p className="sc-muted">
              {on
                ? "Signing in needs your password and a 6-digit code from your authenticator app."
                : "Add a 6-digit code from an authenticator app to your password, so a stolen password alone is not enough."}
            </p>
          </div>
          <span className={`sc-pill ${on ? "sc-pill-ok" : "sc-pill-off"}`}>{on ? "On" : "Off"}</span>
        </div>

        {step === "idle" && !on && (
          <div className="sc-actions">
            <button type="button" className="tpa-btn tpa-btn-primary" disabled={busy} onClick={() => void begin()}>
              {busy ? "Starting..." : "Set up two-step sign-in"}
            </button>
          </div>
        )}

        {step === "idle" && on && (
          <>
            <p className="sc-muted">
              Recovery codes left: <strong>{status.recovery_codes_left}</strong>
              {status.recovery_codes_left <= 2 ? " - get new ones soon." : "."}
            </p>
            <div className="sc-actions">
              <button
                type="button"
                className="tpa-btn"
                onClick={() => {
                  reset();
                  setStep("renew");
                }}
              >
                Get new recovery codes
              </button>
              <button
                type="button"
                className="tpa-btn"
                onClick={() => {
                  reset();
                  setStep("disable");
                }}
              >
                Turn off
              </button>
            </div>
          </>
        )}

        {step === "setup" && setup && (
          <form className="sc-form" onSubmit={(event) => void confirmSetup(event)}>
            <ol className="sc-steps">
              <li>
                Install an authenticator app on your phone (Microsoft Authenticator, Google Authenticator or Authy).
              </li>
              <li>Add an account in the app and scan this picture.</li>
            </ol>

            <div className="sc-qr-row">
              {qr ? (
                <img className="sc-qr" src={qr} width={184} height={184} alt="QR code for your authenticator app" />
              ) : (
                <p className="sc-muted">The picture could not be drawn. Use the key instead.</p>
              )}

              <div className="sc-key">
                <span>Cannot scan? Type this key into the app:</span>
                <code>{groupSecret(setup.secret)}</code>
              </div>
            </div>

            <div className="sc-field">
              <label htmlFor="sc-setup-code">Then enter the 6-digit code the app shows</label>
              <input
                id="sc-setup-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={7}
                value={code}
                onChange={(event) => setCode(event.target.value)}
                disabled={busy}
                autoFocus
              />
            </div>

            {error && (
              <p className="sc-error" role="alert">
                {error}
              </p>
            )}

            <div className="sc-actions">
              <button type="submit" className="tpa-btn tpa-btn-primary" disabled={busy || code.trim().length < 6}>
                {busy ? "Checking..." : "Switch on"}
              </button>
              <button type="button" className="tpa-btn" disabled={busy} onClick={reset}>
                Cancel
              </button>
            </div>
          </form>
        )}

        {step === "codes" && (
          <div className="sc-form">
            <h3>Save your recovery codes</h3>
            <p className="sc-muted">
              If you lose your phone, each of these codes lets you sign in once, in place of the app code. They are
              shown only now. Keep them somewhere safe, for example in a password manager.
            </p>

            <ul className="sc-codes" aria-label="Recovery codes">
              {codes.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>

            <div className="sc-actions">
              <button type="button" className="tpa-btn" onClick={() => void copyCodes()}>
                {copied ? "Copied" : "Copy"}
              </button>
              <button type="button" className="tpa-btn" onClick={downloadCodes}>
                Download as text
              </button>
            </div>

            {error && (
              <p className="sc-error" role="alert">
                {error}
              </p>
            )}

            <label className="sc-check">
              <input type="checkbox" checked={saved} onChange={(event) => setSaved(event.target.checked)} />I have saved
              these codes
            </label>

            <div className="sc-actions">
              <button
                type="button"
                className="tpa-btn tpa-btn-primary"
                disabled={!saved}
                onClick={() => {
                  reset();
                  setNotice("Two-step sign-in is on.");
                }}
              >
                Done
              </button>
            </div>
          </div>
        )}

        {(step === "disable" || step === "renew") && (
          <form className="sc-form" onSubmit={(event) => void confirmChange(event)}>
            <h3>{step === "disable" ? "Turn off two-step sign-in" : "Get new recovery codes"}</h3>
            <p className="sc-muted">
              Confirm with your password and a code from your app (or an unused recovery code).
              {step === "renew" ? " The old recovery codes stop working." : ""}
            </p>

            <div className="sc-field">
              <label htmlFor="sc-password">Password</label>
              <input
                id="sc-password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                disabled={busy}
                autoFocus
              />
            </div>

            <div className="sc-field">
              <label htmlFor="sc-code">Code</label>
              <input
                id="sc-code"
                autoComplete="one-time-code"
                value={code}
                onChange={(event) => setCode(event.target.value)}
                disabled={busy}
              />
            </div>

            {error && (
              <p className="sc-error" role="alert">
                {error}
              </p>
            )}

            <div className="sc-actions">
              <button type="submit" className="tpa-btn tpa-btn-primary" disabled={busy || !password || !code.trim()}>
                {busy ? "Checking..." : step === "disable" ? "Turn off" : "Get new codes"}
              </button>
              <button type="button" className="tpa-btn" disabled={busy} onClick={reset}>
                Cancel
              </button>
            </div>
          </form>
        )}

        {step === "idle" && error && (
          <p className="sc-error" role="alert">
            {error}
          </p>
        )}
      </section>

      <section className="tph-card sc-card" aria-labelledby="sc-history-title">
        <h2 id="sc-history-title">Recent sign-ins</h2>
        <p className="sc-muted">
          Sign-ins to your own account. If you see one you do not recognise, change your password and switch on
          two-step sign-in.
        </p>

        {status.sign_ins.length === 0 ? (
          <p className="sc-muted">Nothing recorded yet. Sign-ins from now on appear here for 90 days.</p>
        ) : (
          <div className="sc-table-wrap">
            <table className="sc-table">
              <thead>
                <tr>
                  <th scope="col">When</th>
                  <th scope="col">Result</th>
                  <th scope="col">Browser</th>
                  <th scope="col">IP address</th>
                </tr>
              </thead>
              <tbody>
                {status.sign_ins.map((item: SignInRecord) => {
                  const outcome = OUTCOMES[item.outcome] ?? { label: item.outcome, tone: "bad" as const };

                  return (
                    <tr key={item.id}>
                      <td>{whenText(item.at)}</td>
                      <td>
                        <span className={`sc-pill sc-pill-${outcome.tone}`}>{outcome.label}</span>
                        {item.new_device && <span className="sc-pill sc-pill-new">New device</span>}
                      </td>
                      <td>{item.browser ?? "Unknown"}</td>
                      <td>{item.ip ?? "Unknown"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

export default Security;

/* Scoped styles; colours follow the console theme tokens. */
const STYLES = `
.sc { display: flex; flex-direction: column; gap: 20px; max-width: 860px; }
.sc h2 { margin: 0 0 4px; }
.sc h3 { margin: 18px 0 0; font-size: 1rem; }
.sc .sc-muted { margin: 4px 0 0; color: var(--tp-text-muted, #9aa8b6); font-size: 0.9rem; line-height: 1.5; }
.sc .sc-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
.sc .sc-actions { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 16px; }
.sc .sc-form { display: flex; flex-direction: column; gap: 4px; margin-top: 6px; }
.sc .sc-error { margin: 12px 0 0; color: var(--tp-danger-text, #f5a39c); line-height: 1.5; }
.sc .sc-notice { margin: 0; padding: 12px 16px; border-radius: 12px; border: 1px solid var(--tp-accent, #3fc28f); background: var(--tp-tint, rgba(255,255,255,0.03)); color: var(--tp-text, #e7edf3); }
.sc .sc-steps { margin: 14px 0 4px; padding-left: 20px; color: var(--tp-text-soft, #c3cdd8); line-height: 1.6; }
.sc .sc-qr-row { display: flex; flex-wrap: wrap; align-items: center; gap: 20px; margin: 10px 0 6px; }
.sc .sc-qr { background: #ffffff; padding: 8px; border-radius: 12px; max-width: 100%; height: auto; }
.sc .sc-key { display: flex; flex-direction: column; gap: 6px; min-width: 0; flex: 1 1 220px; color: var(--tp-text-muted, #9aa8b6); font-size: 0.86rem; }
.sc .sc-key code { display: block; padding: 10px 12px; border-radius: 10px; border: 1px solid var(--tp-line-soft, #1e2b3a); background: var(--tp-inset, rgba(0,0,0,0.18)); color: var(--tp-text, #e7edf3); font-size: 0.95rem; letter-spacing: 0.06em; overflow-wrap: anywhere; user-select: all; }
.sc .sc-field { display: flex; flex-direction: column; gap: 6px; margin-top: 14px; max-width: 360px; }
.sc .sc-field > label { font-weight: 600; font-size: 0.9rem; }
.sc input[type="text"], .sc input[type="password"], .sc input:not([type]) { padding: 10px 12px; border-radius: 10px; border: 1px solid var(--tp-line-strong, #2e3e52); background: var(--tp-bg, #0b1118); color: inherit; font: inherit; }
.sc input:focus-visible, .sc button:focus-visible { outline: 2px solid var(--tp-accent, #3fc28f); outline-offset: 2px; }
.sc .sc-codes { list-style: none; margin: 14px 0 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 8px; }
.sc .sc-codes li { padding: 9px 12px; border-radius: 10px; border: 1px solid var(--tp-line-soft, #1e2b3a); background: var(--tp-inset, rgba(0,0,0,0.18)); font-family: ui-monospace, Consolas, monospace; font-size: 0.95rem; letter-spacing: 0.04em; text-align: center; user-select: all; }
.sc .sc-check { display: flex; align-items: center; gap: 10px; margin-top: 16px; font-weight: 600; }
.sc .sc-pill { display: inline-block; padding: 2px 10px; border-radius: 999px; border: 1px solid; font-size: 0.8rem; font-weight: 600; white-space: nowrap; }
.sc .sc-pill + .sc-pill { margin-left: 6px; }
.sc .sc-pill-ok { border-color: rgba(63,194,143,0.4); background: rgba(63,194,143,0.12); color: var(--tp-accent-text, #7fe0b8); }
.sc .sc-pill-bad { border-color: rgba(240,106,106,0.5); background: rgba(240,106,106,0.14); color: var(--tp-danger-text, #f5a39c); }
.sc .sc-pill-off { border-color: var(--tp-line-strong, #2e3e52); color: var(--tp-text-muted, #9aa8b6); }
.sc .sc-pill-new { border-color: rgba(233,180,76,0.5); background: rgba(233,180,76,0.12); color: var(--tp-warn-text, #e9b44c); }
.sc .sc-table-wrap { margin-top: 14px; overflow-x: auto; }
.sc .sc-table { width: 100%; border-collapse: collapse; font-size: 0.9rem; }
.sc .sc-table th { text-align: left; padding: 8px 12px 8px 0; color: var(--tp-text-muted, #9aa8b6); font-weight: 600; border-bottom: 1px solid var(--tp-line-soft, #1e2b3a); white-space: nowrap; }
.sc .sc-table td { padding: 10px 12px 10px 0; border-bottom: 1px solid var(--tp-line-soft, #1e2b3a); vertical-align: top; }
@media (max-width: 640px) { .sc .sc-qr-row { justify-content: center; } .sc .sc-actions .tpa-btn { flex: 1 1 auto; } }
`;