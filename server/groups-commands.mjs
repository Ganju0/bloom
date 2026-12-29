// @ts-check
import { clean, ensure } from './validation.mjs';
import { randomUUID as uid } from 'node:crypto';
import { cardName, GROUP_TURN_ORDERS } from './groups.mjs';

export function groupsCommands({ transaction, one, groups, run, append, all, canvas, desktopAppearance, personas, publish }) {
  return {
    groupCreate(p) {
      let result = {};
      const name = clean(p.name, 120);
      const memberIds = Array.isArray(p.members) ? [...new Set(p.members.filter((x) => typeof x === 'string' && x.trim()))] : [];
      ensure(memberIds.length >= 2, 'Choose at least 2 characters for a group.');
      result = transaction(() => {
        const sourceRows = memberIds.map((rid) => {
          const row = ensure(one('SELECT id,card,image FROM rooms WHERE id=?', rid), 'Unknown character.');
          ensure(!groups.isGroup(rid), 'Choose individual characters, not another group.');
          return row;
        });
        const groupId = uid();
        const groupCard = {
          spec: 'chara_card_v3',
          spec_version: '3.0',
          data: { name, description: 'Group conversation', first_mes: '' },
        };
        run('INSERT INTO rooms VALUES(?,?,?)', groupId, JSON.stringify(groupCard), sourceRows[0].image || null);
        groups.createGroup(groupId);
        const createdMembers = sourceRows.map((sr) =>
          groups.addMember(groupId, {
            sourceRoomId: sr.id,
            card: sr.card,
            image: sr.image,
            arrivalChat: null,
            arrivalTurn: null,
            allowEarlierHistory: true,
          }),
        );
        const chatId = uid();
        const now = Date.now();
        run('INSERT INTO chats VALUES(?,?,?,?,?,?,?)', chatId, groupId, name, null, '', personas.baseName(), now);
        let firstGreeting = '';
        let greetingSpeaker = null;
        for (const m of createdMembers) {
          const gg = m.card?.data?.group_only_greetings;
          if (Array.isArray(gg) && gg.find((g) => typeof g === 'string' && g.trim())) {
            firstGreeting = gg.find((g) => typeof g === 'string' && g.trim());
            greetingSpeaker = m;
            break;
          }
        }
        if (firstGreeting && greetingSpeaker) {
          const tid = append(chatId, null, 'assistant', firstGreeting);
          groups.setTurnSpeaker(tid, greetingSpeaker.id, greetingSpeaker.name);
        }
        return { room: groupId, chat: chatId, members: createdMembers };
      });
      return publish(p, result);
    },
    groupClone(p) {
      let result = {};
      const sourceRoomId = clean(p.sourceRoom, 120);
      const sourceChatId = clean(p.sourceChat, 120);
      const opts = {
        conversation: p.options?.conversation !== false,
        memories: p.options?.memories !== false,
        appearance: p.options?.appearance !== false,
        apps: p.options?.conversation !== false && p.options?.apps !== false,
      };
      const extraIds = Array.isArray(p.extraMembers)
        ? [...new Set(p.extraMembers.filter((x) => typeof x === 'string' && x.trim() && x !== sourceRoomId))]
        : [];
      result = transaction(() => {
        const srcRoom = ensure(one('SELECT id,card,image FROM rooms WHERE id=?', sourceRoomId), 'Unknown source room.');
        const srcChat = ensure(one('SELECT * FROM chats WHERE id=? AND room=? AND id NOT IN (SELECT chat FROM chat_trash)', sourceChatId, sourceRoomId), 'Unknown source chat.');
        const extraRows = extraIds.map((rid) => {
          const row = ensure(one('SELECT id,card,image FROM rooms WHERE id=?', rid), 'Unknown character.');
          ensure(!groups.isGroup(rid), 'Choose individual characters, not another group.');
          return row;
        });
        const groupName = typeof p.name === 'string' && p.name.trim()
          ? clean(p.name, 120)
          : `${cardName(srcRoom.card)} (Group)`;
        const groupId = uid();
        const groupCard = {
          spec: 'chara_card_v3',
          spec_version: '3.0',
          data: { name: groupName, description: 'Cloned group session', first_mes: '' },
        };
        run('INSERT INTO rooms VALUES(?,?,?)', groupId, JSON.stringify(groupCard), srcRoom.image || null);
        groups.createGroup(groupId, groups.isGroup(sourceRoomId) ? groups.getTurnOrder(sourceRoomId) : 'manual');

        const memberIdMap = new Map();
        const sourceMembers = groups.isGroup(sourceRoomId)
          ? groups.listMembers(sourceRoomId, { includeInactive: true })
          : [];
        let primaryFoundingMember = null;
        if (groups.isGroup(sourceRoomId)) {
          for (const m of sourceMembers) {
            const img = groups.getMemberImage(m.id);
            const cloned = groups.addMember(groupId, {
              sourceRoomId: m.sourceRoom,
              card: m.card,
              image: img,
              arrivalChat: null,
              arrivalTurn: null,
              allowEarlierHistory: m.allowEarlierHistory,
            modelOverride: m.modelOverride || null,
            });
            if (!m.active) run('UPDATE group_members SET active=0 WHERE id=?', cloned.id);
            memberIdMap.set(m.id, cloned);
            if (!primaryFoundingMember && m.active) primaryFoundingMember = cloned;
          }
        } else {
          primaryFoundingMember = groups.addMember(groupId, {
            sourceRoomId: srcRoom.id,
            card: srcRoom.card,
            image: srcRoom.image,
            arrivalChat: null,
            arrivalTurn: null,
            allowEarlierHistory: true,
          });
        }

        const newChatId = uid();
        const now = Date.now();
        let newLeaf = null;
        const cloneTitle = opts.conversation ? (srcChat.title || groupName) : groupName;
        const cloneNote = opts.conversation ? (srcChat.note || '') : '';
        const clonePersona = (opts.conversation && srcChat.persona) || personas.baseName();
        run('INSERT INTO chats VALUES(?,?,?,?,?,?,?)', newChatId, groupId, cloneTitle, null, cloneNote, clonePersona, now);

        if (opts.conversation) {
          const srcInstr = one('SELECT system,depth FROM instructions WHERE chat=?', sourceChatId);
          if (srcInstr) run('INSERT OR REPLACE INTO instructions VALUES(?,?,?)', newChatId, srcInstr.system, srcInstr.depth);
          const srcPersona = one('SELECT description FROM persona_details WHERE chat=?', sourceChatId);
          if (srcPersona) run('INSERT OR REPLACE INTO persona_details VALUES(?,?)', newChatId, srcPersona.description);
        }

        if (opts.conversation) {
          const turnMap = new Map();
          const revMap = new Map();
          const ctxMap = new Map();
          const mapId = (map, oldId) => {
            if (!oldId) return null;
            if (!map.has(oldId)) map.set(oldId, uid());
            return map.get(oldId);
          };

          const srcRevs = all('SELECT * FROM message_revisions WHERE chat=? ORDER BY rowid', sourceChatId);
          for (const r of srcRevs) {
            run(
              'INSERT INTO message_revisions VALUES(?,?,?,?,?,?)',
              mapId(revMap, r.id),
              newChatId,
              mapId(revMap, r.previous),
              r.content,
              r.thought,
              r.at,
            );
          }
          const srcTurns = all('SELECT * FROM turns WHERE chat=? ORDER BY rowid', sourceChatId);
          for (const t of srcTurns) mapId(turnMap, t.id);
          const sourceTurnIds = new Set(turnMap.keys());

          const srcCtxs = all('SELECT id,data FROM context_versions WHERE chat=? ORDER BY rowid', sourceChatId);
          for (const c of srcCtxs) {
            const parsed = JSON.parse(c.data || '{}');
            if (parsed.revisions) {
              parsed.revisions = Object.fromEntries(
                Object.entries(parsed.revisions).map(([tid, rid]) => [mapId(turnMap, tid), mapId(revMap, rid)]),
              );
            }
            if (parsed.edits) {
              parsed.edits = Object.fromEntries(
                Object.entries(parsed.edits).map(([tid, ed]) => [mapId(turnMap, tid), ed]),
              );
            }
            if (Array.isArray(parsed.summaries)) {
              parsed.summaries = parsed.summaries
                .map((s) => {
                  const ids = Array.isArray(s?.ids)
                    ? s.ids.filter((tid) => sourceTurnIds.has(tid)).map((tid) => turnMap.get(tid))
                    : [];
                  return ids.length ? { ...s, ids } : null;
                })
                .filter(Boolean);
            }
            if (parsed.memberContext && typeof parsed.memberContext === 'object') {
              const remapped = {};
              for (const [mid, val] of Object.entries(parsed.memberContext)) {
                const cloned = memberIdMap.get(mid);
                if (cloned) remapped[cloned.id] = val;
              }
              if (Object.keys(remapped).length) parsed.memberContext = remapped;
              else delete parsed.memberContext;
            }
            run('INSERT INTO context_versions VALUES(?,?,?)', mapId(ctxMap, c.id), newChatId, JSON.stringify(parsed));
          }
          for (const t of srcTurns) {
            const newTid = mapId(turnMap, t.id);
            run(
              'INSERT INTO turns(id,chat,parent,role,content,thought,model,stats,at) VALUES(?,?,?,?,?,?,?,?,?)',
              newTid,
              newChatId,
              mapId(turnMap, t.parent),
              t.role,
              t.content,
              t.thought,
              t.model,
              t.stats,
              t.at,
            );
            const tc = one('SELECT revision FROM turn_context WHERE turn=?', t.id);
            if (tc) run('INSERT INTO turn_context VALUES(?,?)', newTid, mapId(ctxMap, tc.revision));
            const pic = one('SELECT p.mime,p.bytes FROM pictures p JOIN turns t ON t.id=p.turn WHERE p.turn=? AND t.chat NOT IN (SELECT chat FROM chat_trash)', t.id);
            if (pic) run('INSERT INTO pictures VALUES(?,?,?)', newTid, pic.mime, pic.bytes);
            const lbl = one('SELECT name,starred FROM branch_labels WHERE turn=?', t.id);
            if (lbl) run('INSERT INTO branch_labels VALUES(?,?,?)', newTid, lbl.name, lbl.starred);
            if (t.role === 'assistant') {
              const oldSp = groups.getTurnSpeaker(t.id);
              if (oldSp && memberIdMap.has(oldSp.speakerId)) {
                const cm = memberIdMap.get(oldSp.speakerId);
                groups.setTurnSpeaker(newTid, cm.id, oldSp.speakerName);
              } else if (primaryFoundingMember) {
                groups.setTurnSpeaker(newTid, primaryFoundingMember.id, primaryFoundingMember.name);
              }
            }
            if (opts.apps) {
              const gm = one('SELECT state FROM games WHERE turn=?', t.id);
              if (gm) run('INSERT INTO games VALUES(?,?)', newTid, gm.state);
              const lv = one('SELECT document FROM live_views WHERE turn=?', t.id);
              if (lv) run('INSERT INTO live_views VALUES(?,?)', newTid, lv.document);
              const dv = one('SELECT document FROM display_values WHERE turn=?', t.id);
              if (dv) run('INSERT INTO display_values VALUES(?,?)', newTid, dv.document);
              const csvRows = all('SELECT state,summary,kind,created_at FROM canvas_save_versions WHERE turn=? ORDER BY rowid', t.id);
              for (const sv of csvRows) {
                run('INSERT INTO canvas_save_versions(id,chat,turn,state,summary,kind,created_at) VALUES(?,?,?,?,?,?,?)', uid(), newChatId, newTid, sv.state, sv.summary, sv.kind, sv.created_at);
              }
              const ch = one('SELECT hidden_at FROM canvas_hidden WHERE turn=?', t.id);
              if (ch) run('INSERT INTO canvas_hidden(turn,chat,hidden_at) VALUES(?,?,?)', newTid, newChatId, ch.hidden_at);
            }
          }
          newLeaf = mapId(turnMap, srcChat.leaf);
          run('UPDATE chats SET leaf=? WHERE id=?', newLeaf, newChatId);
          // Preserve the join boundary and the timestamp fallback for other branches.
          for (const original of sourceMembers) {
            if (!original.arrivalChat && !original.arrivalTurn) continue;
            const arrival = original.arrivalChat === sourceChatId && sourceTurnIds.has(original.arrivalTurn)
              ? turnMap.get(original.arrivalTurn) : null;
            run('UPDATE group_members SET arrival_chat=?,arrival_turn=?,joined_at=? WHERE id=?',
              newChatId, arrival, original.joinedAt, memberIdMap.get(original.id).id);
          }
          for (const { turn, leaf } of all(
            'SELECT d.* FROM branch_descendants d JOIN turns t ON t.id=d.turn WHERE t.chat=?', sourceChatId,
          )) {
            if (turnMap.has(turn) && turnMap.has(leaf))
              run('INSERT INTO branch_descendants VALUES(?,?)', turnMap.get(turn), turnMap.get(leaf));
          }
        }

        if (opts.apps) {
          const srcVaultApps = all(
            `SELECT DISTINCT a.id FROM vault_apps a
             LEFT JOIN vault_app_availability av ON av.app_id=a.id AND av.room=? AND av.enabled=1
             WHERE (a.room=? OR av.room IS NOT NULL) AND a.deleted_at IS NULL`,
            sourceRoomId,
            sourceRoomId,
          );
          for (const va of srcVaultApps) {
            canvas.shareVaultApp(va.id, groupId, { copyState: true, fromRoom: sourceRoomId });
          }
        }

        if (opts.memories) {
          const srcMems = all('SELECT content,source_title,created_at,updated_at FROM memories WHERE room=?', sourceRoomId);
          for (const m of srcMems) {
            const mid = uid();
            run(
              'INSERT INTO memories(id,room,content,source_chat,source_title,source_available,created_at,updated_at) VALUES(?,?,?,?,?,1,?,?)',
              mid,
              groupId,
              m.content,
              newChatId,
              m.source_title || srcChat.title || groupName,
              m.created_at,
              m.updated_at,
            );
            run('INSERT INTO memories_fts(content,memory_id,room) VALUES(?,?,?)', m.content, mid, groupId);
          }
        }

        if (opts.appearance) {
          desktopAppearance.cloneAppearance(sourceRoomId, sourceChatId, groupId, newChatId);
        }

        for (const er of extraRows) {
          groups.addMember(groupId, {
            sourceRoomId: er.id,
            card: er.card,
            image: er.image,
            arrivalChat: newChatId,
            arrivalTurn: newLeaf,
            allowEarlierHistory: false,
          });
        }

        return { room: groupId, chat: newChatId };
      });
      return publish(p, result);
    },
    groupAddMember(p) {
      let result = {};
      const roomId = clean(p.room, 120);
      const sourceRoomId = clean(p.sourceRoom, 120);
      ensure(groups.isGroup(roomId), 'Choose a group room.');
      ensure(!groups.isGroup(sourceRoomId), 'Choose an individual character.');
      const src = ensure(one('SELECT id,card,image FROM rooms WHERE id=?', sourceRoomId), 'Unknown character.');
      const destination = p.chat || p.chatId;
      const activeChat = destination
        ? ensure(one('SELECT id,leaf FROM chats WHERE id=? AND room=? AND id NOT IN (SELECT chat FROM chat_trash)', destination, roomId), 'Stale chat. Choose a chat in this group.')
        : one('SELECT id,leaf FROM chats WHERE room=? AND id NOT IN (SELECT chat FROM chat_trash) ORDER BY updated DESC LIMIT 1', roomId);
      const member = groups.addMember(roomId, {
        sourceRoomId: src.id,
        card: src.card,
        image: src.image,
        arrivalChat: activeChat?.id || null,
        arrivalTurn: activeChat?.leaf || null,
        allowEarlierHistory: p.allowEarlierHistory === true,
      });
      result = { member };
      return publish(p, result);
    },
    groupRemoveMember(p) {
      let result = {};
      const roomId = clean(p.room, 120);
      const memberId = clean(p.memberId, 120);
      ensure(groups.isGroup(roomId), 'Choose a group room.');
      const activeCount = groups.listMembers(roomId, { includeInactive: false }).length;
      ensure(activeCount > 1, 'A group must keep at least one active character.');
      const member = groups.removeMember(roomId, memberId);
      result = { member };
      return publish(p, result);
    },
    groupUpdateMember(p) {
      let result = {};
      const roomId = clean(p.room, 120);
      const memberId = clean(p.memberId, 120);
      ensure(groups.isGroup(roomId), 'Choose a group room.');
      const member = groups.updateMember(roomId, memberId, p);
      result = { member };
      return publish(p, result);
    },
    groupSetTurnOrder(p) {
      let result = {};
      const roomId = clean(p.room, 120);
      ensure(groups.isGroup(roomId), 'Choose a group room.');
      const nextOrder = clean(p.turnOrder, 40).toLowerCase();
      ensure(GROUP_TURN_ORDERS.includes(nextOrder), 'Choose manual, round_robin, or least_recent.');
      const turnOrder = groups.setTurnOrder(roomId, nextOrder);
      result = { turnOrder };
      return publish(p, result);
    },
  };
}
