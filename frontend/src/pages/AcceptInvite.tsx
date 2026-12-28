// accept-invite-version: 1
import { useEffect, useState } from "react";
import type { FormEvent } from "react";

import AuthLayout, { PasswordInput } from "../components/AuthLayout";
import { ROLE_LABELS, acceptInvite, getInviteInfo } from "../team";

type AcceptInviteProps = {
  inviteToken: string;
  onDone: (accessToken: string) => void;
  onCancel: () => void;
};

/** The page a teammate lands on from the invitation link: choose a password and join. */
export default function AcceptInvite({ inviteToken, onDone, onCancel }: AcceptInviteProps) {
  const [info, setInfo] = useState<{ email: string; role: string } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;

    getInviteInfo(inviteToken)
      .then((found) => {
        if (!cancelled) {
          setInfo(found);
        }
      })
      .catch((problem) => {
        if (!cancelled) {
          setLoadError(problem instanceof Error ? problem.message : "This invitation could not be checked.");
        }
      });

    return () => {
      cancelled = true;
    };
  }, [inviteToken]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError("");

    if (password.length < 8) {
      setError("Use a password of at least 8 characters.");
      return;
    }

    if (password !== again) {
      setError("The two passwords are not the same.");
      return;
    }

    setBusy(true);

    try {
      const result = await acceptInvite(inviteToken, password);
      onDone(result.access_token);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not join. Please try again.");
      setBusy(false);
    }
  };

  if (loadError) {
    return (
      <AuthLayout title="Invitation" subtitle="We could not open this invitation.">
        <p className="tpu-error" role="alert">
          {loadError}
        </p>
        <p className="tpu-switch">
          <button type="button" onClick={onCancel}>
            Go to sign in
          </button>
        </p>
      </AuthLayout>
    );
  }

  if (!info) {
    return (
      <AuthLayout title="Invitation" subtitle="Checking your invitation...">
        <p className="tpu-subtitle" role="status">
          One moment.
        </p>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title="Join TechAIPILOT"
      subtitle={`You are invited as a ${ROLE_LABELS[info.role] ?? info.role}. Choose a password for ${info.email}.`}
    >
      <form className="tpu-form" onSubmit={(event) => void submit(event)} noValidate>
        <div className="tpu-field">
          <label htmlFor="invite-email">Email</label>
          <input id="invite-email" type="email" value={info.email} readOnly />
        </div>

        <div className="tpu-field">
          <label htmlFor="invite-password">Password</label>
          <PasswordInput
            id="invite-password"
            value={password}
            onChange={setPassword}
            autoComplete="new-password"
            disabled={busy}
            visible={show}
            onToggle={() => setShow((value) => !value)}
          />
        </div>

        <div className="tpu-field">
          <label htmlFor="invite-again">Repeat the password</label>
          <PasswordInput
            id="invite-again"
            value={again}
            onChange={setAgain}
            autoComplete="new-password"
            disabled={busy}
            visible={show}
            onToggle={() => setShow((value) => !value)}
          />
        </div>

        {error && (
          <p className="tpu-error" role="alert">
            {error}
          </p>
        )}

        <button type="submit" className="tpu-submit" disabled={busy}>
          {busy ? "Joining..." : "Join"}
        </button>
      </form>
    </AuthLayout>
  );
}