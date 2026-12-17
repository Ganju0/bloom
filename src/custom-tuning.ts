import { useRef, useState } from 'react';
import type { Action, CustomModel, Tuning } from './api';

// The quick controls save immediately. Coalesce slider events during a request,
// keeping the revision that produced the draft even across a remote refresh.
export function useCustomTuning() {
  const pending = useRef(new Map<string, Tuning>());
  const [, render] = useState(0);

  async function save(act: Action, preset: CustomModel, next: Tuning) {
    const { id, name, connection, model } = preset;
    const queue = pending.current;
    const writing = queue.has(id);
    queue.set(id, next);
    render((n) => n + 1);
    if (writing) return;

    let expectedUpdated = preset.updated;
    try {
      while (true) {
        const tuning = queue.get(id);
        const result = await act('saveCustomModel', {
          id, name, connection, model, tuning, expectedUpdated,
        });
        if (!result?.customModel || tuning === queue.get(id)) break;
        expectedUpdated = result.customModel.updated;
      }
    } finally {
      queue.delete(id);
      render((n) => n + 1);
    }
  }

  return { value: (preset: CustomModel) => pending.current.get(preset.id) ?? preset.tuning, save };
}
