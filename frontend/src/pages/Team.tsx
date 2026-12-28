// team-page: v1
import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";

import {
  ROLE_HELP,
  ROLE_LABELS,
  cancelInvite,
  changeRole,
  createInvite,
  createMember,
  getTeam,
  removeMember,
  setMemberPassword,
} from "../team";
import type { InviteResult, Member, TeamData } from "../team";

type TeamProps = { token: string };

const STYLES = `
.tm { display: flex; flex-direction: column; gap: 20px; }
.tm h2 { margin: 0; font-size: 1.1rem; }
.tm .tm-muted { margin: 4px 0 0; color: var(--tp-text-muted, #9aa8b6); font-size: 0.9rem; line-height: 1.5; }
.tm .tm-error { margin: 12px 0 0; color: var(--tp-danger-text, #f5a39c); line-height: 1.5; }
.tm .tm-notice { margin: 0; padding: 12px 16px; border-radius: 12px; border: 1px solid var(--tp-accent, #3fc28f); background: var(--tp-tint, rgba(255,255,255,0.03)); overflow-wrap: anywhere; }
.tm .tm-list { list-style: none; margin: 14px 0 0; padding: 0; display: flex; flex-direction: column; }
.tm .tm-list li { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 0; border-top: 1px solid var(--tp-line-soft, #1e2b3a); }
.tm .tm-who { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1 1 240px; overflow-wrap: anywhere; }
.tm .tm-small { font-size: 0.82rem; color: var(--tp-text-muted, #9aa8b6); }
.tm .tm-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.tm select, .tm input[type="email"], .tm input[type="text"], .tm input[type="password"] { min-height: 40px; padding: 0 10px; border-radius: 10px; border: 1px solid var(--tp-line-soft, #1e2b3a); background: transparent; color: inherit; font: inherit; box-sizing: border-box; }
.tm .tm-form { display: grid; grid-template-columns: 1fr 200px; gap: 12px; margin-top: 14px; }
.tm .tm-form .tm-wide { grid-column: 1 / -1; }
.tm .tm-field { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.tm .tm-field > label { font-weight: 600; font-size: 0.9rem; }
.tm .tm-field input, .tm .tm-field select { width: 100%; }
.tm .tm-tabs { display: flex; gap: 8px; margin-top: 12px; flex-wrap: wrap; }
.tm .tm-badge { display: inline-block; padding: 1px 8px; border-radius: 999px; border: 1px solid var(--tp-line-soft, #1e2b3a); font-size: 0.75rem; }
.tm .tm-confirm { margin-top: 10px; padding: 12px 14px; border-radius: 12px; border: 1px solid rgba(233,180,76,0.5); background: rgba(233,180,76,0.06); width: 100%; }
@media (max-width: 640px) { .tm .tm-form { grid-template-columns: 1fr; } }
`;

type Mode = "invite" | "create";

const date = (value: string | null) => (value ? new Date(value).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");

/** The account owner manages who can sign in, and what each person may do. */
export default function Team({ token }: TeamProps) {
  const [data, setData] = useState<TeamData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [mode, setMode] = useState<Mode>("invite");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("TECHNICIAN");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<InviteResult | null>(null);
  const [copied, setCopied] = useState(false);

  const [removing, setRemoving] = useState<number | null>(null);
  const [resetting, setResetting] = useState<number | null>(null);
  const [newPassword, setNewPassword] = useState("");

  const load = useCallback(async () => {
    try {
      setData(await getTeam(token));
      setLoadError(null);
    } catch (problem) {
      setLoadError(problem instanceof Error ? problem.message : "Could not load the team.");
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (work: () => Promise<string | void>) => {
    setError(null);
    setNotice(null);

    try {
      const message = await work();

      if (message) {
        setNotice(message);
      }

      await load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Something went wrong.");
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();

    if (busy) {
      return;
    }

    setBusy(true);
    setError(null);
    setNotice(null);
    setResult(null);
    setCopied(false);

    try {
      if (mode === "invite") {
        const made = await createInvite(token, email.trim(), role);
        setResult(made);
      } else {
        await createMember(token, email.trim(), role, password);
        setNotice(`Created the account for ${email.trim().toLowerCase()}. Give them the password you chose and ask them to sign in.`);
        setPassword("");
      }

      setEmail("");
      await load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setError("Could not copy. Select the link and copy it by hand.");
    }
  };

  const person = (member: Member) => (
    <li key={member.user_id}>
      <div className="tm-who">
        <strong>
          {member.email}
          {member.is_you ? " (you)" : ""}
        </strong>
        <span className="tm-small">Joined {date(member.joined_at)}</span>
      </div>

      {member.role === "OWNER" ? (
        <span className="tm-badge">{ROLE_LABELS.OWNER}</span>
      ) : (
        <div className="tm-actions">
          <select
            aria-label={`Role of ${member.email}`}
            value={member.role}
            onChange={(event) => {
              const next = event.target.value;

              void act(async () => {
                await changeRole(token, member.user_id, next);
                return `${member.email} is now a ${ROLE_LABELS[next]}.`;
              });
            }}
          >
            <option value="TECHNICIAN">{ROLE_LABELS.TECHNICIAN}</option>
            <option value="VIEWER">{ROLE_LABELS.VIEWER}</option>
          </select>
          <button type="button" className="tpa-btn" onClick={() => { setResetting(member.user_id); setNewPassword(""); setRemoving(null); }}>
            New password
          </button>
          <button type="button" className="tpa-btn" onClick={() => { setRemoving(member.user_id); setResetting(null); }}>
            Remove
          </button>
        </div>
      )}

      {removing === member.user_id && (
        <div className="tm-confirm" role="alertdialog" aria-label={`Remove ${member.email}`}>
          <strong>Remove {member.email}?</strong>
          <p className="tm-muted">They lose access at once. Everything they did stays on the Activity page.</p>
          <div className="tm-actions">
            <button
              type="button"
              className="tpa-btn tpa-btn-primary"
              onClick={() =>
                void act(async () => {
                  await removeMember(token, member.user_id);
                  setRemoving(null);
                  return `Removed ${member.email}.`;
                })
              }
            >
              Yes, remove
            </button>
            <button type="button" className="tpa-btn" onClick={() => setRemoving(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {resetting === member.user_id && (
        <div className="tm-confirm">
          <label htmlFor={`tm-pw-${member.user_id}`}>
            <strong>New password for {member.email}</strong>
          </label>
          <div className="tm-actions" style={{ marginTop: 8 }}>
            <input
              id={`tm-pw-${member.user_id}`}
              type="password"
              autoComplete="new-password"
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
              placeholder="At least 8 characters"
            />
            <button
              type="button"
              className="tpa-btn tpa-btn-primary"
              disabled={newPassword.length < 8}
              onClick={() =>
                void act(async () => {
                  await setMemberPassword(token, member.user_id, newPassword);
                  setResetting(null);
                  setNewPassword("");
                  return `Saved a new password for ${member.email}. Tell them the new password.`;
                })
              }
            >
              Save password
            </button>
            <button type="button" className="tpa-btn" onClick={() => setResetting(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </li>
  );

  return (
    <div className="tm">
      <style>{STYLES}</style>

      {notice && (
        <p className="tm-notice" role="status">
          {notice}
        </p>
      )}

      {loadError && (
        <p className="tm-error" role="alert">
          {loadError}
        </p>
      )}

      <section className="tph-card" aria-labelledby="tm-add">
        <h2 id="tm-add">Add a teammate</h2>
        <p className="tm-muted">Send an invitation link, or create the account yourself with a first password.</p>

        <div className="tm-tabs" role="group" aria-label="How to add">
          <button type="button" className={`tpa-btn ${mode === "invite" ? "tpa-btn-primary" : ""}`} aria-pressed={mode === "invite"} onClick={() => { setMode("invite"); setResult(null); }}>
            Send an invitation
          </button>
          <button type="button" className={`tpa-btn ${mode === "create" ? "tpa-btn-primary" : ""}`} aria-pressed={mode === "create"} onClick={() => { setMode("create"); setResult(null); }}>
            Create an account
          </button>
        </div>

        <form className="tm-form" onSubmit={(event) => void submit(event)}>
          <div className="tm-field">
            <label htmlFor="tm-email">Email</label>
            <input id="tm-email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="off" required />
          </div>

          <div className="tm-field">
            <label htmlFor="tm-role">Role</label>
            <select id="tm-role" value={role} onChange={(event) => setRole(event.target.value)}>
              <option value="TECHNICIAN">{ROLE_LABELS.TECHNICIAN}</option>
              <option value="VIEWER">{ROLE_LABELS.VIEWER}</option>
            </select>
          </div>

          <p className="tm-muted tm-wide">{ROLE_HELP[role]}</p>

          {mode === "create" && (
            <div className="tm-field tm-wide">
              <label htmlFor="tm-password">First password</label>
              <input
                id="tm-password"
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="new-password"
                placeholder="At least 8 characters"
                required
              />
            </div>
          )}

          <div className="tm-actions tm-wide">
            <button type="submit" className="tpa-btn tpa-btn-primary" disabled={busy || !email.trim() || (mode === "create" && password.length < 8)}>
              {busy ? "Working..." : mode === "invite" ? "Send invitation" : "Create account"}
            </button>
          </div>
        </form>

        {error && (
          <p className="tm-error" role="alert">
            {error}
          </p>
        )}

        {result && (
          <div className="tm-confirm" role="status">
            <strong>
              {result.emailed ? `Invitation emailed to ${result.email}.` : `Invitation ready for ${result.email}. The email could not be sent, so share this link yourself.`}
            </strong>
            <p className="tm-muted">The link works once and for 7 days.</p>
            <div className="tm-actions" style={{ marginTop: 8 }}>
              <input type="text" readOnly aria-label="Invitation link" value={result.link} style={{ flex: "1 1 320px" }} onFocus={(event) => event.target.select()} />
              <button type="button" className="tpa-btn" onClick={() => void copy(result.link)}>
                {copied ? "Copied" : "Copy link"}
              </button>
            </div>
          </div>
        )}
      </section>

      <section className="tph-card" aria-labelledby="tm-people">
        <h2 id="tm-people">People with access</h2>
        {!data && !loadError && <p className="tm-muted">Loading...</p>}
        {data && <ul className="tm-list">{data.members.map(person)}</ul>}
      </section>

      {data && data.invites.length > 0 && (
        <section className="tph-card" aria-labelledby="tm-pending">
          <h2 id="tm-pending">Waiting to join</h2>
          <ul className="tm-list">
            {data.invites.map((invite) => (
              <li key={invite.id}>
                <div className="tm-who">
                  <strong>{invite.email}</strong>
                  <span className="tm-small">
                    {ROLE_LABELS[invite.role] ?? invite.role} - {invite.expired ? "expired" : `valid until ${date(invite.expires_at)}`}
                  </span>
                </div>
                <button
                  type="button"
                  className="tpa-btn"
                  aria-label={`Cancel invitation for ${invite.email}`}
                  onClick={() => void act(async () => { await cancelInvite(token, invite.id); return `Cancelled the invitation for ${invite.email}.`; })}
                >
                  Cancel
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}