// notifications-page: v9
import { useCallback, useEffect, useMemo, useState } from "react";

const NOTICE_SECONDS = 6;

const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL ||
  "http://localhost:8000"
).replace(/\/+$/, "");

type Category = "files" | "firewall" | "websites" | "offline" | "resources" | "network";

type Settings = {
  email_enabled: boolean;
  notify_email: string | null;
  categories: Record<Category, boolean>;
  timezone: string;
  work_days: number[];
  work_start: string;
  work_end: string;
  offline_minutes: number;
  reputation_enabled: boolean;
  // Absent on a server that has not been updated yet.
  signin_alerts_enabled?: boolean;
  // Absent on a server that has not been updated yet.
  resource_disk_percent?: number;
  resource_cpu_percent?: number;
  resource_memory_percent?: number;
  resource_minutes?: number;
};

type View = {
  settings: Settings;
  can_edit: boolean;
  login_email: string | null;
  sends_to: string | null;
  email: {
    configured: boolean;
    last_sent_at: string | null;
    last_error: string | null;
  };
  // Absent on a server that has not been updated yet.
  reputation?: {
    configured: boolean;
    enabled: boolean;
    files_seen: number;
    files_checked: number;
    last_checked_at: string | null;
    known_malware_found: number;
    last_error: string | null;
  };
};

type NotificationsProps = {
  token: string;
};

const KINDS: { key: Category; title: string; text: string }[] = [
  {
    key: "files",
    title: "Files and USB drives",
    text: "A risky download, a file known to be malware, a program or script copied to a USB drive, or a large copy to a USB drive.",
  },
  {
    key: "firewall",
    title: "Firewall switched off",
    text: "Windows Firewall is off, or only partly on, on one of your PCs.",
  },
  {
    key: "websites",
    title: "Dangerous websites",
    text: "A PC connects to a website that is listed as dangerous (malware or phishing).",
  },
  {
    key: "offline",
    title: "A PC goes quiet",
    text: "A PC that was working today stops reporting during working hours. You also get a note when it is back.",
  },
  {
    key: "resources",
    title: "Disk, CPU and memory",
    text: "A PC's disk is nearly full, or its CPU or memory stays high for several minutes. You set the limits below.",
  },
  {
    key: "network",
    title: "New open ports",
    text: "A PC starts listening on a network port it has not had open in the last two weeks. This can be a new program, or something that should not be there.",
  },
];

const PERCENT_CHOICES = [70, 75, 80, 85, 90, 95, 98];
const RESOURCE_MINUTE_CHOICES = [5, 10, 15, 30, 60];

function withCurrent(choices: number[], current: number): number[] {
  return choices.includes(current) ? choices : [...choices, current].sort((a, b) => a - b);
}

const DAYS: { value: number; short: string; long: string }[] = [
  { value: 1, short: "Mon", long: "Monday" },
  { value: 2, short: "Tue", long: "Tuesday" },
  { value: 3, short: "Wed", long: "Wednesday" },
  { value: 4, short: "Thu", long: "Thursday" },
  { value: 5, short: "Fri", long: "Friday" },
  { value: 6, short: "Sat", long: "Saturday" },
  { value: 7, short: "Sun", long: "Sunday" },
];

const QUIET_CHOICES = [30, 60, 90, 120, 180, 240, 360, 720];

const FALLBACK_ZONES = [
  "Asia/Kolkata",
  "UTC",
  "Europe/London",
  "Europe/Berlin",
  "Asia/Dubai",
  "Asia/Singapore",
  "America/New_York",
  "America/Chicago",
  "America/Los_Angeles",
  "Australia/Sydney",
];

function timeZones(current: string): string[] {
  let zones: string[] = [];

  try {
    const lister = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf;
    zones = lister ? lister("timeZone") : [];
  } catch {
    zones = [];
  }

  if (zones.length === 0) {
    zones = FALLBACK_ZONES;
  }

  return zones.includes(current) ? zones : [current, ...zones];
}

function describeMinutes(minutes: number): string {
  if (minutes < 60) {
    return `${minutes} minutes`;
  }

  const hours = minutes / 60;
  return Number.isInteger(hours) ? `${hours} hour${hours === 1 ? "" : "s"}` : `${minutes} minutes`;
}

function sameSettings(a: Settings, b: Settings): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

async function readMessage(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { detail?: unknown };

    if (typeof body.detail === "string" && body.detail) {
      return body.detail;
    }
  } catch {
    // not JSON: use the fallback
  }

  return fallback;
}

function Notifications({ token }: NotificationsProps) {
  const [view, setView] = useState<View | null>(null);
  const [draft, setDraft] = useState<Settings | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [checking, setChecking] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const headers = useMemo(
    () => ({ Authorization: `Bearer ${token}`, "Content-Type": "application/json" }),
    [token],
  );

  const load = useCallback(async () => {
    setLoadError(null);

    try {
      const response = await fetch(`${API_BASE_URL}/api/v1/notifications/settings`, { headers });

      if (response.status === 404) {
        setLoadError("This version of the server does not have notification settings yet. Deploy the latest backend, then refresh.");
        return;
      }

      if (!response.ok) {
        setLoadError(await readMessage(response, "Could not load your notification settings."));
        return;
      }

      const data = (await response.json()) as View;
      setView(data);
      setDraft(data.settings);
    } catch {
      setLoadError("Could not reach the server. Check your connection, then try again.");
    }
  }, [headers]);

  useEffect(() => {
    void load();
  }, [load]);

  const zones = useMemo(() => timeZones(draft?.timezone ?? "Asia/Kolkata"), [draft?.timezone]);

  // A success message fades away by itself; an error stays until it is closed or you act again.
  useEffect(() => {
    if (!notice || notice.kind !== "ok") {
      return;
    }

    const timer = window.setTimeout(() => setNotice(null), NOTICE_SECONDS * 1000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const hasUnsaved = Boolean(view && draft && view.can_edit && !sameSettings(draft, view.settings));

  // Closing the tab with unsaved changes asks first.
  useEffect(() => {
    if (!hasUnsaved) {
      return;
    }

    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };

    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasUnsaved]);

  if (loadError) {
    return (
      <div className="np">
        <style>{STYLES}</style>
        <section className="tph-card">
          <p className="np-error" role="alert">{loadError}</p>
          <button type="button" className="tpa-btn" onClick={() => void load()}>
            Try again
          </button>
        </section>
      </div>
    );
  }

  if (!view || !draft) {
    return (
      <div className="np">
        <style>{STYLES}</style>
        <div className="tpa-skel-list" role="status" aria-label="Loading your notification settings">
          <span className="tpa-skel tpa-skel-block" style={{ height: 120 }} />
          <span className="tpa-skel tpa-skel-block" style={{ height: 180 }} />
          <span className="tpa-skel tpa-skel-block" style={{ height: 120 }} />
        </div>
      </div>
    );
  }

  const canEdit = view.can_edit;
  const dirty = !sameSettings(draft, view.settings);
  const busy = saving || testing || checking;

  const change = (patch: Partial<Settings>) => {
    setNotice(null);
    setDraft({ ...draft, ...patch });
  };

  const toggleDay = (value: number) => {
    const has = draft.work_days.includes(value);

    if (has && draft.work_days.length === 1) {
      setNotice({ kind: "error", text: "Keep at least one working day." });
      return;
    }

    change({
      work_days: has
        ? draft.work_days.filter((day) => day !== value)
        : [...draft.work_days, value].sort((a, b) => a - b),
    });
  };

  const save = async () => {
    setSaving(true);
    setNotice(null);

    try {
      const response = await fetch(`${API_BASE_URL}/api/v1/notifications/settings`, {
        method: "PUT",
        headers,
        body: JSON.stringify({
          ...draft,
          notify_email: draft.notify_email && draft.notify_email.trim() ? draft.notify_email.trim() : null,
        }),
      });

      if (!response.ok) {
        setNotice({ kind: "error", text: await readMessage(response, "Could not save your settings. Try again.") });
        return;
      }

      const data = (await response.json()) as View;
      setView(data);
      setDraft(data.settings);
      setNotice({ kind: "ok", text: "Saved." });
    } catch {
      setNotice({ kind: "error", text: "Could not reach the server. Your changes are not saved yet." });
    } finally {
      setSaving(false);
    }
  };

  const sendTest = async () => {
    setTesting(true);
    setNotice(null);

    try {
      const response = await fetch(`${API_BASE_URL}/api/v1/notifications/test`, { method: "POST", headers });

      if (!response.ok) {
        setNotice({ kind: "error", text: await readMessage(response, "The test email could not be sent.") });
        return;
      }

      setNotice({ kind: "ok", text: `Test email sent to ${view.sends_to ?? "your address"}. It can take a minute to arrive.` });
    } catch {
      setNotice({ kind: "error", text: "Could not reach the server." });
    } finally {
      setTesting(false);
    }
  };

  const checkConnection = async () => {
    setChecking(true);
    setNotice(null);

    try {
      const response = await fetch(`${API_BASE_URL}/api/v1/notifications/reputation/test`, { method: "POST", headers });

      if (!response.ok) {
        setNotice({ kind: "error", text: await readMessage(response, "The connection test failed.") });
        return;
      }

      setNotice({ kind: "ok", text: "The connection to the malware list works." });
    } catch {
      setNotice({ kind: "error", text: "Could not reach the server." });
    } finally {
      setChecking(false);
    }
  };

  const reputation = view.reputation;

  const discard = () => {
    setDraft(view.settings);
    setNotice(null);
  };

  const testDisabled = !canEdit || !view.email.configured || dirty || busy || !view.sends_to;

  return (
    <div className="np">
      <style>{STYLES}</style>

      {notice && (
        <div
          className={`np-toast ${notice.kind === "ok" ? "np-toast-ok" : "np-toast-error"}`}
          role={notice.kind === "ok" ? "status" : "alert"}
        >
          <span>{notice.text}</span>
          <button type="button" className="np-toast-close" aria-label="Dismiss this message" onClick={() => setNotice(null)}>
            ×
          </button>
        </div>
      )}

      {!canEdit && (
        <p className="np-banner">
          Only the account owner can change these settings. You can see what is set.
        </p>
      )}

      {!view.email.configured && (
        <p className="np-banner">
          Sending email is not set up on the server yet. You can choose your settings now; emails start as soon as the
          administrator finishes the mail setup.
        </p>
      )}

      {canEdit && view.email.last_error && (
        <p className="np-banner np-banner-warn" role="alert">
          The last email could not be sent: {view.email.last_error}
        </p>
      )}

      <section className="tph-card np-card" aria-labelledby="np-email-title">
        <div className="np-row">
          <div>
            <h2 id="np-email-title">Email alerts</h2>
            <p className="np-muted">
              {draft.email_enabled
                ? `Alerts are emailed to ${view.sends_to ?? "your address"}.`
                : "Nothing is emailed until you switch this on."}
            </p>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={draft.email_enabled}
            aria-label="Send me email alerts"
            className={`np-switch ${draft.email_enabled ? "is-on" : ""}`}
            disabled={!canEdit || busy}
            onClick={() => change({ email_enabled: !draft.email_enabled })}
          >
            <span />
          </button>
        </div>

        <div className="np-field">
          <label htmlFor="np-address">Send alerts to</label>
          <input
            id="np-address"
            type="email"
            aria-describedby="np-address-help"
            value={draft.notify_email ?? ""}
            placeholder={view.login_email ?? "your email address"}
            disabled={!canEdit || busy}
            onChange={(event) => change({ notify_email: event.target.value })}
            autoComplete="off"
          />
          <small id="np-address-help">
            {view.login_email
              ? `Leave empty to use your login email (${view.login_email}).`
              : "Leave empty to use your login email."}
          </small>
        </div>

        {canEdit && (
          <div className="np-actions np-actions-inline">
            <button
              type="button"
              className="tpa-btn"
              disabled={testDisabled}
              title={dirty ? "Save your changes first, then send a test." : undefined}
              onClick={() => void sendTest()}
            >
              {testing ? "Sending…" : "Send a test email"}
            </button>
          </div>
        )}
      </section>

      <section className="tph-card np-card" aria-labelledby="np-kinds-title">
        <h2 id="np-kinds-title">What should we email you about?</h2>
        <p className="np-muted">Only the kinds you switch on are sent. Everything starts off.</p>

        <ul className="np-kinds">
          {KINDS.filter((kind) => kind.key in draft.categories).map((kind) => (
            <li key={kind.key}>
              <div>
                <strong id={`np-kind-${kind.key}`}>{kind.title}</strong>
                <span>{kind.text}</span>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={draft.categories[kind.key]}
                aria-labelledby={`np-kind-${kind.key}`}
                className={`np-switch ${draft.categories[kind.key] ? "is-on" : ""}`}
                disabled={!canEdit || busy}
                onClick={() =>
                  change({ categories: { ...draft.categories, [kind.key]: !draft.categories[kind.key] } })
                }
              >
                <span />
              </button>
            </li>
          ))}
        </ul>
      </section>

      {draft.resource_disk_percent !== undefined && "resources" in draft.categories && (
        <section className="tph-card np-card" aria-labelledby="np-res-title">
          <h2 id="np-res-title">Disk, CPU and memory limits</h2>
          <p className="np-muted">
            Used by &ldquo;Disk, CPU and memory&rdquo; above. CPU and memory only count when they stay over the limit for the whole
            time you choose, so a short busy moment is ignored. You get at most one alert per PC per problem per day.
          </p>

          <div className="np-grid">
            <div className="np-field">
              <label htmlFor="np-res-disk">Disk is full at</label>
              <select
                id="np-res-disk"
                value={draft.resource_disk_percent}
                disabled={!canEdit || busy}
                onChange={(event) => change({ resource_disk_percent: Number(event.target.value) })}
              >
                {withCurrent(PERCENT_CHOICES, draft.resource_disk_percent).map((value) => (
                  <option key={value} value={value}>
                    {value}% full
                  </option>
                ))}
              </select>
            </div>

            <div className="np-field">
              <label htmlFor="np-res-cpu">CPU is high at</label>
              <select
                id="np-res-cpu"
                value={draft.resource_cpu_percent ?? 90}
                disabled={!canEdit || busy}
                onChange={(event) => change({ resource_cpu_percent: Number(event.target.value) })}
              >
                {withCurrent(PERCENT_CHOICES, draft.resource_cpu_percent ?? 90).map((value) => (
                  <option key={value} value={value}>
                    {value}% or more
                  </option>
                ))}
              </select>
            </div>

            <div className="np-field">
              <label htmlFor="np-res-mem">Memory is high at</label>
              <select
                id="np-res-mem"
                value={draft.resource_memory_percent ?? 90}
                disabled={!canEdit || busy}
                onChange={(event) => change({ resource_memory_percent: Number(event.target.value) })}
              >
                {withCurrent(PERCENT_CHOICES, draft.resource_memory_percent ?? 90).map((value) => (
                  <option key={value} value={value}>
                    {value}% or more
                  </option>
                ))}
              </select>
            </div>

            <div className="np-field">
              <label htmlFor="np-res-min">CPU and memory must stay high for</label>
              <select
                id="np-res-min"
                value={draft.resource_minutes ?? 10}
                disabled={!canEdit || busy}
                onChange={(event) => change({ resource_minutes: Number(event.target.value) })}
              >
                {withCurrent(RESOURCE_MINUTE_CHOICES, draft.resource_minutes ?? 10).map((value) => (
                  <option key={value} value={value}>
                    {value} minutes
                  </option>
                ))}
              </select>
            </div>
          </div>
        </section>
      )}

      {reputation && (
        <section className="tph-card np-card" aria-labelledby="np-rep-title">
          <div className="np-row">
            <div>
              <h2 id="np-rep-title">Check downloads against a known-malware list</h2>
              <p className="np-muted">
                Optional. Compares the fingerprint of each downloaded file with MalwareBazaar, a free public list of
                known malware.
              </p>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={draft.reputation_enabled}
              aria-label="Check downloads against a known-malware list"
              className={`np-switch ${draft.reputation_enabled ? "is-on" : ""}`}
              disabled={!canEdit || busy}
              onClick={() => change({ reputation_enabled: !draft.reputation_enabled })}
            >
              <span />
            </button>
          </div>

          {!reputation.configured && (
            <p className="np-banner">
              The server has no key for this list yet, so nothing is checked. The administrator adds it once
              (a free key from auth.abuse.ch).
            </p>
          )}

          {reputation.configured && reputation.enabled && (
            <div className="np-rep-status">
              {reputation.files_seen > 0 && (
                <div
                  className="np-bar"
                  role="progressbar"
                  aria-label="Recent files checked"
                  aria-valuemin={0}
                  aria-valuemax={reputation.files_seen}
                  aria-valuenow={Math.min(reputation.files_checked, reputation.files_seen)}
                >
                  <span style={{ width: `${Math.min(100, Math.round((reputation.files_checked / reputation.files_seen) * 100))}%` }} />
                </div>
              )}

              <p className="np-muted">
                {reputation.files_seen === 0
                  ? "No downloaded files from the last 7 days to check yet."
                  : `${reputation.files_checked} of ${reputation.files_seen} recent files checked`}
                {reputation.last_checked_at ? ` · last check ${new Date(reputation.last_checked_at).toLocaleString()}` : ""}
              </p>

              {reputation.known_malware_found > 0 ? (
                <span className="np-pill np-pill-bad">{reputation.known_malware_found} known malware found</span>
              ) : (
                reputation.files_checked > 0 && <span className="np-pill np-pill-ok">None found so far</span>
              )}
            </div>
          )}

          {canEdit && reputation.last_error && (
            <p className="np-banner np-banner-warn" role="alert">
              The last check could not finish: {reputation.last_error}
            </p>
          )}

          <details className="np-more">
            <summary>What is sent, and what this does not tell you</summary>
            <p className="np-muted">
              Only the SHA-256 fingerprint is sent: no file name, no file contents, no device and no account details.
              A file that is on the list becomes a serious finding (and an email, if you switched on “Files and USB
              drives”).
            </p>
            <p className="np-muted">
              Not being on the list does not mean a file is safe: the list only knows malware that someone has already
              reported.
            </p>
          </details>

          {canEdit && reputation.configured && (
            <div className="np-actions np-actions-inline">
              <button
                type="button"
                className="tpa-btn tpa-btn-sm"
                disabled={busy}
                onClick={() => void checkConnection()}
              >
                {checking ? "Testing…" : "Test the connection"}
              </button>
            </div>
          )}
        </section>
      )}

      <section className="tph-card np-card" aria-labelledby="np-signin-title">
        <div className="np-row">
          <div>
            <h2 id="np-signin-title">Sign-in alerts</h2>
            <p className="np-muted">
              Email when someone signs in to the console from a browser or place not used in the last 30 days. Needs
              the Email alerts switch at the top to be on.
            </p>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={Boolean(draft.signin_alerts_enabled)}
            aria-label="Email me about sign-ins from a new browser or place"
            className={`np-switch ${draft.signin_alerts_enabled ? "is-on" : ""}`}
            disabled={!canEdit || busy}
            onClick={() => change({ signin_alerts_enabled: !draft.signin_alerts_enabled })}
          >
            <span />
          </button>
        </div>
      </section>

      <section className="tph-card np-card" aria-labelledby="np-hours-title">
        <h2 id="np-hours-title">Working hours</h2>
        <p className="np-muted">
          Used by “A PC goes quiet”, so a PC switched off at night or at the weekend is not reported.
        </p>

        <div className="np-days" role="group" aria-label="Working days">
          {DAYS.map((day) => {
            const on = draft.work_days.includes(day.value);

            return (
              <button
                key={day.value}
                type="button"
                aria-pressed={on}
                aria-label={day.long}
                className={`np-day ${on ? "is-on" : ""}`}
                disabled={!canEdit || busy}
                onClick={() => toggleDay(day.value)}
              >
                {day.short}
              </button>
            );
          })}
        </div>

        <div className="np-grid">
          <div className="np-field">
            <label htmlFor="np-start">Starts</label>
            <input
              id="np-start"
              type="time"
              value={draft.work_start}
              disabled={!canEdit || busy}
              onChange={(event) => change({ work_start: event.target.value })}
            />
          </div>

          <div className="np-field">
            <label htmlFor="np-end">Ends</label>
            <input
              id="np-end"
              type="time"
              value={draft.work_end}
              disabled={!canEdit || busy}
              onChange={(event) => change({ work_end: event.target.value })}
            />
          </div>

          <div className="np-field">
            <label htmlFor="np-zone">Time zone</label>
            <select
              id="np-zone"
              value={draft.timezone}
              disabled={!canEdit || busy}
              onChange={(event) => change({ timezone: event.target.value })}
            >
              {zones.map((zone) => (
                <option key={zone} value={zone}>
                  {zone}
                </option>
              ))}
            </select>
          </div>

          <div className="np-field">
            <label htmlFor="np-quiet">Call a PC quiet after</label>
            <select
              id="np-quiet"
              value={draft.offline_minutes}
              disabled={!canEdit || busy}
              onChange={(event) => change({ offline_minutes: Number(event.target.value) })}
            >
              {(QUIET_CHOICES.includes(draft.offline_minutes)
                ? QUIET_CHOICES
                : [...QUIET_CHOICES, draft.offline_minutes].sort((a, b) => a - b)
              ).map((minutes) => (
                <option key={minutes} value={minutes}>
                  {describeMinutes(minutes)} of silence
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      {canEdit && dirty && (
        <div className="np-savebar" role="region" aria-label="Unsaved changes">
          <p>You have unsaved changes.</p>

          <div className="np-savebar-actions">
            <button type="button" className="tpa-btn" disabled={busy} onClick={discard}>
              Discard changes
            </button>

            <button type="button" className="tpa-btn tpa-btn-primary" disabled={busy} onClick={() => void save()}>
              {saving ? "Saving…" : "Save changes"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default Notifications;

/* Scoped styles; colours follow the console's dark theme. */
const STYLES = `
.np { display: flex; flex-direction: column; gap: 20px; max-width: 860px; }
.np h2 { margin: 0 0 4px; }
.np .np-muted { margin: 4px 0 0; color: var(--tp-text-muted, #9aa8b6); font-size: 0.9rem; line-height: 1.5; }
.np .np-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
.np .np-banner { margin: 0; padding: 12px 16px; border-radius: 12px; border: 1px solid var(--tp-line-soft, #1e2b3a); background: var(--tp-tint, rgba(255,255,255,0.03)); color: var(--tp-text-soft, #c3cdd8); line-height: 1.5; }
.np .np-banner-warn { border-color: rgba(233,180,76,0.5); color: var(--tp-warn-text, #e9b44c); }
.np .np-ok { margin: 0; color: var(--tp-accent-text, #7fe0b8); }
.np .np-error { margin: 0; color: var(--tp-danger-text, #f5a39c); line-height: 1.5; }
.np .np-field { display: flex; flex-direction: column; gap: 6px; margin-top: 16px; }
.np .np-field > label { font-weight: 600; font-size: 0.9rem; }
.np .np-field small { color: var(--tp-text-muted, #9aa8b6); font-size: 0.8rem; }
.np input, .np select { padding: 10px 12px; border-radius: 10px; border: 1px solid var(--tp-line-strong, #2e3e52); background: var(--tp-bg, #0b1118); color: inherit; font: inherit; }
.np input:disabled, .np select:disabled { opacity: 0.6; }
.np input:focus-visible, .np select:focus-visible, .np button:focus-visible { outline: 2px solid var(--tp-accent, #3fc28f); outline-offset: 2px; }
.np .np-kinds { list-style: none; margin: 16px 0 0; padding: 0; display: flex; flex-direction: column; gap: 10px; }
.np .np-kinds li { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 12px 14px; border-radius: 12px; border: 1px solid var(--tp-line-soft, #1e2b3a); background: var(--tp-inset, rgba(0,0,0,0.18)); }
.np .np-kinds li > div { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.np .np-kinds li span { color: var(--tp-text-muted, #9aa8b6); font-size: 0.86rem; line-height: 1.45; }
.np .np-switch { flex: none; width: 46px; height: 26px; border-radius: 999px; border: 1px solid var(--tp-line-strong, #2e3e52); background: var(--tp-raised, #172230); padding: 2px; cursor: pointer; display: inline-flex; align-items: center; transition: background 0.15s; }
.np .np-switch span { width: 20px; height: 20px; border-radius: 50%; background: var(--tp-text-muted, #9aa8b6); transition: transform 0.15s, background 0.15s; }
.np .np-switch.is-on { background: rgba(63,194,143,0.28); border-color: var(--tp-accent, #3fc28f); }
.np .np-switch.is-on span { transform: translateX(20px); background: var(--tp-accent, #3fc28f); }
.np .np-switch:disabled { opacity: 0.5; cursor: not-allowed; }
.np .np-days { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 16px; }
.np .np-day { padding: 8px 14px; border-radius: 10px; border: 1px solid var(--tp-line-strong, #2e3e52); background: var(--tp-bg, #0b1118); color: var(--tp-text-muted, #9aa8b6); cursor: pointer; font: inherit; }
.np .np-day.is-on { border-color: var(--tp-accent, #3fc28f); color: var(--tp-accent-text, #7fe0b8); background: rgba(63,194,143,0.12); }
.np .np-day:disabled { opacity: 0.5; cursor: not-allowed; }
.np .np-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 0 16px; }
.np .np-actions { display: flex; flex-wrap: wrap; gap: 12px; }
.np .np-rep-status { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; margin-top: 14px; }
.np .np-bar { width: 100%; height: 6px; border-radius: 999px; background: var(--tp-raised, #172230); overflow: hidden; }
.np .np-bar span { display: block; height: 100%; border-radius: 999px; background: var(--tp-accent, #3fc28f); transition: width 0.3s; }
.np .np-pill { padding: 2px 10px; border-radius: 999px; border: 1px solid; font-size: 0.8rem; font-weight: 600; }
.np .np-pill-ok { border-color: rgba(63,194,143,0.4); background: rgba(63,194,143,0.12); color: var(--tp-accent-text, #7fe0b8); }
.np .np-pill-bad { border-color: rgba(240,106,106,0.5); background: rgba(240,106,106,0.14); color: var(--tp-danger-text, #f5a39c); }
.np .np-more { margin-top: 14px; color: var(--tp-text-muted, #9aa8b6); font-size: 0.9rem; }
.np .np-more summary { cursor: pointer; font-weight: 600; color: var(--tp-text-soft, #c3cdd8); }
.np .np-more summary:focus-visible { outline: 2px solid var(--tp-accent, #3fc28f); outline-offset: 2px; }
.np .np-toast { position: fixed; top: 76px; right: 24px; z-index: 70; display: flex; align-items: flex-start; gap: 12px; max-width: min(420px, calc(100vw - 32px)); padding: 12px 14px 12px 16px; border-radius: 12px; border: 1px solid var(--tp-line-strong, #2e3e52); background: var(--tp-raised, #172230); color: var(--tp-text, #e7edf3); line-height: 1.45; box-shadow: 0 16px 40px -12px var(--tp-shadow, rgba(0,0,0,0.7)); }
.np .np-toast-ok { border-color: var(--tp-accent, #3fc28f); }
.np .np-toast-error { border-color: var(--tp-danger-line, #4a2226); background: var(--tp-danger-bg, #2a1517); color: var(--tp-danger-text, #f5a39c); }
.np .np-toast-close { flex: none; width: 24px; height: 24px; padding: 0; border: 0; border-radius: 6px; background: transparent; color: inherit; font-size: 1.2rem; line-height: 1; cursor: pointer; }
.np .np-toast-close:hover { background: var(--tp-tint-2, rgba(255,255,255,0.06)); }
.np .np-savebar { position: sticky; bottom: 16px; z-index: 20; display: flex; align-items: center; justify-content: space-between; gap: 12px 16px; flex-wrap: wrap; padding: 12px 16px; border-radius: 14px; border: 1px solid var(--tp-line-strong, #2e3e52); background: var(--tp-raised, #172230); box-shadow: 0 16px 40px -12px var(--tp-shadow, rgba(0,0,0,0.7)); }
.np .np-savebar p { margin: 0; font-weight: 600; }
.np .np-savebar-actions { display: flex; flex-wrap: wrap; gap: 10px; }
@media (max-width: 640px) { .np .np-toast { top: 72px; right: 16px; left: 16px; max-width: none; } .np .np-savebar { bottom: 8px; } .np .np-savebar-actions { width: 100%; } .np .np-savebar-actions .tpa-btn { flex: 1; } }
.np .np-actions-inline { margin-top: 14px; }
.np .np-card .np-banner { margin-top: 12px; }
`;
