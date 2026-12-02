// status-dot-version: 1
import { useOverview } from "../overview";

type StatusDotProps = {
  token: string;
  deviceId: string;
};

function StatusDot({ token, deviceId }: StatusDotProps) {
  const overview = useOverview(token);
  const state = overview?.devices.items.find((item) => item.device_id === deviceId);

  // An older server, or a device the summary does not know: show nothing, never a guess.
  if (!state) {
    return null;
  }

  const seen = state.last_seen ? new Date(state.last_seen).toLocaleString() : null;
  const text = state.online ? "Online" : seen ? `Offline. Last heard from ${seen}` : "Offline";

  return (
    <span
      className={`tpa-dot ${state.online ? "is-online" : "is-offline"}`}
      role="img"
      aria-label={state.online ? "Online" : "Offline"}
      title={text}
    />
  );
}

export default StatusDot;
