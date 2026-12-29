import { useRef, useState } from 'react';
import { portraitUrl, type Action, type Chat, type Persona } from './api';
import { FindList } from './menus';
import { Btn, Icon } from './ui';

// Store a small square copy without the source file's metadata.
async function thumbnail(file: File) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 8 * 1024 * 1024)
    throw Error('Choose a JPEG, PNG or WebP up to 8 MB.');
  const image = await createImageBitmap(file);
  try {
    const size = Math.min(image.width, image.height);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = Math.min(size, 384);
    canvas.getContext('2d')!.drawImage(
      image, (image.width - size) / 2, (image.height - size) / 2, size, size,
      0, 0, canvas.width, canvas.height,
    );
    return canvas.toDataURL('image/webp', 0.9);
  } finally {
    image.close();
  }
}

function PersonaEditor({ saved, close, act }: { saved?: Persona; close: () => void; act: Action }) {
  const [position, place] = useState<string>(saved?.position ?? 'before_char');
  const [image, change] = useState<string | null>();
  const [problem, report] = useState('');
  const [busy, wait] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const src = image === undefined ? saved?.portrait && portraitUrl(saved.portrait) : image;
  return (
    <form
      className="stack personaEditor"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        const fields = Object.fromEntries(new FormData(e.currentTarget));
        wait(true);
        if (await act('persona', { ...fields, id: saved?.id, revision: saved?.revision, image }))
          close();
        else wait(false);
      }}
    >
      <div className="row">
        <Btn label="Back to personas" icon="ArrowLeft" run={close} />
        <strong>{saved ? 'Edit persona' : 'New persona'}</strong>
        <i />
        <button className="primary" aria-label="Save persona" disabled={busy}>Save</button>
      </div>
      <div className="row personaFields">
        <button
          type="button"
          className="portraitPicker"
          aria-label={src ? 'Change portrait' : 'Add portrait'}
          title={src ? 'Change portrait' : 'Add portrait'}
          onClick={() => file.current?.click()}
          disabled={busy}
        >
          {src ? <img src={src} alt="" /> : <Icon name="CircleUserRound" size={36} />}
          <Icon name={src ? 'Pencil' : 'Plus'} size={16} />
        </button>
        <input
          ref={file}
          type="file"
          hidden
          accept="image/jpeg,image/png,image/webp"
          onChange={async (e) => {
            const pick = e.target.files?.[0];
            e.target.value = '';
            if (!pick) return;
            report('');
            wait(true);
            try {
              change(await thumbnail(pick));
            } catch (err) {
              report(err instanceof Error && !(err instanceof DOMException)
                ? err.message : 'Could not read this image. Choose a different portrait.');
            } finally {
              wait(false);
            }
          }}
        />
        {src && (
          <Btn
            label="Remove portrait"
            icon="X"
            disabled={busy}
            run={() => { change(null); report(''); }}
          />
        )}
        <label>
          Persona name
          <input required name="name" maxLength={100} defaultValue={saved?.name} />
        </label>
      </div>
      {problem && <small role="alert">{problem}</small>}
      <label>
        Description
        <textarea name="description" rows={4} maxLength={200000} defaultValue={saved?.description} />
      </label>
      <div className="row personaFields">
        <label>
          Insert description
          <select name="position" value={position} onChange={(e) => place(e.target.value)}>
            <option value="before_char">Before character</option>
            <option value="after_char">After character</option>
            <option value="at_depth">In chat</option>
          </select>
        </label>
        <label>
          Message role
          <select name="role" defaultValue={saved?.role ?? 'system'}>
            <option value="system">System</option>
            <option value="user">User</option>
            <option value="assistant">Assistant</option>
          </select>
        </label>
      </div>
      {position === 'at_depth' && (
        <label className="personaChoice">
          Messages after description
          <input type="number" min={0} max={100} required name="depth" defaultValue={saved?.depth ?? 2} />
        </label>
      )}
      {saved && (
        <Btn
          label="Delete persona"
          icon="Trash2"
          disabled={busy}
          run={async () => {
            if (confirm('Delete this saved persona? Existing chats keep their copy.') &&
              (await act('deletePersona', { id: saved.id, revision: saved.revision }))) close();
          }}
        >
          Delete persona
        </Btn>
      )}
    </form>
  );
}

function matches(chat: Chat, item: Persona) {
  const settings = chat.personaSettings;
  return chat.persona === item.name && (chat.personaBio || '') === item.description &&
    (settings?.portrait ?? null) === item.portrait &&
    (settings?.position ?? 'before_char') === item.position &&
    (settings?.role ?? 'system') === item.role &&
    (item.position !== 'at_depth' || settings?.depth === item.depth);
}

export function Personas({ items, chat, act, baseName = 'You' }: { items: Persona[]; chat: Chat; act: Action; baseName?: string }) {
  const [edit, setEdit] = useState<Persona | 'new'>();
  const choice = items.find((item) => item.isDefault);
  const apply = (item?: Persona) => act('usePersona', {
    chat: chat.id, leaf: chat.leaf, contextId: chat.contextId,
    id: item?.id ?? null, revision: item?.revision,
  });
  if (edit)
    return <PersonaEditor saved={edit === 'new' ? undefined : edit} act={act} close={() => setEdit(undefined)} />;
  return (
    <div className="stack personaList">
      <div className="row">
        <strong>Chatting as {chat.persona}</strong>
        <i />
        {(chat.personaSettings || chat.personaBio || chat.persona !== baseName) && (
          <button aria-label={'Reset this branch to ' + baseName} onClick={() => apply()}>Reset to {baseName}</button>
        )}
        <Btn icon="Plus" label="New persona" run={() => setEdit('new')}>New</Btn>
      </div>
      {!items.length ? (
        <p>Save a name and description to reuse across chats.</p>
      ) : (
        <>
          <label className="personaChoice">
            Default for new chats
            <select
              value={choice?.id ?? ''}
              onChange={(e) => {
                const next = items.find((t) => t.id === e.target.value);
                void act('defaultPersona', {
                  id: next?.id ?? null, revision: next?.revision, previous: choice?.id ?? null,
                });
              }}
            >
              <option value="">{baseName}</option>
              {items.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
          <FindList
            items={items}
            search="Search personas"
            extract={(t) => t.name + ' ' + t.description}
            row={(t) => {
              const active = matches(chat, t);
              return (
                <div className="row" key={t.id}>
                  <button
                    className="settingRow"
                    aria-pressed={active}
                    onClick={() => !active && apply(t)}
                  >
                    {t.portrait ? <img src={portraitUrl(t.portrait)} alt="" loading="lazy" /> :
                      <Icon name="CircleUserRound" />}
                    <span>{t.name}<small>{t.description}</small></span>
                    <i />
                    {active ? 'In use' : 'Use here'}
                  </button>
                  <Btn label={'Edit ' + t.name} icon="Pencil" run={() => setEdit(t)} />
                </div>
              );
            }}
          />
        </>
      )}
    </div>
  );
}
