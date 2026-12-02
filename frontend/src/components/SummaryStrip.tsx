// summary-strip-version: 2
import { useOverview } from "../overview";

type Target = "devices" | "network-security" | "file-activity";

type SummaryStripProps = {
  token: string;
  // Snapshots with a firewall profile off, already loaded by the Home page.
  firewallOff: number;
  onNavigate: (page: Target) => void;
};

type Item = { key: string; text: string; tone: "warn" | "danger"; to: Target };

function plural(n: number, one: string, many: string): string {
  return n === 1 ? `1 ${one}` : `${n} ${many}`;
}

function SummaryStrip({ token, firewallOff, onNavigate }: SummaryStripProps) {
  const overview = useOverview(token);

  // No devices yet (Home explains that itself) or an older server: show nothing.
  if (!overview || overview.devices.total === 0) {
    return null;
  }

  const { devices, findings } = overview;
  const items: Item[] = [];

  if (devices.offline > 0) {
    items.push({
      key: "offline",
      text: devices.offline === 1 ? "1 PC is offline" : `${devices.offline} PCs are offline`,
      tone: "warn",
      to: "devices",
    });
  }

  if (findings.open > 0) {
    items.push({
      key: "findings",
      text:
        plural(findings.open, "open finding", "open findings") +
        (findings.serious > 0 ? ` (${findings.serious} serious)` : ""),
      tone: findings.serious > 0 ? "danger" : "warn",
      to: "file-activity",
    });
  }

  if (firewallOff > 0) {
    items.push({
      key: "firewall",
      text: plural(firewallOff, "firewall-off report", "firewall-off reports"),
      tone: "danger",
      to: "network-security",
    });
  }

  const tone = items.some((item) => item.tone === "danger") ? "danger" : items.length > 0 ? "warn" : "ok";

  const headline =
    items.length === 0
      ? "Everything looks fine"
      : items.length === 1
      ? "1 thing needs a look"
      : `${items.length} things need a look`;

  return (
    <section className={`tpsum tpsum-${tone}`} aria-label="Status summary">
      <div className="tpsum-head">
        <span className="tpsum-icon" aria-hidden="true">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            {tone === "ok" ? <path d="M5 12.5l4.5 4.5L19 7.5" /> : <path d="M12 3l10 18H2zM12 10v4M12 17h.01" />}
          </svg>
        </span>

        <div>
          <strong>{headline}</strong>
          <p>
            {plural(devices.online, "PC", "PCs")} online of {devices.total}
            {items.length === 0 ? ", and no open findings." : "."}
          </p>
        </div>
      </div>

      {items.length > 0 && (
        <ul className="tpsum-items">
          {items.map((item) => (
            <li key={item.key}>
              <button type="button" className={`tpsum-chip tpsum-chip-${item.tone}`} onClick={() => onNavigate(item.to)}>
                {item.text}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default SummaryStrip;
