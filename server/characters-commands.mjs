// @ts-check
import { parseCard, editedCard, character } from './cards.mjs';
import { ensure, clean } from './validation.mjs';

export function charactersCommands({ transaction, addRoom, importChat, one, edits, personas, run, publish }) {
  return {
    import: p => publish(p, transaction(() => addRoom(parseCard(p)))),
    importChat: p => publish(p, transaction(() => importChat(p))),
    saveCard(p) {
      let result = {};
      const old = p.room
        ? JSON.parse(
            ensure(one('SELECT card FROM rooms WHERE id=?', p.room), 'Unknown character.').card,
          )
        : undefined;
      const card = editedCard(old, p.fields, p.version);
      if (p.room) transaction(()=>edits.save(p.room,card,p));
      else result = transaction(() => {
        const created=addRoom({card,image:null});
        edits.save(created.room,null,p,true);
        return created;
      });
      return publish(p, result);
    },
    room(p) {
      return publish(p, transaction(() =>
        addRoom({
          card: {
            name: clean(p.name),
            description: p.description || '',
            tags: Array.isArray(p.tags) ? p.tags : [],
            first_mes: p.greeting || '',
          },
          image: null,
        }),
      ));
    },
    persona: p => publish(p, transaction(() => personas.save(p))),
    defaultPersona(p) {
      personas.setDefault(p);
      return publish(p);
    },
    deletePersona(p) {
      transaction(() => personas.remove(p));
      return publish(p);
    },
    restoreCard(p) {
      transaction(()=>edits.restore(p));
      return publish(p);
    },
    card(p) {
      const old = JSON.parse(one('SELECT card FROM rooms WHERE id=?', p.room).card);
      const fields = character(old);
      for (const key of [
        'name',
        'description',
        'personality',
        'scenario',
        'first_mes',
        'system_prompt',
        'post_history_instructions',
        'mes_example',
      ]) {
        if (typeof p[key] === 'string') fields[key] = p[key];
      }
      if (Array.isArray(p.tags)) fields.tags = p.tags.map((t) => clean(t, 100)).slice(0, 100);
      character(old);
      transaction(() => {
        edits.snapshot(p.room, [], p.source === 'import' ? 'import' : 'user', p.at);
        run('UPDATE rooms SET card=? WHERE id=?', JSON.stringify(old), p.room);
      });
      return publish(p);
    },
  };
}
