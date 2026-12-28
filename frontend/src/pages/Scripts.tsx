// scripts-page: v2
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";

import { closeShellSessionOnExit, getAgents } from "../api";
import type { Agent, ShellType } from "../api";
import { newRun, runOnDevices } from "../bulkRun";
import type { DeviceRun } from "../bulkRun";
import { deviceName } from "../lib/agentVersion";
import { getDeviceGroups, groupCounts } from "../deviceGroups";
import type { GroupMap } from "../deviceGroups";
import { createScript, deleteScript, fetchOnline, listScripts, logBulkRun, updateScript } from "../scripts";
import type { OnlineMap, SavedScript } from "../scripts";

type ScriptsProps = {
  token: string;
  /** Wait between status checks while running. Tests use 0. */
  pollMs?: number;
};

type Draft = { id: number | null; name: string; shell_type: string; body: string };

const EMPTY: Draft = { id: null, name: "", shell_type: "POWERSHELL", body: "" };

const STATE_LABEL: Record<DeviceRun["state"], string> = {
  queued: "Waiting",
  opening: "Connecting",
  running: "Running",
  done: "Done",
  failed: "Failed",
  skipped: "Skipped",
};

function shellLabel(shell: string): string {
  return shell === "CMD" ? "Command Prompt" : "PowerShell";
}

function Scripts({ token, pollMs }: ScriptsProps) {
  const [scripts, setScripts] = useState<SavedScript[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [agents, setAgents] = useState<Agent[]>([]);
  const [online, setOnline] = useState<OnlineMap | null>(null);
  const [groups, setGroups] = useState<GroupMap>({});
  const [scriptId, setScriptId] = useState<number | "">("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [runs, setRuns] = useState<DeviceRun[]>([]);
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);

  const cancelled = useRef(false);
  const mounted = useRef(true);
  const openSessions = useRef<Set<number>>(new Set());

  const load = useCallback(async () => {
    setLoadError(null);

    try {
      setScripts(await listScripts(token));
    } catch (problem) {
      setLoadError(problem instanceof Error ? problem.message : "Could not load your scripts.");
      setScripts((current) => current ?? []);
    }
  }, [token]);

  useEffect(() => {
    void load();

    void (async () => {
      try {
        const list = await getAgents(token);
        setAgents(Array.isArray(list) ? list : []);
      } catch {
        // The run section shows an empty list.
      }

      setGroups(await getDeviceGroups(token));

      setOnline(await fetchOnline(token));
    })();
  }, [load, token]);

  // Leaving the page stops new PCs from starting and closes any shell that is still open.
  useEffect(() => {
    mounted.current = true;

    const closeOpen = () => {
      for (const id of openSessions.current) {
        closeShellSessionOnExit(id, token);
      }

      openSessions.current.clear();
    };

    window.addEventListener("pagehide", closeOpen);

    return () => {
      mounted.current = false;
      cancelled.current = true;
      window.removeEventListener("pagehide", closeOpen);
    };
  }, [token]);

  const sortedAgents = useMemo(
    () => [...agents].sort((a, b) => deviceName(a).localeCompare(deviceName(b))),
    [agents],
  );

  const isOnline = (agent: Agent) => online === null || online[agent.device_id] === true;
  const selectedScript = scripts?.find((script) => script.id === scriptId) ?? null;

  /* ------------------------------------------------------------------ library */

  const save = async (event: FormEvent) => {
    event.preventDefault();

    if (!draft || saving) {
      return;
    }

    setSaving(true);
    setFormError(null);

    try {
      const input = { name: draft.name, shell_type: draft.shell_type, body: draft.body };
      const saved =
        draft.id === null ? await createScript(token, input) : await updateScript(token, draft.id, input);

      setDraft(null);
      setNotice(`Saved "${saved.name}".`);
      await load();
      setScriptId(saved.id);
    } catch (problem) {
      setFormError(problem instanceof Error ? problem.message : "Could not save the script.");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (script: SavedScript) => {
    try {
      await deleteScript(token, script.id);
      setDeleting(null);
      setNotice(`Deleted "${script.name}".`);

      if (scriptId === script.id) {
        setScriptId("");
      }

      await load();
    } catch (problem) {
      setDeleting(null);
      setLoadError(problem instanceof Error ? problem.message : "Could not delete the script.");
    }
  };

  /* ---------------------------------------------------------------------- run */

  const toggle = (deviceId: string) => {
    setPicked((current) => {
      const next = new Set(current);

      if (next.has(deviceId)) {
        next.delete(deviceId);
      } else {
        next.add(deviceId);
      }

      return next;
    });
  };

  const selectAllOnline = () => {
    setPicked(new Set(sortedAgents.filter(isOnline).map((agent) => agent.device_id)));
  };

  // Adds the online PCs of one group to what is already ticked.
  const selectGroup = (name: string) => {
    setPicked((current) => {
      const next = new Set(current);

      for (const agent of sortedAgents) {
        if (groups[agent.device_id] === name && isOnline(agent)) {
          next.add(agent.device_id);
        }
      }

      return next;
    });
  };

  const chosen = sortedAgents.filter((agent) => picked.has(agent.device_id));

  const start = async () => {
    if (!selectedScript || chosen.length === 0 || running) {
      return;
    }

    setConfirming(false);
    setRunError(null);
    setRunning(true);
    cancelled.current = false;

    const targets = chosen.map((agent) => ({ deviceId: agent.device_id, name: deviceName(agent) }));
    setRuns(targets.map((target) => newRun(target.deviceId, target.name)));

    await logBulkRun(token, {
      name: selectedScript.name,
      shell_type: selectedScript.shell_type,
      device_count: targets.length,
    });

    try {
      await runOnDevices(
        token,
        targets,
        selectedScript.shell_type as ShellType,
        selectedScript.body,
        {
          pollMs,
          concurrency: 4,
          isCancelled: () => cancelled.current,
          onSession: (id, open) => {
            if (open) {
              openSessions.current.add(id);
            } else {
              openSessions.current.delete(id);
            }
          },
        },
        (next) => {
          if (!mounted.current) {
            return;
          }

          setRuns((current) => current.map((run) => (run.deviceId === next.deviceId ? next : run)));
        },
      );
    } catch (problem) {
      setRunError(problem instanceof Error ? problem.message : "The run stopped unexpectedly.");
    } finally {
      if (mounted.current) {
        setRunning(false);
      }
    }
  };

  const counts = {
    done: runs.filter((run) => run.state === "done").length,
    failed: runs.filter((run) => run.state === "failed").length,
    waiting: runs.filter((run) => run.state === "queued" || run.state === "opening" || run.state === "running").length,
    skipped: runs.filter((run) => run.state === "skipped").length,
  };

  return (
    <div className="sx">
      <style>{STYLES}</style>

      {notice && (
        <p className="sx-notice" role="status">
          {notice}
        </p>
      )}

      {/* ----------------------------------------------------------- library */}

      <section className="tph-card" aria-labelledby="sx-lib-title">
        <div className="sx-row">
          <div>
            <h2 id="sx-lib-title">Saved scripts</h2>
            <p className="sx-muted">
              Keep the scripts you use often. Only the account owner can see and run them.
            </p>
          </div>
          {!draft && (
            <button
              type="button"
              className="tpa-btn tpa-btn-primary"
              onClick={() => {
                setNotice(null);
                setFormError(null);
                setDraft({ ...EMPTY });
              }}
            >
              New script
            </button>
          )}
        </div>

        {loadError && (
          <p className="sx-error" role="alert">
            {loadError}
          </p>
        )}

        {draft && (
          <form className="sx-form" onSubmit={(event) => void save(event)}>
            <div className="sx-field">
              <label htmlFor="sx-name">Name</label>
              <input
                id="sx-name"
                type="text"
                maxLength={100}
                value={draft.name}
                onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                disabled={saving}
                autoFocus
              />
            </div>

            <div className="sx-field">
              <label htmlFor="sx-shell">Shell</label>
              <select
                id="sx-shell"
                value={draft.shell_type}
                onChange={(event) => setDraft({ ...draft, shell_type: event.target.value })}
                disabled={saving}
              >
                <option value="POWERSHELL">PowerShell</option>
                <option value="CMD">Command Prompt</option>
              </select>
            </div>

            <div className="sx-field sx-field-wide">
              <label htmlFor="sx-body">Script</label>
              <textarea
                id="sx-body"
                rows={8}
                maxLength={8192}
                spellCheck={false}
                value={draft.body}
                onChange={(event) => setDraft({ ...draft, body: event.target.value })}
                disabled={saving}
              />
              <span className="sx-small">{draft.body.length} of 8,192 characters</span>
            </div>

            {formError && (
              <p className="sx-error" role="alert">
                {formError}
              </p>
            )}

            <div className="sx-actions">
              <button
                type="submit"
                className="tpa-btn tpa-btn-primary"
                disabled={saving || !draft.name.trim() || !draft.body.trim()}
              >
                {saving ? "Saving..." : "Save script"}
              </button>
              <button type="button" className="tpa-btn" onClick={() => setDraft(null)} disabled={saving}>
                Cancel
              </button>
            </div>
          </form>
        )}

        {scripts === null ? (
          <div className="tpa-skel-list" role="status" aria-label="Loading scripts">
            <span className="tpa-skel tpa-skel-block" style={{ height: 90 }} />
          </div>
        ) : scripts.length === 0 && !draft ? (
          <p className="sx-empty">No scripts yet. Choose New script to add one.</p>
        ) : (
          <ul className="sx-list">
            {scripts.map((script) => (
              <li key={script.id}>
                <div className="sx-list-main">
                  <strong>{script.name}</strong>
                  <span className="sx-small">{shellLabel(script.shell_type)}</span>
                  <pre className="sx-preview">{script.body}</pre>
                </div>

                <div className="sx-list-actions">
                  {deleting === script.id ? (
                    <>
                      <span className="sx-small">Delete this script?</span>
                      <button type="button" className="tpa-btn" onClick={() => void remove(script)}>
                        Yes, delete
                      </button>
                      <button type="button" className="tpa-btn" onClick={() => setDeleting(null)}>
                        Keep
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="tpa-btn"
                        aria-label={`Edit ${script.name}`}
                        onClick={() => {
                          setNotice(null);
                          setFormError(null);
                          setDraft({ id: script.id, name: script.name, shell_type: script.shell_type, body: script.body });
                        }}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="tpa-btn"
                        aria-label={`Delete ${script.name}`}
                        onClick={() => setDeleting(script.id)}
                      >
                        Delete
                      </button>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* --------------------------------------------------------------- run */}

      <section className="tph-card" aria-labelledby="sx-run-title">
        <h2 id="sx-run-title">Run on several PCs</h2>
        <p className="sx-muted">
          Pick a script and the PCs (or a whole group). The script runs on up to 4 PCs at a time, and every command is recorded on the
          Activity page. Keep this page open until it finishes.
        </p>

        <div className="sx-field">
          <label htmlFor="sx-pick">Script to run</label>
          <select
            id="sx-pick"
            value={scriptId}
            onChange={(event) => setScriptId(event.target.value === "" ? "" : Number(event.target.value))}
            disabled={running}
          >
            <option value="">Choose a script</option>
            {(scripts ?? []).map((script) => (
              <option key={script.id} value={script.id}>
                {script.name}
              </option>
            ))}
          </select>
        </div>

        <fieldset className="sx-devices" disabled={running}>
          <legend>PCs</legend>

          {sortedAgents.length === 0 ? (
            <p className="sx-empty">No PCs yet.</p>
          ) : (
            <>
              <div className="sx-actions">
                <button type="button" className="tpa-btn" onClick={selectAllOnline}>
                  Select all online
                </button>
                <button type="button" className="tpa-btn" onClick={() => setPicked(new Set())}>
                  Clear
                </button>
                {groupCounts(groups, sortedAgents.map((agent) => agent.device_id)).map(([name]) => {
                  const members = sortedAgents.filter((agent) => groups[agent.device_id] === name);
                  const up = members.filter(isOnline).length;

                  return (
                    <button key={name} type="button" className="tpa-btn" onClick={() => selectGroup(name)} disabled={up === 0}>
                      {`Select group: ${name} (${up} online)`}
                    </button>
                  );
                })}
              </div>

              <ul className="sx-checks">
                {sortedAgents.map((agent) => {
                  const up = isOnline(agent);

                  return (
                    <li key={agent.device_id}>
                      <label className={up ? "" : "sx-off"}>
                        <input
                          type="checkbox"
                          checked={picked.has(agent.device_id)}
                          onChange={() => toggle(agent.device_id)}
                          disabled={!up}
                        />
                        <span>
                          <strong>{deviceName(agent)}</strong>
                          <span className="sx-small">
                            {agent.display_name ? ` ${agent.hostname}` : ""}
                            {online !== null ? (up ? " - online" : " - offline") : ""}
                          </span>
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </fieldset>

        {!confirming ? (
          <div className="sx-actions">
            <button
              type="button"
              className="tpa-btn tpa-btn-primary"
              disabled={running || !selectedScript || chosen.length === 0}
              onClick={() => setConfirming(true)}
            >
              {running ? "Running..." : `Run on ${chosen.length} ${chosen.length === 1 ? "PC" : "PCs"}`}
            </button>
          </div>
        ) : (
          selectedScript && (
            <div className="sx-confirm" role="alertdialog" aria-labelledby="sx-confirm-title">
              <h3 id="sx-confirm-title">
                Run "{selectedScript.name}" on {chosen.length} {chosen.length === 1 ? "PC" : "PCs"}?
              </h3>
              <p className="sx-muted">
                The script runs with the agent's rights on each PC: {chosen.map((agent) => deviceName(agent)).join(", ")}.
                A shell that is already open on one of them will be closed.
              </p>
              <pre className="sx-preview">{selectedScript.body}</pre>
              <div className="sx-actions">
                <button type="button" className="tpa-btn tpa-btn-primary" onClick={() => void start()}>
                  Yes, run it
                </button>
                <button type="button" className="tpa-btn" onClick={() => setConfirming(false)}>
                  Cancel
                </button>
              </div>
            </div>
          )
        )}

        {runError && (
          <p className="sx-error" role="alert">
            {runError}
          </p>
        )}
      </section>

      {/* ----------------------------------------------------------- results */}

      {runs.length > 0 && (
        <section className="tph-card" aria-labelledby="sx-res-title" aria-live="polite">
          <div className="sx-row">
            <div>
              <h2 id="sx-res-title">Results</h2>
              <p className="sx-muted" data-testid="sx-summary">
                {counts.done} done, {counts.failed} failed
                {counts.waiting > 0 ? `, ${counts.waiting} still going` : ""}
                {counts.skipped > 0 ? `, ${counts.skipped} skipped` : ""}.
              </p>
            </div>
            {running && (
              <button
                type="button"
                className="tpa-btn"
                onClick={() => {
                  cancelled.current = true;
                }}
              >
                Stop starting new PCs
              </button>
            )}
          </div>

          <ul className="sx-results">
            {runs.map((run) => (
              <li key={run.deviceId}>
                <div className="sx-result-head">
                  <strong>{run.name}</strong>
                  <span className={`sx-pill sx-pill-${run.state}`}>{STATE_LABEL[run.state]}</span>
                </div>
                <p className="sx-small">{run.message}</p>

                {(run.stdout || run.stderr) && (
                  <details>
                    <summary>Output{run.exitCode !== null ? ` (exit code ${run.exitCode})` : ""}</summary>
                    {run.stdout && <pre className="sx-out">{run.stdout}</pre>}
                    {run.stderr && <pre className="sx-out sx-out-err">{run.stderr}</pre>}
                  </details>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

const STYLES = `
.sx { display: flex; flex-direction: column; gap: 20px; max-width: 900px; }
.sx h2 { margin: 0 0 4px; }
.sx h3 { margin: 0; font-size: 1rem; }
.sx .sx-muted { margin: 4px 0 0; color: var(--tp-text-muted, #9aa8b6); font-size: 0.9rem; line-height: 1.5; }
.sx .sx-small { color: var(--tp-text-muted, #9aa8b6); font-size: 0.82rem; }
.sx .sx-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
.sx .sx-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-top: 14px; }
.sx .sx-error { margin: 12px 0 0; color: var(--tp-danger-text, #f5a39c); line-height: 1.5; }
.sx .sx-notice { margin: 0; padding: 12px 16px; border-radius: 12px; border: 1px solid var(--tp-accent, #3fc28f); background: var(--tp-tint, rgba(255,255,255,0.03)); }
.sx .sx-empty { margin: 16px 0 0; color: var(--tp-text-muted, #9aa8b6); }
.sx .sx-form { display: grid; grid-template-columns: 1fr 200px; gap: 14px; margin-top: 16px; }
.sx .sx-form .sx-error, .sx .sx-form .sx-actions, .sx .sx-field-wide { grid-column: 1 / -1; }
.sx .sx-field { display: flex; flex-direction: column; gap: 6px; margin-top: 14px; min-width: 0; }
.sx .sx-form .sx-field { margin-top: 0; }
.sx .sx-field > label, .sx legend { font-weight: 600; font-size: 0.9rem; }
.sx input[type="text"], .sx select, .sx textarea { padding: 10px 12px; border-radius: 10px; border: 1px solid var(--tp-line-strong, #2e3e52); background: var(--tp-bg, #0b1118); color: var(--tp-text, #e7edf3); font: inherit; min-width: 0; max-width: 100%; }
.sx textarea { font-family: ui-monospace, Consolas, monospace; font-size: 0.88rem; line-height: 1.5; resize: vertical; }
.sx input:focus-visible, .sx select:focus-visible, .sx textarea:focus-visible, .sx button:focus-visible, .sx summary:focus-visible { outline: 2px solid var(--tp-accent, #3fc28f); outline-offset: 2px; }
.sx .sx-list, .sx .sx-results, .sx .sx-checks { list-style: none; margin: 16px 0 0; padding: 0; display: flex; flex-direction: column; }
.sx .sx-list li, .sx .sx-results li { padding: 14px 0; border-top: 1px solid var(--tp-line-soft, #1e2b3a); }
.sx .sx-list li { display: flex; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
.sx .sx-list-main { display: flex; flex-direction: column; gap: 4px; min-width: 0; flex: 1 1 320px; }
.sx .sx-list-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.sx pre { margin: 6px 0 0; padding: 10px 12px; border-radius: 10px; border: 1px solid var(--tp-line-soft, #1e2b3a); background: var(--tp-inset, rgba(0,0,0,0.18)); color: var(--tp-text, #e7edf3); font-family: ui-monospace, Consolas, monospace; font-size: 0.82rem; line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 220px; overflow: auto; }
.sx .sx-out-err { border-left: 3px solid rgba(240,106,106,0.6); }
.sx .sx-devices { margin: 16px 0 0; padding: 0; border: 0; min-width: 0; }
.sx .sx-devices legend { padding: 0; margin-bottom: 4px; }
.sx .sx-checks { margin-top: 10px; display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 8px; }
.sx .sx-checks li { padding: 0; border: 0; }
.sx .sx-checks label { display: flex; align-items: center; gap: 10px; padding: 10px 12px; border-radius: 10px; border: 1px solid var(--tp-line-soft, #1e2b3a); cursor: pointer; overflow-wrap: anywhere; }
.sx .sx-checks .sx-off { opacity: 0.55; cursor: not-allowed; }
.sx .sx-confirm { margin-top: 16px; padding: 14px 16px; border-radius: 14px; border: 1px solid rgba(233,180,76,0.5); background: rgba(233,180,76,0.06); }
.sx .sx-result-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.sx .sx-results p { margin: 4px 0 0; }
.sx details { margin-top: 6px; }
.sx summary { cursor: pointer; font-size: 0.88rem; color: var(--tp-text-soft, #c3cdd8); }
.sx .sx-pill { display: inline-block; padding: 2px 10px; border-radius: 999px; border: 1px solid var(--tp-line-strong, #2e3e52); font-size: 0.78rem; font-weight: 600; white-space: nowrap; color: var(--tp-text-muted, #9aa8b6); }
.sx .sx-pill-done { border-color: rgba(63,194,143,0.4); background: rgba(63,194,143,0.12); color: var(--tp-accent-text, #7fe0b8); }
.sx .sx-pill-failed { border-color: rgba(240,106,106,0.5); background: rgba(240,106,106,0.14); color: var(--tp-danger-text, #f5a39c); }
.sx .sx-pill-opening, .sx .sx-pill-running { border-color: rgba(233,180,76,0.5); background: rgba(233,180,76,0.12); color: var(--tp-warn-text, #e9b44c); }
@media (max-width: 640px) { .sx .sx-form { grid-template-columns: 1fr; } .sx .sx-actions .tpa-btn { flex: 1 1 auto; } }
`;

export default Scripts;