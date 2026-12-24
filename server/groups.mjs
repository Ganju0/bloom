import { randomUUID as uid } from 'node:crypto';

export const groupSchema = `
CREATE TABLE IF NOT EXISTS group_rooms (
  room TEXT PRIMARY KEY REFERENCES rooms ON DELETE CASCADE,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS group_members (
  id TEXT PRIMARY KEY,
  room TEXT NOT NULL REFERENCES rooms ON DELETE CASCADE,
  source_room TEXT REFERENCES rooms ON DELETE SET NULL,
  name TEXT NOT NULL,
  card TEXT NOT NULL,
  image BLOB,
  position INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  joined_at INTEGER NOT NULL,
  arrival_chat TEXT,
  arrival_turn TEXT,
  allow_earlier_history INTEGER NOT NULL DEFAULT 0,
  model_connection TEXT,
  model_id TEXT,
  model_preset TEXT
);
CREATE INDEX IF NOT EXISTS group_members_room ON group_members(room, position);
CREATE TABLE IF NOT EXISTS turn_speakers (
  turn TEXT PRIMARY KEY REFERENCES turns ON DELETE CASCADE,
  speaker_id TEXT NOT NULL,
  speaker_name TEXT NOT NULL
);
`;

function parseCardJson(raw) {
  try {
    return typeof raw === 'string' ? JSON.parse(raw) : raw || {};
  } catch {
    return {};
  }
}

export function cardName(card) {
  const c = parseCardJson(card);
  return String(c.data?.name || c.name || 'Character').trim() || 'Character';
}

export function createGroupStore({ one, all, run }) {
  function isGroup(roomId) {
    return !!one('SELECT 1 FROM group_rooms WHERE room=?', roomId);
  }

  function formatMember(row) {
    if (!row) return null;
    const card = parseCardJson(row.card);
    return {
      id: row.id,
      room: row.room,
      sourceRoom: row.source_room || null,
      name: row.name,
      card,
      art: !!row.hasImage,
      position: row.position,
      active: !!row.active,
      joinedAt: row.joined_at,
      arrivalChat: row.arrival_chat || null,
      arrivalTurn: row.arrival_turn || null,
      allowEarlierHistory: !!row.allow_earlier_history,
      modelOverride:
        (row.model_connection && row.model_id) || row.model_preset
          ? {
              connection: row.model_connection || null,
              model: row.model_id || null,
              preset: row.model_preset || null,
            }
          : null,
    };
  }

  function listMembers(roomId, { includeInactive = false } = {}) {
    const rows = all(
      `SELECT id, room, source_room, name, card, (image IS NOT NULL AND length(image) > 0) AS hasImage,
              position, active, joined_at, arrival_chat, arrival_turn, allow_earlier_history, model_connection, model_id, model_preset
       FROM group_members
       WHERE room=? ${includeInactive ? '' : 'AND active=1'}
       ORDER BY position ASC, joined_at ASC`,
      roomId,
    );
    return rows.map(formatMember);
  }

  function getMember(roomId, memberId) {
    if (!memberId) return null;
    const row = one(
      `SELECT id, room, source_room, name, card, (image IS NOT NULL AND length(image) > 0) AS hasImage,
              position, active, joined_at, arrival_chat, arrival_turn, allow_earlier_history, model_connection, model_id, model_preset
       FROM group_members WHERE room=? AND id=?`,
      roomId,
      memberId,
    );
    return formatMember(row);
  }

  function getMemberImage(memberId) {
    const row = one('SELECT image FROM group_members WHERE id=?', memberId);
    return row?.image && row.image.length ? row.image : null;
  }

  function createGroup(roomId) {
    run('INSERT OR IGNORE INTO group_rooms (room, created_at) VALUES (?, ?)', roomId, Date.now());
  }

  function normalizeOverride(raw) {
    if (!raw || typeof raw !== 'object') return { connection: null, model: null, preset: null };
    const connection = typeof raw.connection === 'string' && raw.connection.trim() ? raw.connection.trim().slice(0, 120) : null;
    const model = typeof raw.model === 'string' && raw.model.trim() ? raw.model.trim().slice(0, 240) : null;
    const preset = typeof raw.preset === 'string' && raw.preset.trim() ? raw.preset.trim().slice(0, 120) : null;
    if (!preset && !(connection && model)) return { connection: null, model: null, preset: null };
    return { connection, model, preset };
  }

  function addMember(roomId, { sourceRoomId, card, image, arrivalChat = null, arrivalTurn = null, allowEarlierHistory = false, modelOverride = null }) {
    const parsed = parseCardJson(card);
    const name = cardName(parsed);
    const nextPos = (one('SELECT COALESCE(MAX(position), -1) AS m FROM group_members WHERE room=?', roomId)?.m ?? -1) + 1;
    const id = uid();
    const now = Date.now();
    const ov = normalizeOverride(modelOverride);
    run(
      `INSERT INTO group_members
        (id, room, source_room, name, card, image, position, active, joined_at, arrival_chat, arrival_turn, allow_earlier_history, model_connection, model_id, model_preset)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      roomId,
      sourceRoomId || null,
      name,
      JSON.stringify(parsed),
      image || null,
      nextPos,
      now,
      arrivalChat || null,
      arrivalTurn || null,
      allowEarlierHistory ? 1 : 0,
      ov.connection,
      ov.model,
      ov.preset,
    );
    return getMember(roomId, id);
  }

  function removeMember(roomId, memberId) {
    const existing = getMember(roomId, memberId);
    if (!existing) throw new Error('Unknown group member.');
    run('UPDATE group_members SET active=0 WHERE room=? AND id=?', roomId, memberId);
    return getMember(roomId, memberId);
  }

  function updateMember(roomId, memberId, patch = {}) {
    const existing = getMember(roomId, memberId);
    if (!existing) throw new Error('Unknown group member.');
    const card = parseCardJson(existing.card);
    const target = card.data && typeof card.data === 'object' ? card.data : card;
    if (typeof patch.name === 'string' && patch.name.trim()) {
      const nextName = patch.name.trim().slice(0, 120);
      target.name = nextName;
      if (card.name !== undefined || !card.data) card.name = nextName;
    }
    for (const field of ['description', 'personality', 'scenario', 'system_prompt', 'post_history_instructions', 'mes_example']) {
      if (typeof patch[field] === 'string') {
        target[field] = patch[field];
        if (!card.data) card[field] = patch[field];
      }
    }
    const nextName = cardName(card);
    const allow =
      patch.allowEarlierHistory !== undefined
        ? patch.allowEarlierHistory ? 1 : 0
        : existing.allowEarlierHistory ? 1 : 0;
    const ov =
      patch.modelOverride === undefined
        ? normalizeOverride(existing.modelOverride)
        : normalizeOverride(patch.modelOverride);
    run(
      'UPDATE group_members SET name=?, card=?, allow_earlier_history=?, model_connection=?, model_id=?, model_preset=? WHERE room=? AND id=?',
      nextName,
      JSON.stringify(card),
      allow,
      ov.connection,
      ov.model,
      ov.preset,
      roomId,
      memberId,
    );
    return getMember(roomId, memberId);
  }

  function setTurnSpeaker(turnId, speakerId, speakerName) {
    if (!turnId || !speakerId) return;
    run(
      `INSERT INTO turn_speakers (turn, speaker_id, speaker_name) VALUES (?, ?, ?)
       ON CONFLICT(turn) DO UPDATE SET speaker_id=excluded.speaker_id, speaker_name=excluded.speaker_name`,
      turnId,
      speakerId,
      String(speakerName || 'Character'),
    );
  }

  function getTurnSpeaker(turnId) {
    if (!turnId) return null;
    const row = one('SELECT speaker_id, speaker_name FROM turn_speakers WHERE turn=?', turnId);
    return row ? { speakerId: row.speaker_id, speakerName: row.speaker_name } : null;
  }

  function speakersForChat(chatId) {
    const rows = all(
      `SELECT ts.turn, ts.speaker_id, ts.speaker_name
       FROM turn_speakers ts
       JOIN turns t ON t.id = ts.turn
       WHERE t.chat = ?`,
      chatId,
    );
    const map = new Map();
    for (const r of rows) map.set(r.turn, { speakerId: r.speaker_id, speakerName: r.speaker_name });
    return map;
  }

  function infoForRoom(roomId) {
    if (!isGroup(roomId)) return null;
    const members = listMembers(roomId, { includeInactive: true });
    return {
      isGroup: true,
      members: members.map(({ card, ...rest }) => ({
        ...rest,
        description: String(card?.data?.description || card?.description || ''),
        personality: String(card?.data?.personality || card?.personality || ''),
        scenario: String(card?.data?.scenario || card?.scenario || ''),
        system_prompt: String(card?.data?.system_prompt || card?.system_prompt || ''),
      })),
    };
  }

  return {
    isGroup,
    listMembers,
    getMember,
    getMemberImage,
    createGroup,
    addMember,
    removeMember,
    updateMember,
    setTurnSpeaker,
    getTurnSpeaker,
    speakersForChat,
    infoForRoom,
  };
}
