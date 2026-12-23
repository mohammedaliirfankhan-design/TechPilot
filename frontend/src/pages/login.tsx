import { useState } from "react";
import type { FormEvent } from "react";

import { loginUser, verifyLoginCode } from "../api";
import AuthLayout, { PasswordInput } from "../components/AuthLayout";

type LoginProps = {
  onLoginSuccess: (token: string) => void;
  onCreateAccount: () => void;
  onBack?: () => void;
};

function Login({ onLoginSuccess, onCreateAccount, onBack }: LoginProps) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Second step, only for accounts with two-step sign-in switched on.
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [useRecovery, setUseRecovery] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");

    const normalizedEmail = email.trim();

    if (!normalizedEmail) {
      setError("Enter your email address.");
      return;
    }

    if (!password) {
      setError("Enter your password.");
      return;
    }

    setIsSubmitting(true);

    try {
      const response = await loginUser(normalizedEmail, password);

      if (response.mfa_required && response.mfa_token) {
        setMfaToken(response.mfa_token);
        setCode("");
        setUseRecovery(false);
        return;
      }

      if (!response.access_token) {
        setError("Unable to sign in. Please try again.");
        return;
      }

      // App.tsx stores the token and loads the user.
      onLoginSuccess(response.access_token);
    } catch (loginError) {
      setError(
        loginError instanceof Error
          ? loginError.message
          : "Unable to sign in. Please try again.",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const backToPassword = () => {
    setMfaToken(null);
    setCode("");
    setPassword("");
    setError("");
  };

  const handleCode = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");

    if (!mfaToken) {
      return;
    }

    if (!code.trim()) {
      setError(useRecovery ? "Enter one of your recovery codes." : "Enter the 6-digit code from your app.");
      return;
    }

    setIsSubmitting(true);

    try {
      const response = await verifyLoginCode(mfaToken, code.trim());
      onLoginSuccess(response.access_token);
    } catch (verifyError) {
      const message =
        verifyError instanceof Error
          ? verifyError.message
          : "Unable to sign in. Please try again.";

      if (/sign in again/i.test(message)) {
        // The ticket ran out (5 minutes): start over.
        setMfaToken(null);
        setPassword("");
        setCode("");
      }

      setError(message);
    } finally {
      setIsSubmitting(false);
    }
  };

  if (mfaToken) {
    return (
      <AuthLayout
        title="Two-step verification"
        subtitle={
          useRecovery
            ? "Enter one of your recovery codes. Each one works once."
            : "Enter the 6-digit code from your authenticator app."
        }
      >
        <form className="tpu-form" onSubmit={handleCode} noValidate>
          <div className="tpu-field">
            <label htmlFor="login-code">{useRecovery ? "Recovery code" : "Authentication code"}</label>
            <input
              id="login-code"
              type="text"
              value={code}
              onChange={(event) => setCode(event.target.value)}
              inputMode={useRecovery ? "text" : "numeric"}
              autoComplete="one-time-code"
              autoCapitalize="none"
              spellCheck={false}
              placeholder={useRecovery ? "xxxxx-xxxxx" : "123456"}
              maxLength={useRecovery ? 16 : 7}
              disabled={isSubmitting}
              autoFocus
            />
          </div>

          {error && (
            <p className="tpu-error" role="alert">
              {error}
            </p>
          )}

          <button type="submit" className="tpu-submit" disabled={isSubmitting}>
            {isSubmitting ? "Checking..." : "Verify and sign in"}
          </button>
        </form>

        <p className="tpu-switch">
          <button
            type="button"
            onClick={() => {
              setUseRecovery((value) => !value);
              setCode("");
              setError("");
            }}
            disabled={isSubmitting}
          >
            {useRecovery ? "Use the code from my app instead" : "I lost my phone: use a recovery code"}
          </button>
        </p>

        <p className="tpu-switch">
          <button type="button" onClick={backToPassword} disabled={isSubmitting}>
            Use a different account
          </button>
        </p>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title="Sign in"
      subtitle="Welcome back. Sign in to your TechAIPILOT workspace."
      onBack={onBack}
    >
      <form className="tpu-form" onSubmit={handleSubmit} noValidate>
        <div className="tpu-field">
          <label htmlFor="login-email">Email</label>
          <input
            id="login-email"
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            autoComplete="email"
            disabled={isSubmitting}
            autoFocus
          />
        </div>

        <div className="tpu-field">
          <label htmlFor="login-password">Password</label>
          <PasswordInput
            id="login-password"
            value={password}
            onChange={setPassword}
            autoComplete="current-password"
            disabled={isSubmitting}
            visible={showPassword}
            onToggle={() => setShowPassword((value) => !value)}
          />
        </div>

        {error && (
          <p className="tpu-error" role="alert">
            {error}
          </p>
        )}

        <button type="submit" className="tpu-submit" disabled={isSubmitting}>
          {isSubmitting ? "Signing in\u2026" : "Sign in"}
        </button>
      </form>

      <p className="tpu-switch">
        New to TechAIPILOT?{" "}
        <button type="button" onClick={onCreateAccount} disabled={isSubmitting}>
          Create an account
        </button>
      </p>
    </AuthLayout>
  );
}

export default Login;