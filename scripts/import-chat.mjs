#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';

const usage =
  'Usage: node scripts/import-chat.mjs <chat.json> [--url https://127.0.0.1:3003] [--room <id|name>] [--card <card.json>] [--title <title>] [--dry-run]';

function fail(message) {
  console.error(message);
  process.exit(1);
}

const args = process.argv.slice(2);
let file;
let url = 'https://127.0.0.1:' + (process.env.PORT || 3003);
let room;
let cardFile;
let title;
let dry = false;
for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  const next = () => {
    const value = args[++i];
    if (!value) fail('Missing value for ' + arg);
    return value;
  };
  if (arg === '--url') url = next();
  else if (arg === '--room') room = next();
  else if (arg === '--card') cardFile = next();
  else if (arg === '--title') title = next();
  else if (arg === '--dry-run') dry = true;
  else if (arg === '-h' || arg === '--help') {
    console.log(usage);
    process.exit(0);
  } else if (!file) file = arg;
  else fail('Unknown argument: ' + arg);
}
if (!file) fail(usage);
if (!url || !/^https?:\/\//.test(url)) fail('Pass a full server URL with --url.');

function readJSON(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    fail('Could not read ' + path + ': ' + e.message);
  }
}

function activePath(exported) {
  const turns = exported.turns;
  const byId = new Map(turns.map((turn) => [turn.id, turn]));
  const path = [];
  const seen = new Set();
  let id = exported.chat.leaf || turns.at(-1)?.id;
  while (id && byId.has(id) && !seen.has(id)) {
    seen.add(id);
    const turn = byId.get(id);
    path.push(turn);
    id = turn.parent;
  }
  return path.reverse();
}

const input = readJSON(file);
let payload;
if (input.chat && Array.isArray(input.turns)) {
  const path = activePath(input);
  if (!path.length) fail('The exported chat has no active messages.');
  payload = {
    room: input.chat.room,
    title: input.chat.title,
    persona: input.chat.persona,
    note: input.chat.note,
    system: input.chat.system,
    depth: input.chat.depth,
    messages: path.map(({ role, content, thought, model, stats, at }) => ({
      role,
      content,
      thought,
      model,
      stats,
      at,
    })),
  };
} else if (Array.isArray(input.messages)) {
  payload = input;
} else {
  fail('Expected { messages: [...] } or a Bloom chat export with chat and turns.');
}
if (room) payload.room = room;
if (title) payload.title = title;
if (cardFile) payload.card = readJSON(cardFile);
if (!payload.room && !payload.card)
  fail('Pass --room <id|name> or --card <card.json>, or include room or card in the JSON.');
if (!payload.messages.length) fail('The import has no messages.');
if (dry) {
  console.log(JSON.stringify(payload, null, 2));
  process.exit(0);
}

function post(address, body) {
  return new Promise((resolve, reject) => {
    const target = new URL(address);
    const data = Buffer.from(JSON.stringify(body));
    const send = target.protocol === 'https:' ? httpsRequest : httpRequest;
    const req = send(
      target,
      {
        method: 'POST',
        rejectUnauthorized: false,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': data.length,
          'x-bloom': '1',
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString();
          let value;
          try {
            value = JSON.parse(text);
          } catch {
            return reject(Error('HTTP ' + res.statusCode + ': ' + text.slice(0, 200)));
          }
          if (res.statusCode >= 400) return reject(Error(value.error || 'HTTP ' + res.statusCode));
          resolve(value);
        });
      },
    );
    req.on('error', reject);
    req.end(data);
  });
}

try {
  const result = await post(url.replace(/\/+$/, '') + '/api/importChat', payload);
  console.log(JSON.stringify(result, null, 2));
} catch (e) {
  fail('Import failed: ' + e.message);
}
