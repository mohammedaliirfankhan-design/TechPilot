// activity-page: v1
import { Fragment, useCallback, useEffect, useRef, useState } from "react";

import { eventsToCsv, getEvents, getShellSession, getShellSessions } from "../activity";
import type {
  ActivityEvent,
  EventFilters,
  SessionDetail,
  ShellSessionRow,
} from "../activity";

type ActivityProps = {
  token: string;
};

type Tab = "events" | "sessions";

const RISKS = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];

function whenText(value: string | null): string {
  if (!value) {
    return "-";
  }

  // The server sends UTC times without a marker when the database drops it.
  const parsed = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(value) ? value : `${value}Z`);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString();
}

function nice(value: string): string {
  const text = value.replace(/_/g, " ").toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// Messages written by the server name a device by its long ID; show its name instead.
function readable(event: ActivityEvent): string {
  return event.device_id && event.device_name && event.device_name !== event.device_id
    ? event.message.split(event.device_id).join(event.device_name)
    : event.message;
}

function riskTone(risk: string): string {
  switch (risk.toUpperCase()) {
    case "CRITICAL":
    case "HIGH":
      return "ac-pill-bad";
    case "MEDIUM":
      return "ac-pill-warn";
    default:
      return "ac-pill-ok";
  }
}

function statusTone(status: string): string {
  switch (status.toUpperCase()) {
    case "SUCCESS":
    case "COMPLETED":
    case "ACTIVE":
      return "ac-pill-ok";
    case "FAILED":
    case "TIMEOUT":
    case "DENIED":
      return "ac-pill-bad";
    case "RUNNING":
    case "PENDING":
    case "REQUESTED":
      return "ac-pill-warn";
    default:
      return "ac-pill-off";
  }
}

function Activity({ token }: ActivityProps) {
  const [tab, setTab] = useState<Tab>("events");

  return (
    <div className="ac">
      <style>{STYLES}</style>

      <div className="ac-tabs" role="tablist" aria-label="Activity views">
        <button
          type="button"
          role="tab"
          id="ac-tab-events"
          aria-selected={tab === "events"}
          aria-controls="ac-panel"
          className={`ac-tab${tab === "events" ? " ac-tab-on" : ""}`}
          onClick={() => setTab("events")}
        >
          Events
        </button>
        <button
          type="button"
          role="tab"
          id="ac-tab-sessions"
          aria-selected={tab === "sessions"}
          aria-controls="ac-panel"
          className={`ac-tab${tab === "sessions" ? " ac-tab-on" : ""}`}
          onClick={() => setTab("sessions")}
        >
          Shell sessions
        </button>
      </div>

      <div id="ac-panel" role="tabpanel" aria-labelledby={`ac-tab-${tab}`}>
        {tab === "events" ? <EventsPanel token={token} /> : <SessionsPanel token={token} />}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ events */

function EventsPanel({ token }: { token: string }) {
  const [filters, setFilters] = useState<EventFilters>({ category: "", risk: "", q: "" });
  const [search, setSearch] = useState("");
  const [items, setItems] = useState<ActivityEvent[] | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [categories, setCategories] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const run = useRef(0);

  const load = useCallback(
    async (active: EventFilters) => {
      const mine = ++run.current;
      setError(null);

      try {
        const page = await getEvents(token, active, null);

        if (mine !== run.current) {
          return;
        }

        setItems(page.items);
        setNext(page.next_before_id);
        setCategories(page.categories);
      } catch (problem) {
        if (mine === run.current) {
          setError(problem instanceof Error ? problem.message : "Could not load the events.");
          setItems((current) => current ?? []);
        }
      }
    },
    [token],
  );

  useEffect(() => {
    void load(filters);
  }, [filters, load]);

  // Typing in the search box applies after a short pause.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setFilters((current) => (current.q === search ? current : { ...current, q: search }));
    }, 350);

    return () => window.clearTimeout(timer);
  }, [search]);

  const more = async () => {
    if (next === null || loadingMore) {
      return;
    }

    setLoadingMore(true);

    try {
      const page = await getEvents(token, filters, next);
      setItems((current) => [...(current ?? []), ...page.items]);
      setNext(page.next_before_id);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not load more events.");
    } finally {
      setLoadingMore(false);
    }
  };

  const download = () => {
    if (!items || items.length === 0) {
      return;
    }

    const blob = new Blob([eventsToCsv(items)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `techaipilot-activity-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 10000);
  };

  return (
    <section className="tph-card ac-card" aria-labelledby="ac-events-title">
      <h2 id="ac-events-title">Events</h2>
      <p className="ac-muted">
        Everything done in your account: sign-ins to remote sessions, shell commands, device changes. Newest first.
      </p>

      <div className="ac-filters">
        <label className="ac-filter">
          <span>Type</span>
          <select
            value={filters.category}
            onChange={(event) => setFilters({ ...filters, category: event.target.value })}
          >
            <option value="">All</option>
            {categories.map((category) => (
              <option key={category} value={category}>
                {nice(category)}
              </option>
            ))}
          </select>
        </label>

        <label className="ac-filter">
          <span>Risk</span>
          <select value={filters.risk} onChange={(event) => setFilters({ ...filters, risk: event.target.value })}>
            <option value="">All</option>
            {RISKS.map((risk) => (
              <option key={risk} value={risk}>
                {nice(risk)}
              </option>
            ))}
          </select>
        </label>

        <label className="ac-filter ac-filter-grow">
          <span>Search</span>
          <input
            type="search"
            placeholder="Words in the event"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>

        <button type="button" className="tpa-btn" onClick={download} disabled={!items || items.length === 0}>
          Download CSV
        </button>
      </div>

      {error && (
        <p className="ac-error" role="alert">
          {error}
        </p>
      )}

      {items === null ? (
        <div className="tpa-skel-list" role="status" aria-label="Loading events">
          <span className="tpa-skel tpa-skel-block" style={{ height: 220 }} />
        </div>
      ) : items.length === 0 ? (
        <p className="ac-empty">No events match.</p>
      ) : (
        <>
          <div className="ac-table-wrap">
            <table className="ac-table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Event</th>
                  <th>Device</th>
                  <th>By</th>
                  <th>Risk</th>
                </tr>
              </thead>
              <tbody>
                {items.map((event) => (
                  <tr key={event.id}>
                    <td className="ac-nowrap">{whenText(event.at)}</td>
                    <td>
                      <div className="ac-strong">{readable(event)}</div>
                      <div className="ac-small">
                        {nice(event.event_type)}
                        <span className={`ac-pill ${statusTone(event.status)}`}>{nice(event.status)}</span>
                      </div>
                    </td>
                    <td>{event.device_name ?? event.device_id ?? "-"}</td>
                    <td className="ac-break">{event.actor ?? "System"}</td>
                    <td>
                      <span className={`ac-pill ${riskTone(event.risk)}`}>{nice(event.risk)}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {next !== null && (
            <div className="ac-actions">
              <button type="button" className="tpa-btn" onClick={() => void more()} disabled={loadingMore}>
                {loadingMore ? "Loading..." : "Show older events"}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

/* ---------------------------------------------------------------- sessions */

function SessionsPanel({ token }: { token: string }) {
  const [rows, setRows] = useState<ShellSessionRow[] | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [seesAll, setSeesAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);
  const [details, setDetails] = useState<Record<number, SessionDetail | string>>({});
  const detailRef = useRef<HTMLDivElement | null>(null);
  const openRow = rows?.find((row) => row.id === openId) ?? null;

  const load = useCallback(async () => {
    setError(null);

    try {
      const page = await getShellSessions(token, null);
      setRows(page.items);
      setNext(page.next_before_id);
      setSeesAll(page.sees_all);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not load the shell sessions.");
      setRows((current) => current ?? []);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  const more = async () => {
    if (next === null || loadingMore) {
      return;
    }

    setLoadingMore(true);

    try {
      const page = await getShellSessions(token, next);
      setRows((current) => [...(current ?? []), ...page.items]);
      setNext(page.next_before_id);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not load more sessions.");
    } finally {
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    if (openId !== null) {
      detailRef.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
    }
  }, [openId]);

  const toggle = async (id: number) => {
    if (openId === id) {
      setOpenId(null);
      return;
    }

    setOpenId(id);

    if (details[id] && typeof details[id] !== "string") {
      return;
    }

    try {
      const detail = await getShellSession(token, id);
      setDetails((current) => ({ ...current, [id]: detail }));
    } catch (problem) {
      setDetails((current) => ({
        ...current,
        [id]: problem instanceof Error ? problem.message : "Could not load this session.",
      }));
    }
  };

  return (
    <section className="tph-card ac-card" aria-labelledby="ac-sessions-title">
      <h2 id="ac-sessions-title">Shell sessions</h2>
      <p className="ac-muted">
        Each time a shell was opened on a PC, with every command that was run and what it printed.
        {rows !== null && !seesAll ? " You see the sessions you opened yourself." : ""}
      </p>

      {error && (
        <p className="ac-error" role="alert">
          {error}
        </p>
      )}

      {rows === null ? (
        <div className="tpa-skel-list" role="status" aria-label="Loading shell sessions">
          <span className="tpa-skel tpa-skel-block" style={{ height: 180 }} />
        </div>
      ) : rows.length === 0 ? (
        <p className="ac-empty">No shell sessions yet.</p>
      ) : (
        <>
          <div className="ac-table-wrap">
            <table className="ac-table">
              <thead>
                <tr>
                  <th>Started</th>
                  <th>Device</th>
                  {seesAll && <th>Opened by</th>}
                  <th>Shell</th>
                  <th>Status</th>
                  <th>Commands</th>
                  <th>
                    <span className="ac-sr">Details</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const open = openId === row.id;

                  return (
                    <Fragment key={row.id}>
                      <tr className={open ? "ac-row-open" : undefined}>
                        <td className="ac-nowrap">{whenText(row.started_at)}</td>
                        <td>{row.device_name}</td>
                        {seesAll && <td className="ac-break">{row.user ?? "-"}</td>}
                        <td>{row.shell_type === "CMD" ? "Command Prompt" : "PowerShell"}</td>
                        <td>
                          <span className={`ac-pill ${statusTone(row.status)}`}>{nice(row.status)}</span>
                        </td>
                        <td>{row.command_count}</td>
                        <td>
                          <button
                            type="button"
                            className="tpa-btn ac-small-btn"
                            aria-expanded={open}
                            onClick={() => void toggle(row.id)}
                          >
                            {open ? "Hide" : "View"}
                          </button>
                        </td>
                      </tr>

                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          {openRow && (
            <div className="ac-detail" ref={detailRef} aria-live="polite">
              <div className="ac-detail-head">
                <div>
                  <h3>
                    {openRow.device_name}, {openRow.shell_type === "CMD" ? "Command Prompt" : "PowerShell"}
                  </h3>
                  <p className="ac-muted">Started {whenText(openRow.started_at)}</p>
                </div>
                <button type="button" className="tpa-btn ac-small-btn" onClick={() => setOpenId(null)}>
                  Close
                </button>
              </div>
              <SessionBody detail={details[openRow.id]} />
            </div>
          )}

          {next !== null && (
            <div className="ac-actions">
              <button type="button" className="tpa-btn" onClick={() => void more()} disabled={loadingMore}>
                {loadingMore ? "Loading..." : "Show older sessions"}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function SessionBody({ detail }: { detail: SessionDetail | string | undefined }) {
  if (detail === undefined) {
    return (
      <p className="ac-muted" role="status">
        Loading...
      </p>
    );
  }

  if (typeof detail === "string") {
    return (
      <p className="ac-error" role="alert">
        {detail}
      </p>
    );
  }

  if (detail.commands.length === 0) {
    return <p className="ac-muted">No commands were run in this session.</p>;
  }

  return (
    <ol className="ac-commands">
      {detail.commands.map((command) => (
        <li key={command.id}>
          <div className="ac-cmd-head">
            <span className="ac-small">{whenText(command.created_at)}</span>
            <span className={`ac-pill ${statusTone(command.status)}`}>{nice(command.status)}</span>
            {command.exit_code !== null && <span className="ac-small">Exit code {command.exit_code}</span>}
          </div>
          <pre className="ac-cmd">{command.command}</pre>

          {command.stdout ? <pre className="ac-out">{command.stdout}</pre> : null}
          {command.stderr ? <pre className="ac-out ac-out-err">{command.stderr}</pre> : null}
          {command.output_cut && <p className="ac-small">The output was long, so only the start is shown.</p>}
        </li>
      ))}
      {detail.commands_cut && <li className="ac-small">Only the first commands of this session are shown.</li>}
    </ol>
  );
}

const STYLES = `
.ac { display: flex; flex-direction: column; gap: 20px; max-width: 1080px; }
.ac h2 { margin: 0 0 4px; }
.ac .ac-muted { margin: 4px 0 0; color: var(--tp-text-muted, #9aa8b6); font-size: 0.9rem; line-height: 1.5; }
.ac .ac-tabs { display: flex; gap: 8px; flex-wrap: wrap; }
.ac .ac-tab { padding: 8px 16px; border-radius: 999px; border: 1px solid var(--tp-line-strong, #2e3e52); background: transparent; color: var(--tp-text-muted, #9aa8b6); font: inherit; font-weight: 600; cursor: pointer; }
.ac .ac-tab-on { border-color: var(--tp-accent, #3fc28f); color: var(--tp-text, #e7edf3); background: var(--tp-tint, rgba(255,255,255,0.03)); }
.ac .ac-tab:focus-visible, .ac select:focus-visible, .ac input:focus-visible, .ac button:focus-visible { outline: 2px solid var(--tp-accent, #3fc28f); outline-offset: 2px; }
.ac .ac-filters { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 12px; margin: 16px 0 6px; }
.ac .ac-filter { display: flex; flex-direction: column; gap: 4px; font-size: 0.82rem; color: var(--tp-text-muted, #9aa8b6); font-weight: 600; }
.ac .ac-filter-grow { flex: 1 1 200px; min-width: 0; }
.ac select, .ac input[type="search"] { padding: 9px 12px; border-radius: 10px; border: 1px solid var(--tp-line-strong, #2e3e52); background: var(--tp-bg, #0b1118); color: var(--tp-text, #e7edf3); font: inherit; min-width: 0; }
.ac .ac-error { margin: 12px 0 0; color: var(--tp-danger-text, #f5a39c); line-height: 1.5; }
.ac .ac-empty { margin: 18px 0 4px; color: var(--tp-text-muted, #9aa8b6); }
.ac .ac-table-wrap { position: relative; margin-top: 14px; overflow-x: auto; }
.ac .ac-table { width: 100%; border-collapse: collapse; font-size: 0.9rem; }
.ac .ac-table th { text-align: left; padding: 8px 12px 8px 0; color: var(--tp-text-muted, #9aa8b6); font-weight: 600; border-bottom: 1px solid var(--tp-line-soft, #1e2b3a); white-space: nowrap; }
.ac .ac-table td { padding: 10px 12px 10px 0; border-bottom: 1px solid var(--tp-line-soft, #1e2b3a); vertical-align: top; }
.ac .ac-nowrap { white-space: nowrap; }
.ac .ac-break { overflow-wrap: anywhere; }
.ac .ac-strong { font-weight: 600; overflow-wrap: anywhere; }
.ac .ac-small { margin-top: 3px; color: var(--tp-text-muted, #9aa8b6); font-size: 0.82rem; }
.ac .ac-small .ac-pill { margin-left: 8px; }
.ac .ac-small-btn { padding: 4px 12px; }
.ac .ac-actions { display: flex; justify-content: center; margin-top: 16px; }
.ac .ac-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.ac .ac-pill { display: inline-block; padding: 2px 10px; border-radius: 999px; border: 1px solid; font-size: 0.78rem; font-weight: 600; white-space: nowrap; }
.ac .ac-pill-ok { border-color: rgba(63,194,143,0.4); background: rgba(63,194,143,0.12); color: var(--tp-accent-text, #7fe0b8); }
.ac .ac-pill-bad { border-color: rgba(240,106,106,0.5); background: rgba(240,106,106,0.14); color: var(--tp-danger-text, #f5a39c); }
.ac .ac-pill-warn { border-color: rgba(233,180,76,0.5); background: rgba(233,180,76,0.12); color: var(--tp-warn-text, #e9b44c); }
.ac .ac-pill-off { border-color: var(--tp-line-strong, #2e3e52); color: var(--tp-text-muted, #9aa8b6); }
.ac .ac-row-open td { background: var(--tp-tint, rgba(255,255,255,0.03)); }
.ac .ac-detail { margin-top: 16px; padding: 14px 16px; border-radius: 14px; border: 1px solid var(--tp-line-soft, #1e2b3a); background: var(--tp-inset, rgba(0,0,0,0.18)); }
.ac .ac-detail-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 12px; }
.ac .ac-detail-head h3 { margin: 0; font-size: 1rem; overflow-wrap: anywhere; }
.ac .ac-commands { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 16px; }
.ac .ac-cmd-head { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-bottom: 6px; }
.ac .ac-cmd-head .ac-small { margin: 0; }
.ac pre { margin: 6px 0 0; padding: 10px 12px; border-radius: 10px; border: 1px solid var(--tp-line-soft, #1e2b3a); background: var(--tp-bg, #0b1118); color: var(--tp-text, #e7edf3); font-family: ui-monospace, Consolas, monospace; font-size: 0.85rem; line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 320px; overflow: auto; }
.ac .ac-cmd { border-left: 3px solid var(--tp-accent, #3fc28f); }
.ac .ac-out-err { border-left: 3px solid rgba(240,106,106,0.6); }
@media (max-width: 640px) { .ac .ac-filters .tpa-btn { flex: 1 1 100%; } .ac .ac-filter { flex: 1 1 130px; } }
`;

export default Activity;