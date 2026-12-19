import { useState } from 'react';
import { previewTranscript, transcriptLimit } from '../server/transcript.mjs';
import type { Action } from './api';
import { FindList } from './menus';

type Message = { role: 'user' | 'assistant'; content: string; at?: number };
type Preview = { title: string; messages: Message[]; skipped: number };

export function TranscriptImport({ room, character, cancel, complete, act }: {
  room: string;
  character: string;
  cancel: () => void;
  complete: () => void;
  act: Action;
}) {
  const [preview, show] = useState<Preview>();
  const [issue, warn] = useState('');
  const [busy, wait] = useState(false);
  const read = async (file: File) => {
    show(undefined);
    warn('');
    wait(true);
    try {
      if (file.size > transcriptLimit) throw Error('Choose a JSON file up to 8 MiB.');
      show(previewTranscript(await file.text()));
    } catch (e) {
      warn(e instanceof Error ? e.message : 'Could not open the file.');
    } finally {
      wait(false);
    }
  };
  const submit = async () => {
    if (!preview || busy || !preview.title.trim()) return;
    wait(true);
    const result = await act('importChat', { room, title: preview.title.trim(), messages: preview.messages });
    if (result) complete();
    else {
      warn('Could not confirm the import. Check Chats before retrying.');
      wait(false);
    }
  };
  return (
    <div className="stack transcriptImport">
      <div className="row">
        <strong>Import chat</strong>
        <i />
        <button disabled={busy} onClick={cancel}>Cancel</button>
      </div>
      <small>New conversation with <b>{character}</b>. Review the text on this device before importing.</small>
      <label>
        Chat JSON · up to 8 MiB
        <input type="file" accept=".json,application/json" disabled={busy} onChange={e => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void read(file);
        }} />
      </label>
      {issue && <small role="alert">{issue}</small>}
      {!preview && <p>Choose a Bloom chat export or a JSON object with a messages list. Only the active path, roles, text and timestamps are copied.</p>}
      {preview && (
        <>
          <label>
            New chat title
            <input value={preview.title} maxLength={200} disabled={busy}
              onChange={e => show({ ...preview, title: e.target.value })} />
          </label>
          <small>{preview.messages.length} messages · {preview.skipped} off this path skipped.
            No attachments, settings or permissions.</small>
          <FindList items={preview.messages} search="Search preview" extract={m => m.content}
            row={(m, i) => (
              <div className="transcriptMessage" key={i}>
                <small>#{i + 1} · {m.role === 'user' ? 'User' : 'Assistant'}</small>
                <div>{m.content}</div>
              </div>
            )} />
          <button className="primary" disabled={busy || !preview.title.trim()} onClick={submit}>
            Import as new chat
          </button>
        </>
      )}
    </div>
  );
}
