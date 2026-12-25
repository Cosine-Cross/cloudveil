// System memory pressure thresholds used by the emergency release control.
// Kept pure so the behaviour is testable without starting the daemon.
export function memoryPressure(totalMB, availableMB, overrideMB) {
  const total = Math.max(1, Number(totalMB) || 1);
  const available = Math.max(0, Number(availableMB) || 0);
  const override = Number(overrideMB);
  const thresholdMB = Math.max(512, Number.isFinite(override) && override > 0 ? Math.round(override) : Math.round(total * 0.06));
  const pressure = available <= thresholdMB ? 'high' : (available <= thresholdMB * 1.5 ? 'watch' : 'normal');
  return { thresholdMB, pressure };
}
