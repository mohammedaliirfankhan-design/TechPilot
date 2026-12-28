// reports-page: v1
import { useEffect, useState } from "react";
import type { ReactNode } from "react";

import { getDeviceGroups, groupCounts } from "../deviceGroups";
import type { GroupMap } from "../deviceGroups";
import { MAX_ACTIVITY_ROWS, MAX_FINDING_ROWS, activityReport, alertsReport, devicesReport, downloadCsv, printTable } from "../reports";
import type { Table } from "../reports";

type ReportsProps = { token: string };

type Kind = "devices" | "alerts" | "activity";

const STYLES = `
.rp { display: flex; flex-direction: column; gap: 20px; }
.rp .rp-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 16px; }
.rp .rp-bar label { display: flex; align-items: center; gap: 8px; font-size: 0.9rem; color: var(--tp-text-soft, #9aa8b6); }
.rp select { min-height: 40px; padding: 0 10px; border-radius: 10px; border: 1px solid var(--tp-line-soft, #1e2b3a); background: transparent; color: inherit; font: inherit; }
.rp h2 { margin: 0; font-size: 1.1rem; }
.rp .rp-muted { margin: 4px 0 0; color: var(--tp-text-muted, #9aa8b6); font-size: 0.9rem; line-height: 1.5; }
.rp .rp-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-top: 14px; }
.rp .rp-check { display: flex; align-items: center; gap: 8px; margin-top: 12px; font-size: 0.9rem; }
.rp .rp-msg { margin: 12px 0 0; line-height: 1.5; }
.rp .rp-error { color: var(--tp-danger-text, #f5a39c); }
`;

const PERIODS = [
  { days: 7, label: "Last 7 days" },
  { days: 30, label: "Last 30 days" },
  { days: 90, label: "Last 90 days" },
];

/** Download the devices, alerts and activity of the account as a spreadsheet (CSV) or a PDF. */
export default function Reports({ token }: ReportsProps) {
  const [groups, setGroups] = useState<GroupMap>({});
  const [group, setGroup] = useState("");
  const [days, setDays] = useState(30);
  const [dismissed, setDismissed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ kind: Kind; text: string; error: boolean } | null>(null);

  useEffect(() => {
    let cancelled = false;

    void getDeviceGroups(token).then((found) => {
      if (!cancelled) {
        setGroups(found);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [token]);

  const names = groupCounts(groups).map(([name]) => name);

  const build = (kind: Kind): Promise<Table> => {
    if (kind === "devices") {
      return devicesReport(token, groups, group);
    }

    if (kind === "alerts") {
      return alertsReport(token, groups, group, days, dismissed);
    }

    return activityReport(token, groups, group, days);
  };

  const subtitle = (kind: Kind) => {
    const parts = [`Created ${new Date().toLocaleString("en-GB")}`];

    if (kind !== "devices") {
      parts.push(`last ${days} days`);
    }

    if (group) {
      parts.push(`group: ${group}`);
    }

    return parts.join(" - ");
  };

  const run = async (kind: Kind, format: "csv" | "pdf") => {
    if (busy) {
      return;
    }

    setBusy(`${kind}-${format}`);
    setMessage(null);

    try {
      const table = await build(kind);

      if (table.rows.length === 0) {
        setMessage({ kind, text: "There is nothing to report for these choices.", error: false });
        return;
      }

      if (format === "csv") {
        downloadCsv(table, `techaipilot-${kind}`);
      } else {
        printTable(table, subtitle(kind));
      }

      const limit = kind === "activity" ? MAX_ACTIVITY_ROWS : MAX_FINDING_ROWS;

      setMessage({
        kind,
        text:
          `${table.rows.length} ${table.rows.length === 1 ? "row" : "rows"} ready.` +
          (table.cut ? ` The report holds the newest ${limit} only; choose a shorter period or a group to see the rest.` : "") +
          (format === "pdf" ? " In the print window, choose Save as PDF as the printer." : ""),
        error: false,
      });
    } catch (problem) {
      setMessage({ kind, text: problem instanceof Error ? problem.message : "Could not create the report.", error: true });
    } finally {
      setBusy(null);
    }
  };

  const card = (kind: Kind, title: string, text: string, extra?: ReactNode) => (
    <section className="tph-card" aria-labelledby={`rp-${kind}`}>
      <h2 id={`rp-${kind}`}>{title}</h2>
      <p className="rp-muted">{text}</p>
      {extra}
      <div className="rp-actions">
        <button type="button" className="tpa-btn tpa-btn-primary" disabled={busy !== null} onClick={() => void run(kind, "csv")}>
          {busy === `${kind}-csv` ? "Preparing..." : `Download ${title.toLowerCase()} CSV`}
        </button>
        <button type="button" className="tpa-btn" disabled={busy !== null} onClick={() => void run(kind, "pdf")}>
          {busy === `${kind}-pdf` ? "Preparing..." : `Save ${title.toLowerCase()} as PDF`}
        </button>
      </div>
      {message && message.kind === kind && (
        <p className={`rp-msg ${message.error ? "rp-error" : "rp-muted"}`} role={message.error ? "alert" : "status"}>
          {message.text}
        </p>
      )}
    </section>
  );

  return (
    <div className="rp">
      <style>{STYLES}</style>

      <div className="rp-bar">
        <label>
          Period
          <select aria-label="Period" value={days} onChange={(event) => setDays(Number(event.target.value))}>
            {PERIODS.map((period) => (
              <option key={period.days} value={period.days}>
                {period.label}
              </option>
            ))}
          </select>
        </label>

        {names.length > 0 && (
          <label>
            PCs
            <select aria-label="PCs" value={group} onChange={(event) => setGroup(event.target.value)}>
              <option value="">All PCs</option>
              {names.map((name) => (
                <option key={name} value={name}>
                  Group: {name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {card("devices", "Devices", "Every enrolled PC with its group, status, Windows version and agent version. The period does not apply.")}

      {card(
        "alerts",
        "Alerts",
        "The alerts the system raised: new downloads and USB copies, disk, CPU and memory limits, new open ports and more.",
        <label className="rp-check">
          <input type="checkbox" checked={dismissed} onChange={(event) => setDismissed(event.target.checked)} />
          Include dismissed alerts
        </label>,
      )}

      {card("activity", "Activity", "Everything done in your account: sign-ins, setting changes, remote sessions, script runs and group changes.")}
    </div>
  );
}