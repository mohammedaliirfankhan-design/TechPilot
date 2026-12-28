// reports-version: 1
import { getEvents } from "./activity";
import type { ActivityEvent } from "./activity";
import { getAgents } from "./api";
import type { Agent } from "./api";
import { deviceName } from "./lib/agentVersion";
import type { GroupMap } from "./deviceGroups";
import { fetchOnline } from "./scripts";

const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL ||
  "http://localhost:8000"
).replace(/\/+$/, "");

/** Most activity rows one report may hold. */
export const MAX_ACTIVITY_ROWS = 2000;
/** The server returns at most this many findings at once. */
export const MAX_FINDING_ROWS = 200;

export type Table = {
  title: string;
  header: string[];
  rows: string[][];
  /** True when more rows exist than the report holds. */
  cut: boolean;
};

/* ------------------------------------------------------------------ output */

/** One spreadsheet cell, safe against formulas ("=", "+", "-", "@") and quotes. */
export function csvCell(value: string | number | null | undefined): string {
  let text = value === null || value === undefined ? "" : String(value);

  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }

  return `"${text.replace(/"/g, '""')}"`;
}

export function toCsv(table: Table): string {
  // The leading byte-order mark makes Excel read accents and symbols correctly.
  return "\uFEFF" + [table.header, ...table.rows].map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

export function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function toPrintHtml(table: Table, subtitle: string): string {
  const head = table.header.map((cell) => `<th>${escapeHtml(cell)}</th>`).join("");
  const body = table.rows
    .map((row) => `<tr>${row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`)
    .join("");

  return (
    `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(table.title)}</title><style>` +
    `@page{size:A4 landscape;margin:12mm}body{font-family:Arial,Helvetica,sans-serif;color:#111;font-size:10px}` +
    `h1{font-size:18px;margin:0 0 4px}p{margin:0 0 10px;color:#444}` +
    `table{width:100%;border-collapse:collapse;table-layout:auto}th,td{border:1px solid #bbb;padding:3px 5px;text-align:left;vertical-align:top;word-break:break-word}` +
    `th{background:#eee}thead{display:table-header-group}tr{page-break-inside:avoid}` +
    `</style></head><body><h1>${escapeHtml(table.title)}</h1><p>${escapeHtml(subtitle)}</p>` +
    `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></body></html>`
  );
}

export function fileStamp(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");

  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function downloadCsv(table: Table, baseName: string): void {
  const blob = new Blob([toCsv(table)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");

  link.href = url;
  link.download = `${baseName}-${fileStamp()}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Opens the browser's print window for the table. Choose "Save as PDF" there. */
export function printTable(table: Table, subtitle: string): void {
  const frame = document.createElement("iframe");

  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;";
  document.body.appendChild(frame);

  const doc = frame.contentDocument;

  if (!doc || !frame.contentWindow) {
    frame.remove();
    throw new Error("Your browser would not open the print window.");
  }

  doc.open();
  doc.write(toPrintHtml(table, subtitle));
  doc.close();

  const win = frame.contentWindow;

  window.setTimeout(() => {
    win.focus();
    win.print();
    window.setTimeout(() => frame.remove(), 60_000);
  }, 150);
}

/* ------------------------------------------------------------------ helpers */

const stamp = (value: string | null | undefined) => (value ? new Date(value).toLocaleString("en-GB") : "");

/** Device IDs to keep: everything for "", the PCs of one group otherwise. */
export function allowedDevices(agents: Agent[], groups: GroupMap, group: string): Set<string> | null {
  if (!group) {
    return null;
  }

  return new Set(agents.filter((agent) => groups[agent.device_id] === group).map((agent) => agent.device_id));
}

/* ------------------------------------------------------------------ the three reports */

export async function devicesReport(token: string, groups: GroupMap, group: string): Promise<Table> {
  const [agents, online] = await Promise.all([getAgents(token), fetchOnline(token)]);
  const list = Array.isArray(agents) ? agents : [];
  const allowed = allowedDevices(list, groups, group);

  const rows = list
    .filter((agent) => !allowed || allowed.has(agent.device_id))
    .sort((a, b) => deviceName(a).localeCompare(deviceName(b)))
    .map((agent) => [
      deviceName(agent),
      agent.hostname,
      groups[agent.device_id] ?? "",
      online === null ? "" : online[agent.device_id] ? "Online" : "Offline",
      `${agent.operating_system} ${agent.os_version}`.trim(),
      agent.agent_version,
      stamp(agent.registered_at),
      agent.device_id,
    ]);

  return {
    title: "Devices",
    header: ["Name", "Hostname", "Group", "Status", "Operating system", "Agent", "Enrolled", "Device ID"],
    rows,
    cut: false,
  };
}

type FindingRow = {
  device_id: string;
  hostname: string | null;
  display_name: string | null;
  rule: string;
  severity: string;
  title: string;
  detail: string | null;
  occurred_at: string | null;
  occurrences: number;
  emailed: boolean;
  dismissed: boolean;
};

export async function alertsReport(
  token: string,
  groups: GroupMap,
  group: string,
  days: number,
  includeDismissed: boolean,
): Promise<Table> {
  const agents = await getAgents(token);
  const allowed = allowedDevices(Array.isArray(agents) ? agents : [], groups, group);

  let response: Response;

  try {
    response = await fetch(
      `${API_BASE_URL}/api/v1/security/files/findings?hours=${days * 24}&limit=${MAX_FINDING_ROWS}&view=${
        includeDismissed ? "all" : "active"
      }`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
  } catch {
    throw new Error("Could not reach the server. Check your connection and try again.");
  }

  if (!response.ok) {
    throw new Error(`Could not load the alerts (${response.status}).`);
  }

  const body = (await response.json()) as { findings?: FindingRow[]; total?: number };
  const all = Array.isArray(body.findings) ? body.findings : [];
  const kept = all.filter((finding) => !allowed || allowed.has(finding.device_id));

  return {
    title: "Alerts",
    header: ["Last seen", "PC", "Group", "Severity", "Rule", "Alert", "Detail", "Times seen", "Emailed", "Dismissed"],
    rows: kept.map((finding) => [
      stamp(finding.occurred_at),
      finding.display_name || finding.hostname || finding.device_id,
      groups[finding.device_id] ?? "",
      finding.severity,
      finding.rule,
      finding.title,
      finding.detail ?? "",
      String(finding.occurrences),
      finding.emailed ? "Yes" : "No",
      finding.dismissed ? "Yes" : "No",
    ]),
    cut: typeof body.total === "number" ? body.total > all.length : all.length >= MAX_FINDING_ROWS,
  };
}

export async function activityReport(token: string, groups: GroupMap, group: string, days: number): Promise<Table> {
  const agents = await getAgents(token);
  const allowed = allowedDevices(Array.isArray(agents) ? agents : [], groups, group);
  const since = Date.now() - days * 24 * 3600 * 1000;
  const kept: ActivityEvent[] = [];

  let before: number | null = null;
  let cut = false;
  let done = false;

  while (!done) {
    const page = await getEvents(token, { category: "", risk: "", q: "" }, before);

    for (const event of page.items) {
      const at = event.at ? new Date(event.at).getTime() : 0;

      if (at < since) {
        done = true;
        break;
      }

      if (allowed && !(event.device_id && allowed.has(event.device_id))) {
        continue;
      }

      if (kept.length >= MAX_ACTIVITY_ROWS) {
        cut = true;
        done = true;
        break;
      }

      kept.push(event);
    }

    if (page.next_before_id === null) {
      done = true;
    }

    before = page.next_before_id;
  }

  return {
    title: "Activity",
    header: ["When", "Event", "Category", "Message", "PC", "Group", "By", "Risk", "Result"],
    rows: kept.map((event) => [
      stamp(event.at),
      event.event_type,
      event.category,
      event.message,
      event.device_name ?? event.device_id ?? "",
      event.device_id ? groups[event.device_id] ?? "" : "",
      event.actor ?? "System",
      event.risk,
      event.status,
    ]),
    cut,
  };
}