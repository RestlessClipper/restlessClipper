#!/usr/bin/env node
// ===========================================================================
// Twitch-Chat-Collector (anonym, kein OAuth)
// - Verbindet sich per IRC mit Twitch-Chats (justinfan-Bot, kein Passwort)
// - Liest Nachrichten für live GTA-Streamer
// - POSTet sie an die Worker-API (/api/chat), die sie in D1 speichert
// - Zeitlich begrenzt (Standard 120s), für GitHub Actions-Jobs geeignet
//
// Dokumentierte Grenze: EventSub-Webhooks für channel.chat.message brauchen
// channel:bot-Autorisierung DURCH den Streamer. Das setzen wir nicht voraus.
// Anonymes IRC-Lesen funktioniert für öffentliche Chats, aber:
//   * Keine garantierte Zustellung (Twitch kann begrenzen)
//   * Keine User-IDs für alle (justinfan sieht manchmal anonymisierte Daten)
//   * Rate-Limits pro IP
// ===========================================================================

import net from 'node:net';

const API_BASE = process.env.API_BASE || 'http://localhost:8787';
const COLLECT_SECONDS = Number(process.env.COLLECT_SECONDS || 120);
const CHUNK_SIZE = Number(process.env.CHUNK_SIZE || 5); // Kanäle pro Verbindung

const IRC_HOST = 'irc.chat.twitch.tv';
const IRC_PORT = 6667;
const BOT_NICK = `justinfan${Math.floor(Math.random() * 900000) + 100000}`;

// GTA-V Kategorie-ID auf Twitch (kann sich ändern, wird hier nur als Hinweis genutzt)
// GTA V game_id = 21779 (dokumentiert, aber wir prüfen primär über game_name im Worker)

function log(...args) {
  console.log(`[${new Date().toISOString()}]`, ...args);
}

/**
 * Öffnet eine IRC-Verbindung, joinit Kanäle, liest rohe Nachrichten für collectMs ms.
 * @returns {Promise<Array<{channel, username, message, badges, emotes, ts}>>}
 */
async function collectChunk(channels, collectMs) {
  return new Promise((resolve, reject) => {
    const sock = net.createConnection({ host: IRC_HOST, port: IRC_PORT });
    let buf = '';
    const messages = [];
    let connected = false;
    let joined = 0;
    let timer;

    const send = (str) => sock.write(str + '\r\n');

    const cleanup = () => {
      if (timer) clearTimeout(timer);
      sock.end();
      resolve(messages);
    };

    sock.setEncoding('utf8');
    sock.setTimeout(collectMs + 5000);

    sock.on('connect', () => {
      send(`PASS oauth:${'x'.repeat(30)}`); // Platzhalter, wird von Twitch ignoriert bei justinfan
      send(`NICK ${BOT_NICK}`);
      timer = setTimeout(cleanup, collectMs);
    });

    sock.on('data', (data) => {
      buf += data;
      let lines = buf.split('\r\n');
      buf = lines.pop();
      for (const line of lines) {
        if (!line.trim()) continue;
        handleLine(line);
      }
    });

    sock.on('error', (err) => {
      log('IRC Fehler', err.message);
      cleanup();
    });

    sock.on('timeout', cleanup);

    function handleLine(line) {
      // PING beantworten
      if (line.startsWith('PING ')) {
        send(`PONG ${line.slice(5)}`);
        return;
      }

      // Willkommen → joinen
      if (/\s00[1-4]\s/.test(line)) {
        for (const ch of channels) send(`JOIN #${ch}`);
        return;
      }

      // Eigene JOINs ignorieren
      if (line.includes(`:${BOT_NICK}!`)) return;

      // Tags (@badges=...;emotes=...) von der IRC-Zeile trennen
      let tagsPart = null;
      let rest = line;
      if (line.startsWith('@')) {
        const sp = line.indexOf(' ');
        tagsPart = line.slice(1, sp);
        rest = line.slice(sp + 1);
      }

      let badges = [];
      let emotes = [];
      if (tagsPart) {
        for (const tp of tagsPart.split(';')) {
          const eq = tp.indexOf('=');
          if (eq === -1) continue;
          const k = tp.slice(0, eq);
          const v = tp.slice(eq + 1);
          if (k === 'badges' && v) badges = v.split(',');
          if (k === 'emotes' && v) emotes = v.split('/');
        }
      }

      // PRIVMSG parsen: :user!user@user.tmi.twitch.tv PRIVMSG #channel :message
      const privmsg = rest.match(/^:([^!]+)!([^@]*)@[^ ]+ PRIVMSG #([^ ]+) :(.*)$/);
      if (privmsg) {
        const [, username, , channel, message] = privmsg;
        messages.push({
          channel: channel.toLowerCase(),
          username: username.toLowerCase(),
          message,
          badges,
          emotes,
          ts: new Date().toISOString(),
        });
      }
    }
  });
}

/**
 * Chat für alle live GTA-Streamer sammeln und an API senden.
 */
export async function run() {
  const res = await fetch(`${API_BASE}/api/streamers`, { headers: { 'Content-Type': 'application/json' } });
  if (!res.ok) throw new Error(`Streamer-Endpoint ${res.status}`);
  const { streamers } = await res.json();

  // Nur Streamer mit monitoring_enabled
  const active = streamers.filter((s) => s.monitoring_enabled);
  log(`${active.length} aktive Streamer`);

  // Wir sammeln für ALLE aktiven (der Worker filtert später GTA)
  // In Chunks aufteilen (IRC-Verbindungen)
  const allMessages = [];
  for (let i = 0; i < active.length; i += CHUNK_SIZE) {
    const chunk = active.slice(i, i + CHUNK_SIZE).map((s) => s.id);
    log(`Sammle Chat für: ${chunk.join(', ')} (${COLLECT_SECONDS}s)`);
    const msgs = await collectChunk(chunk, COLLECT_SECONDS * 1000);
    log(`  ${msgs.length} Nachrichten`);
    allMessages.push(...msgs);
  }

  // An API senden (Batches)
  if (allMessages.length) {
    const postRes = await fetch(`${API_BASE}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: allMessages }),
    });
    if (!postRes.ok) {
      const text = await postRes.text();
      throw new Error(`Chat-Post fehlgeschlagen ${postRes.status}: ${text}`);
    }
    const result = await postRes.json();
    log(`Gespeichert: ${result.saved || 0} Nachrichten`);
  } else {
    log('Keine Nachrichten empfangen');
  }

  log('Fertig');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
