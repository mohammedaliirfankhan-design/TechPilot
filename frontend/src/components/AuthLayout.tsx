// authlayout-version: 2
import type { ReactNode } from "react";

import Logo from "./Logo";
import ThemeIconButton from "./ThemeIconButton";
import "../auth.css";

type AuthLayoutProps = {
  title: string;
  subtitle: string;
  onBack?: () => void;
  children: ReactNode;
};

const POINTS = [
  {
    title: "Observe",
    text: "Health and network findings for every enrolled device.",
    icon: <path d="M3 12h4l3-8 4 16 3-8h4" />,
  },
  {
    title: "Fix",
    text: "Run PowerShell or CMD without taking over the screen.",
    icon: (
      <>
        <path d="M4 17l6-5-6-5" />
        <path d="M12 19h8" />
      </>
    ),
  },
  {
    title: "Take over",
    text: "Full remote control when hands on the screen really help.",
    icon: (
      <>
        <rect x="3" y="4" width="18" height="12" rx="2" />
        <path d="M8 20h8" />
        <path d="M12 16v4" />
      </>
    ),
  },
];

function AuthLayout({ title, subtitle, onBack, children }: AuthLayoutProps) {
  return (
    <div className="tpu">
      <aside className="tpu-side" aria-hidden="true">
        <div className="tpu-glow" />

        <div className="tpu-brand">
          <Logo size={30} />
          TechAIPILOT
        </div>

        <div className="tpu-side-copy">
          <p className="tpu-side-title">
            See the problem before you take the screen.
          </p>

          <ul>
            {POINTS.map((point) => (
              <li key={point.title}>
                <span className="tpu-point-icon">
                  <svg
                    width="22"
                    height="22"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    {point.icon}
                  </svg>
                </span>
                <div>
                  <strong>{point.title}</strong>
                  <span>{point.text}</span>
                </div>
              </li>
            ))}
          </ul>

          <div className="tpu-sample">
            <div className="tpu-sample-head">
              <strong>FIN-LAPTOP-0412</strong>
              <span>Example</span>
            </div>
            <ul>
              <li>Firewall on</li>
              <li>Antivirus on</li>
              <li>No risky downloads</li>
            </ul>
          </div>
        </div>

        <p className="tpu-side-foot">Secure remote support for Windows endpoints</p>
      </aside>

      <main className="tpu-main">
        <div className="tpu-top">
          <div className="tpu-brand tpu-brand-mobile">
            <Logo size={30} />
            TechAIPILOT
          </div>

          <ThemeIconButton className="tpu-theme-btn" />

          {onBack && (
            <button type="button" className="tpu-back" onClick={onBack}>
              <svg
                aria-hidden="true"
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="m15 6-6 6 6 6" />
              </svg>
              Back to home
            </button>
          )}
        </div>

        <section className="tpu-card" aria-labelledby="tpu-title">
          <h1 id="tpu-title">{title}</h1>
          <p className="tpu-subtitle">{subtitle}</p>
          {children}
        </section>
      </main>
    </div>
  );
}

export function PasswordInput({
  id,
  value,
  onChange,
  autoComplete,
  disabled,
  describedBy,
  visible,
  onToggle,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  disabled: boolean;
  describedBy?: string;
  visible: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="tpu-password">
      <input
        id={id}
        type={visible ? "text" : "password"}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        autoComplete={autoComplete}
        disabled={disabled}
        aria-describedby={describedBy}
      />
      <button
        type="button"
        className="tpu-reveal"
        onClick={onToggle}
        aria-label={visible ? "Hide password" : "Show password"}
        aria-pressed={visible}
        disabled={disabled}
      >
        {visible ? "Hide" : "Show"}
      </button>
    </div>
  );
}

export default AuthLayout;
