import type { ModelChoice } from './api';
import { Icon } from './ui';

export function PiModelSelect({ choices, value, change, allowChat = false, disabled = false }: {
  choices: ModelChoice[];
  value: string;
  change: (id: string) => void;
  allowChat?: boolean;
  disabled?: boolean;
}) {
  const picker = (
    <select className="piModel" aria-label={allowChat ? 'Coding model' : 'Pi model'}
      disabled={disabled} value={value} onChange={e => change(e.target.value)}>
      {allowChat && <option value="">Same as chat</option>}
      {allowChat && value === 'unavailable' && <option value={value} disabled>Unavailable · Choose again</option>}
      {choices.map(c => {
        const unsupported = allowChat && !!c.supported && !c.supported.includes('tools');
        return <option key={c.id} value={c.id} disabled={unsupported}>
          {c.name} · {c.server}{unsupported ? ' · No tools' : ''}
        </option>;
      })}
    </select>
  );
  const selected = choices.find(c => c.id === value);
  const label = !value ? 'Same as chat' : selected ? selected.name + ' · ' + selected.server : 'Unavailable · Choose again';
  return (
    <span className="piTarget piModelPicker" title={label}>
      <span className="piTargetDisplay" aria-hidden="true">
        <span className="piTargetText">{label}</span>
        <Icon name="ChevronDown" size={14} />
      </span>
      {picker}
    </span>
  );
}
