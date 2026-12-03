// recent-findings-version: 4
import { useCallback, useEffect, useRef, useState } from "react";

import { relativeTime } from "../pages/networkInsights";

const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL ||
  "http://localhost:8000"
).replace(/\/+$/, "");

const REFRESH_MS = 60_000;
const SHOWN = 6;

type Finding = {
  id: number;
  device_id: string;
  hostname?: string | null;
  display_name?: string | null;
  severity?: string;
  title: string;
  detail: string | null;
  occurred_at: string;
};

type FindingsResponse = {
  total: number;
  // How many findings in the same period were dismissed. Absent on an older server.
  dismissed_total?: number;
  findings: Finding[];
};

type RecentFindingsProps = {
  token: string;
  // How many devices run an agent that reports downloads and USB activity,
  // out of all enrolled devices. Used to avoid a false "all clear".
  coveredDevices: number;
  totalDevices: number;
  onViewAll: () => void;
};

// "Download needs a look: setup.exe" -> the kind of finding, and what it is about.
function splitTitle(title: string): { kind: string | null; subject: string } {
  const match = /^([^:]{3,40}): (.+)$/.exec(title);
  return match ? { kind: match[1], subject: match[2] } : { kind: null, subject: title };
}

function deviceLabel(finding: Finding): string {
  return finding.display_name || finding.hostname || finding.device_id;
}

function RecentFindings({
  token,
  coveredDevices,
  totalDevices,
  onViewAll,
}: RecentFindingsProps) {
  const [report, setReport] = useState<FindingsResponse | null>(null);
  const [now, setNow] = useState(() => new Date());
  const [showDismissed, setShowDismissed] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);
  const [working, setWorking] = useState<number | "all" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  // A slow answer for the view we just left must not overwrite the current one.
  const latest = useRef(0);

  const load = useCallback(async () => {
    const ticket = ++latest.current;
    const view = showDismissed ? "dismissed" : "active";

    try {
      const response = await fetch(
        `${API_BASE_URL}/api/v1/security/files/findings?hours=168&limit=${SHOWN}&view=${view}`,
        { headers: { Authorization: `Bearer ${token}` } },
      );

      if (!response.ok) {
        return;
      }

      const data = (await response.json()) as FindingsResponse;

      if (ticket === latest.current) {
        setReport(data);
        setNow(new Date());
      }
    } catch {
      // Keep whatever is already shown. This card is optional: an older
      // backend or a network hiccup must never disturb the Home page.
    }
  }, [token, showDismissed]);

  useEffect(() => {
    void load();

    const timer = window.setInterval(() => {
      void load();
    }, REFRESH_MS);

    return () => {
      window.clearInterval(timer);
    };
  }, [load]);

  const act = async (path: string, which: number | "all", failure: string) => {
    setWorking(which);
    setProblem(null);

    try {
      const response = await fetch(`${API_BASE_URL}/api/v1/security/files/findings/${path}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });

      if (!response.ok) {
        setProblem(failure);
        return;
      }

      await load();
    } catch {
      setProblem(failure);
    } finally {
      setWorking(null);
      setConfirmAll(false);
    }
  };

  if (!report) {
    return null;
  }

  const shown = report.findings.slice(0, SHOWN);
  const more = report.total - shown.length;
  const dismissedTotal = report.dismissed_total ?? 0;
  // An older server has no Dismiss; its answers carry no dismissed_total.
  const canDismiss = report.dismissed_total !== undefined;
  const partlyCovered = totalDevices > 0 && coveredDevices < totalDevices;

  // Nothing to show and no device that could have reported something.
  if (shown.length === 0 && coveredDevices === 0 && totalDevices === 0 && dismissedTotal === 0) {
    return null;
  }

  return (
    <section className="tph-card rf-card" aria-labelledby="rf-title">
      <style>{STYLES}</style>

      <div className="tph-card-head">
        <h2 id="rf-title">{showDismissed ? "Dismissed findings" : "Recent findings"}</h2>
        <button type="button" className="tph-link" onClick={onViewAll}>
          Open Files &amp; downloads
        </button>
      </div>

      {problem && (
        <p className="rf-problem" role="alert">
          {problem}
        </p>
      )}

      {canDismiss && !showDismissed && report.total >= 2 && (
        <div className="rf-bulk">
          {confirmAll ? (
            <>
              <span>Dismiss all {report.total} findings?</span>
              <button
                type="button"
                className="rf-btn rf-btn-strong"
                disabled={working !== null}
                onClick={() => void act("dismiss-all", "all", "Could not dismiss the findings. Try again.")}
              >
                {working === "all" ? "Dismissing…" : "Yes, dismiss all"}
              </button>
              <button type="button" className="rf-btn" onClick={() => setConfirmAll(false)}>
                Cancel
              </button>
            </>
          ) : (
            <button type="button" className="rf-btn" onClick={() => setConfirmAll(true)}>
              Dismiss all
            </button>
          )}
        </div>
      )}

      {shown.length > 0 ? (
        <ul className="rf-list">
          {shown.map((finding) => {
            const { kind, subject } = splitTitle(finding.title);
            const when = new Date(finding.occurred_at);

            return (
            <li key={finding.id} className={finding.severity === "risk" ? "rf-risk" : undefined}>
              <span className="rf-mark" aria-hidden="true">
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M12 3l10 18H2zM12 10v4M12 17h.01" />
                </svg>
              </span>

              <div className="rf-body">
                {(kind || finding.severity === "risk") && (
                  <span className="rf-kind">
                    {finding.severity === "risk" && <span className="rf-chip">Serious</span>}
                    {kind}
                  </span>
                )}

                <strong>{subject}</strong>

                {finding.detail && (
                  <span className="rf-detail">{finding.detail}</span>
                )}

                <small>
                  <span className="rf-device">{deviceLabel(finding)}</span>
                  <time dateTime={finding.occurred_at} title={when.toLocaleString()}>
                    {relativeTime(when, now)}
                  </time>
                </small>
              </div>

              {canDismiss && (
                <button
                  type="button"
                  className="rf-btn rf-row-btn"
                  disabled={working !== null}
                  aria-label={`${showDismissed ? "Restore" : "Dismiss"}: ${finding.title}`}
                  onClick={() =>
                    void act(
                      `${finding.id}/${showDismissed ? "restore" : "dismiss"}`,
                      finding.id,
                      showDismissed ? "Could not restore the finding. Try again." : "Could not dismiss the finding. Try again.",
                    )
                  }
                >
                  {working === finding.id ? "…" : showDismissed ? "Restore" : "Dismiss"}
                </button>
              )}
            </li>
            );
          })}
        </ul>
      ) : showDismissed ? (
        <p className="rf-note">No dismissed findings in the last 7 days.</p>
      ) : coveredDevices > 0 ? (
        <p className="rf-clear">
          <span className="rf-ok" aria-hidden="true">
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M5 12.5l4.5 4.5L19 7.5" />
            </svg>
          </span>
          {dismissedTotal > 0
            ? "Nothing open. Findings you dismissed are hidden."
            : "Nothing needs a look. No risky downloads or USB copies in the last 7 days."}
        </p>
      ) : (
        <p className="rf-note">
          No device reports downloads and USB activity yet. Update the agents
          to version 1.5.0 or newer.
        </p>
      )}

      {more > 0 && (
        <button type="button" className="tph-link rf-more" onClick={onViewAll}>
          {more === 1 ? "1 more finding" : `${more} more findings`}
        </button>
      )}

      {canDismiss && (showDismissed || dismissedTotal > 0) && (
        <button
          type="button"
          className="tph-link rf-more"
          onClick={() => {
            setShowDismissed(!showDismissed);
            setConfirmAll(false);
            setProblem(null);
          }}
        >
          {showDismissed ? "Back to open findings" : `Show dismissed (${dismissedTotal})`}
        </button>
      )}

      {partlyCovered && coveredDevices > 0 && !showDismissed && (
        <p className="rf-note">
          Only {coveredDevices} of {totalDevices} devices report downloads and
          USB activity. Update the others to agent 1.5.0 or newer to include
          them.
        </p>
      )}
    </section>
  );
}

export default RecentFindings;

/* Scoped styles; colours follow the console's dark theme. */
const STYLES = `
.rf-card .rf-list { margin: 14px 0 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 10px; }
.rf-card .rf-list li { display: flex; gap: 12px; padding: 12px 14px; border-radius: 12px; border: 1px solid var(--tp-line-soft, #1e2b3a); background: var(--tp-inset, rgba(0,0,0,0.18)); }
.rf-card .rf-mark { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 30px; height: 30px; border-radius: 10px; background: rgba(233,180,76,0.14); color: var(--tp-warn-text, #e9b44c); }
.rf-card .rf-body { display: flex; flex-direction: column; gap: 3px; min-width: 0; overflow-wrap: anywhere; }
.rf-card .rf-detail { color: var(--tp-text-muted, #9aa8b6); font-size: 0.88rem; line-height: 1.4; }
.rf-card .rf-body strong { font-size: 0.98rem; line-height: 1.35; }
.rf-card .rf-kind { display: flex; align-items: center; gap: 8px; color: var(--tp-text-muted, #9aa8b6); font-size: 0.76rem; font-weight: 600; letter-spacing: 0.02em; }
.rf-card .rf-chip { padding: 1px 8px; border-radius: 999px; border: 1px solid rgba(240,106,106,0.5); background: rgba(240,106,106,0.14); color: var(--tp-danger-text, #f5a39c); font-size: 0.72rem; }
.rf-card .rf-body small { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 2px; color: var(--tp-text-muted, #9aa8b6); font-size: 0.78rem; }
.rf-card .rf-device { padding: 1px 8px; border-radius: 999px; background: var(--tp-tint-2, rgba(255,255,255,0.06)); color: var(--tp-text-soft, #c3cdd8); font-weight: 600; }
.rf-card .rf-clear { display: flex; align-items: center; gap: 10px; margin: 14px 0 0; color: var(--tp-text-muted, #9aa8b6); line-height: 1.5; }
.rf-card .rf-ok { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; border-radius: 50%; background: rgba(63,194,143,0.14); color: var(--tp-accent-text, #7fe0b8); }
.rf-card .rf-note { margin: 12px 0 0; color: var(--tp-text-muted, #9aa8b6); font-size: 0.82rem; line-height: 1.5; }
.rf-card .rf-more { margin-top: 12px; }
.rf-card .rf-list li { align-items: flex-start; }
.rf-card .rf-body { flex: 1; }
.rf-card .rf-list li.rf-risk { border-color: rgba(240,106,106,0.45); }
.rf-card .rf-risk .rf-mark { background: rgba(240,106,106,0.16); color: var(--tp-danger-text, #f5a39c); }
.rf-card .rf-btn { flex: none; padding: 6px 12px; border-radius: 9px; border: 1px solid var(--tp-line-strong, #2e3e52); background: var(--tp-bg, #0b1118); color: var(--tp-text-soft, #c3cdd8); font: inherit; font-size: 0.82rem; cursor: pointer; }
.rf-card .rf-btn:hover:not(:disabled) { border-color: var(--tp-accent, #3fc28f); color: var(--tp-accent-text, #7fe0b8); }
.rf-card .rf-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.rf-card .rf-btn:focus-visible { outline: 2px solid var(--tp-accent, #3fc28f); outline-offset: 2px; }
.rf-card .rf-btn-strong { border-color: rgba(240,106,106,0.6); color: var(--tp-danger-text, #f5a39c); }
.rf-card .rf-bulk { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; margin-top: 12px; color: var(--tp-text-muted, #9aa8b6); font-size: 0.88rem; }
.rf-card .rf-problem { margin: 12px 0 0; color: var(--tp-danger-text, #f5a39c); font-size: 0.88rem; }
`;
