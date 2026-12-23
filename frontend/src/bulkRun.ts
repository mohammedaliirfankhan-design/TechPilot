// bulk-run-version: 1
import {
  closeShellSession,
  createShellCommand,
  createShellSession,
  getShellCommand,
  getShellSession,
} from "./api";
import type { ShellType } from "./api";

export type RunState = "queued" | "opening" | "running" | "done" | "failed" | "skipped";

export type DeviceRun = {
  deviceId: string;
  name: string;
  state: RunState;
  message: string;
  exitCode: number | null;
  stdout: string;
  stderr: string;
};

export type RunOptions = {
  /** Wait between status checks. Tests use 0. */
  pollMs?: number;
  /** How many checks to wait for the PC to accept the shell. */
  openTries?: number;
  /** How many checks to wait for the command to finish. */
  runTries?: number;
  isCancelled?: () => boolean;
  /** Called with the shell session number as soon as it exists, and with null when it is closed. */
  onSession?: (sessionId: number, open: boolean) => void;
};

const wait = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

export function newRun(deviceId: string, name: string): DeviceRun {
  return { deviceId, name, state: "queued", message: "Waiting", exitCode: null, stdout: "", stderr: "" };
}

/**
 * Runs one script on one PC through the normal shell session flow: open a shell,
 * wait for the agent to accept it, send the script as one command, wait for the result,
 * and always close the shell again.
 */
export async function runOnDevice(
  token: string,
  run: DeviceRun,
  shell: ShellType,
  script: string,
  options: RunOptions,
  update: (next: DeviceRun) => void,
): Promise<DeviceRun> {
  const pollMs = options.pollMs ?? 1000;
  const openTries = options.openTries ?? 20;
  const runTries = options.runTries ?? 120;
  let current = run;

  const set = (patch: Partial<DeviceRun>) => {
    current = { ...current, ...patch };
    update(current);
  };

  if (options.isCancelled?.()) {
    set({ state: "skipped", message: "Stopped before it started." });
    return current;
  }

  let sessionId: number | null = null;

  try {
    set({ state: "opening", message: "Waiting for the PC to accept the shell..." });

    const session = await createShellSession(run.deviceId, shell, token);
    sessionId = session.session_id;
    options.onSession?.(sessionId, true);

    let active = session.status === "ACTIVE";

    for (let attempt = 0; !active && attempt < openTries; attempt += 1) {
      await wait(pollMs);

      try {
        const next = await getShellSession(sessionId, token);

        if (next.status === "ACTIVE") {
          active = true;
        } else if (next.status === "ENDED" || next.status === "CLOSED") {
          set({
            state: "failed",
            message: "The shell was closed before the script could start. Another shell may have been opened on this PC.",
          });
          return current;
        }
      } catch {
        // One failed check does not mean the shell is gone.
      }
    }

    if (!active) {
      set({ state: "failed", message: "The PC did not answer. It may be offline, asleep or busy." });
      return current;
    }

    set({ state: "running", message: "Running..." });

    const created = await createShellCommand(sessionId, script, token);
    let result = created;

    for (let attempt = 0; attempt < runTries; attempt += 1) {
      await wait(pollMs);
      result = await getShellCommand(created.command_id, token);

      if (result.status === "COMPLETED" || result.status === "FAILED" || result.status === "TIMEOUT") {
        break;
      }
    }

    const finished = result.status === "COMPLETED" || result.status === "FAILED" || result.status === "TIMEOUT";
    const detail = {
      exitCode: result.exit_code ?? null,
      stdout: result.stdout ?? "",
      stderr: result.stderr ?? "",
    };

    if (!finished) {
      set({ ...detail, state: "failed", message: "Still running after 2 minutes. Check the Activity page later." });
    } else if (result.status === "COMPLETED") {
      set({ ...detail, state: "done", message: "Finished" });
    } else if (result.status === "TIMEOUT") {
      set({ ...detail, state: "failed", message: "The PC stopped the script because it ran too long." });
    } else {
      set({
        ...detail,
        state: "failed",
        message: result.exit_code === null || result.exit_code === undefined
          ? "Finished with errors"
          : `Finished with errors (exit code ${result.exit_code})`,
      });
    }
  } catch (error) {
    set({
      state: "failed",
      message: error instanceof Error ? error.message : "Could not run the script on this PC.",
    });
  } finally {
    if (sessionId !== null) {
      try {
        await closeShellSession(sessionId, token);
      } catch {
        // The next shell on this PC replaces it anyway.
      }

      options.onSession?.(sessionId, false);
    }
  }

  return current;
}

/** Runs the script on every PC, a few at a time. */
export async function runOnDevices(
  token: string,
  devices: { deviceId: string; name: string }[],
  shell: ShellType,
  script: string,
  options: RunOptions & { concurrency?: number },
  update: (next: DeviceRun) => void,
): Promise<void> {
  const concurrency = Math.max(1, options.concurrency ?? 4);
  const queue = devices.map((device) => newRun(device.deviceId, device.name));
  let cursor = 0;

  const worker = async () => {
    while (cursor < queue.length) {
      const run = queue[cursor];
      cursor += 1;
      await runOnDevice(token, run, shell, script, options, update);
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, worker));
}