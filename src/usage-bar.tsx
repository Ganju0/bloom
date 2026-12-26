export function quotaTone(percent: number): 'ok' | 'warn' | 'low' {
  if (percent >= 50) return 'ok';
  if (percent >= 20) return 'warn';
  return 'low';
}

export function formatReset(value: string | number | null | undefined) {
  if (value == null || value === '') return '';
  const target = typeof value === 'number' ? value : Date.parse(value);
  if (!Number.isFinite(target)) return '';
  const mins = Math.max(0, Math.round((target - Date.now()) / 60000));
  if (mins <= 1) return 'Resets soon';
  const days = Math.floor(mins / 1440);
  const hours = Math.floor((mins % 1440) / 60);
  const remMins = mins % 60;
  if (days > 0) return `Resets in ${days}d ${hours}h`;
  if (hours > 0) return `Resets in ${hours}h ${remMins}m`;
  return `Resets in ${remMins}m`;
}

export function QuotaBar({
  label,
  percent,
  valueText,
  detail,
}: {
  label: string;
  percent: number;
  valueText?: string;
  detail?: string;
}) {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  return (
    <div className="ovisQuotaRow">
      <div className="ovisQuotaLabels">
        <span>{label}</span>
        <span className="ovisQuotaValue">{valueText ?? `${clamped}%`}</span>
      </div>
      <div className="ovisBarTrack full">
        <div
          className="ovisBarFill"
          data-tone={quotaTone(clamped)}
          style={{ width: `${clamped}%` }}
        />
      </div>
      {detail && <small className="ovisQuotaReset">{detail}</small>}
    </div>
  );
}
