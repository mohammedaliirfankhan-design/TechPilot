// device-edit-dialog-version: 1
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";

import { renameDevice } from "../api";
import type { Agent } from "../api";
import { setDeviceGroup } from "../deviceGroups";

type DeviceEditDialogProps = {
  agent: Agent;
  group: string;
  /** Names already in use, offered as suggestions. */
  groupNames: string[];
  token: string;
  onClose: () => void;
  onRenamed: (agent: Agent) => void;
  onGroup: (deviceId: string, group: string | null) => void;
};

const STYLES = `
.dg-dialog-fields { display: flex; flex-direction: column; gap: 14px; margin-top: 8px; }
.dg-dialog-fields .dg-field { display: flex; flex-direction: column; gap: 6px; }
.dg-dialog-fields label { font-weight: 600; font-size: 0.9rem; }
.dg-dialog-fields input { min-height: 42px; padding: 0 12px; border-radius: 10px; border: 1px solid var(--tp-line-soft, #1e2b3a); background: transparent; color: inherit; font: inherit; width: 100%; box-sizing: border-box; }
form .tpp-dialog-actions, form .tpp-inline-error { margin-top: 16px; }
.dg-dialog-fields .dg-hint { margin: 0; font-size: 0.82rem; color: var(--tp-text-muted, #9aa8b6); }
`;

/** Rename a PC and put it in a group, from the Devices list. */
export default function DeviceEditDialog({
  agent,
  group,
  groupNames,
  token,
  onClose,
  onRenamed,
  onGroup,
}: DeviceEditDialogProps) {
  const [name, setName] = useState(agent.display_name ?? "");
  const [groupDraft, setGroupDraft] = useState(group);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLElement | null>(null);

  // Only what was actually changed is sent.
  const nameChanged = name.trim() !== (agent.display_name ?? "").trim();
  const groupChanged = groupDraft.trim() !== group.trim();

  useEffect(() => {
    dialogRef.current?.focus();

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };

    document.addEventListener("keydown", onKey);

    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();

    if (saving) {
      return;
    }

    if (!nameChanged && !groupChanged) {
      onClose();
      return;
    }

    setSaving(true);
    setError(null);

    try {
      if (nameChanged) {
        const updated = await renameDevice(agent.device_id, name, token);
        onRenamed(updated);
      }

      if (groupChanged) {
        const kept = await setDeviceGroup(agent.device_id, groupDraft, token);
        onGroup(agent.device_id, kept);
      }

      onClose();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not save.");
      setSaving(false);
    }
  };

  const listId = `dg-names-${agent.device_id}`;

  return (
    <div
      className="tpp-overlay"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <style>{STYLES}</style>
      <section
        ref={dialogRef}
        className="tpp-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="dg-edit-title"
        tabIndex={-1}
      >
        <div className="tpp-dialog-head">
          <h2 id="dg-edit-title">Edit PC</h2>
          <button type="button" className="tpa-icon-btn" onClick={onClose} aria-label="Close">
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </div>

        <form onSubmit={(event) => void submit(event)}>
          <div className="dg-dialog-fields">
            <div className="dg-field">
              <label htmlFor="dg-edit-name">Name</label>
              <input
                id="dg-edit-name"
                type="text"
                value={name}
                maxLength={100}
                placeholder={agent.hostname}
                onChange={(event) => setName(event.target.value)}
                disabled={saving}
              />
              <p className="dg-hint">Only the name shown in the console changes. Leave it empty to show {agent.hostname} again.</p>
            </div>

            <div className="dg-field">
              <label htmlFor="dg-edit-group">Group</label>
              <input
                id="dg-edit-group"
                type="text"
                list={listId}
                value={groupDraft}
                maxLength={60}
                placeholder="For example Sales"
                onChange={(event) => setGroupDraft(event.target.value)}
                disabled={saving}
              />
              <datalist id={listId}>
                {groupNames.map((groupName) => (
                  <option key={groupName} value={groupName} />
                ))}
              </datalist>
              <p className="dg-hint">Pick one you already use or type a new one. Leave it empty for no group. Only the account owner can change groups.</p>
            </div>
          </div>

          {error && (
            <p className="tpp-inline-error" role="alert">
              {error}
            </p>
          )}

          <div className="tpp-dialog-actions">
            <button type="button" className="tpa-btn tpp-btn-outline" onClick={onClose} disabled={saving}>
              Cancel
            </button>
            <button type="submit" className="tpa-btn tpa-btn-primary" disabled={saving}>
              {saving ? "Saving..." : "Save"}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}