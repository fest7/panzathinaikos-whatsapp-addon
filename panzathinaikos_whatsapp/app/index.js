const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { Client, LocalAuth, MessageMedia, Poll } = require('whatsapp-web.js');

const dataDir = process.env.DATA_DIR || '/data';
const optionsPath = path.join(dataDir, 'options.json');
const groupsPath = path.join(dataDir, 'groups.json');
const sentPath = path.join(dataDir, 'sent.json');
const pollVotesPath = path.join(dataDir, 'poll-votes.json');
const imageChunksPath = path.join(dataDir, 'image-chunks.json');
fs.mkdirSync(dataDir, { recursive: true });

const options = JSON.parse(fs.readFileSync(optionsPath, 'utf8'));
const inviteCodes = {
  'terni-league': options.terni_league_invite_code,
  'copa-facil': options.copa_facil_invite_code,
  'panzanews': options.panzanews_invite_code,
  'panzaquote': options.panzaquote_invite_code,
};
const pollOptions = [options.poll_option_1, options.poll_option_2, options.poll_option_3].filter(Boolean);

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
function writeJson(file, value) {
  fs.writeFileSync(file, JSON.stringify(value, null, 2), { mode: 0o600 });
}
function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

let status = 'starting';
let pairingCode = null;
let lastError = null;
let initAttempts = 0;
let initializing = false;
let retryTimer = null;
let groups = readJson(groupsPath, {});
let latestPollVotes = readJson(pollVotesPath, null);

const client = new Client({
  authStrategy: new LocalAuth({
    clientId: 'panzathinaikos',
    dataPath: path.join(dataDir, 'wwebjs_auth'),
  }),
  pairWithPhoneNumber: {
    phoneNumber: String(options.phone_number || '').replace(/\D/g, ''),
    showNotification: true,
    intervalMs: 180000,
  },
  authTimeoutMs: 120000,
  userAgent: 'Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36',
  puppeteer: {
    headless: true,
    protocolTimeout: 180000,
    executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  },
});

function extractGroupId(info) {
  if (!info || typeof info !== 'object') return null;
  const candidates = [
    info.id?._serialized,
    info.id?.user ? `${info.id.user}@g.us` : null,
    info.gid?._serialized,
    info.gid?.user ? `${info.gid.user}@g.us` : null,
    typeof info.id === 'string' ? info.id : null,
    typeof info.gid === 'string' ? info.gid : null,
  ];
  return candidates.find((value) => typeof value === 'string' && value.endsWith('@g.us')) || null;
}

async function resolveGroups() {
  const chats = await client.getChats();
  const groupChats = chats.filter((chat) => chat.isGroup);
  const resolved = {};
  for (const [tournament, inviteCode] of Object.entries(inviteCodes)) {
    let info = null;
    let inviteError = null;
    if (!inviteCode) {
      resolved[tournament] = { id: null, name: null, isMember: false, inviteError: 'invite code not configured' };
      continue;
    }
    try {
      info = await client.getInviteInfo(inviteCode);
    } catch (error) {
      inviteError = String(error?.message || error);
    }
    const id = extractGroupId(info);
    const chat = id ? groupChats.find((item) => item.id?._serialized === id) : null;
    resolved[tournament] = {
      id,
      name: chat?.name || info?.subject || info?.name || null,
      isMember: Boolean(chat),
      inviteError,
    };
  }
  groups = resolved;
  writeJson(groupsPath, groups);
  return groups;
}

client.on('code', (code) => {
  status = 'pairing';
  pairingCode = code;
  console.log(`Pairing code: ${code}`);
});
client.on('authenticated', () => {
  status = 'authenticated';
  pairingCode = null;
  console.log('WhatsApp authenticated');
});
client.on('ready', async () => {
  status = 'ready';
  pairingCode = null;
  lastError = null;
  initAttempts = 0;
  console.log('WhatsApp ready');
  try {
    const resolved = await resolveGroups();
    for (const [tournament, group] of Object.entries(resolved)) {
      console.log(`Group ${tournament}: ${group.name || 'unresolved'} member=${group.isMember}`);
    }
  } catch (error) {
    lastError = String(error?.message || error);
    console.error('Group resolve error:', lastError);
  }
});
client.on('auth_failure', (message) => {
  status = 'auth_failure';
  lastError = String(message);
  console.error('Auth failure:', lastError);
  scheduleInitialize(300000, 'auth_failure');
});
client.on('disconnected', (reason) => {
  status = 'disconnected';
  lastError = String(reason);
  console.error('Disconnected:', lastError);
  // LOGOUT needs a fresh pairing; retrying would just spin on a dead session.
  if (String(reason).toUpperCase() !== 'LOGOUT') scheduleInitialize(15000, 'disconnected');
});

// whatsapp-web.js reads the WhatsApp Web index HTML in a fire-and-forget
// response handler; when the network changes mid-load that read rejects with
// "Protocol error (Network.getResponseBody): No data found..." and, left
// unhandled, crashes the whole add-on. The page itself still loads, so log
// and carry on instead of dying. Anything else stays fatal on purpose.
process.on('unhandledRejection', (error) => {
  const message = String(error?.message || error);
  if (message.includes('Network.getResponseBody')) {
    console.error('Ignored transient WhatsApp Web load error:', message);
    return;
  }
  console.error('Unhandled rejection:', message);
  process.exit(1);
});

function scheduleInitialize(delayMs, reason) {
  if (retryTimer || initializing || status === 'ready') return;
  status = 'retrying';
  console.log(`WhatsApp initialize retry in ${Math.round(delayMs / 1000)}s (${reason})`);
  retryTimer = setTimeout(() => {
    retryTimer = null;
    initializeWhatsApp();
  }, delayMs);
  retryTimer.unref?.();
}

async function initializeWhatsApp() {
  if (initializing || status === 'ready') return;
  initializing = true;
  if (status !== 'pairing') status = initAttempts ? 'retrying' : 'starting';
  try {
    await client.initialize();
  } catch (error) {
    lastError = String(error?.message || error);
    console.error('Initialize error:', lastError);
    initAttempts += 1;
    // Close the half-open browser so the next attempt starts clean;
    // the LocalAuth session on disk is untouched.
    try { await client.destroy(); } catch { /* already closed */ }
    initializing = false;
    const delayMs = Math.min(15000 * 2 ** (initAttempts - 1), 300000);
    scheduleInitialize(delayMs, `initialize failed, attempt ${initAttempts}`);
    return;
  }
  initializing = false;
}

function digitsOnly(value) {
  return String(value || '').replace(/\D/g, '');
}

function voterIdString(voter) {
  if (typeof voter === 'string') return voter;
  return voter?._serialized || voter?.$1 || (voter?.user ? `${voter.user}@${voter.server || 'c.us'}` : '');
}

async function publishPollVotesToHomeAssistant(result) {
  const token = process.env.SUPERVISOR_TOKEN;
  if (!token) throw new Error('SUPERVISOR_TOKEN not available');
  const response = await fetch('http://supervisor/core/api/states/sensor.panzathinaikos_poll_votes', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      state: String(result.voters.length),
      attributes: {
        friendly_name: 'Panzathinaikos voti sondaggio',
        icon: 'mdi:vote',
        tournament: result.tournament,
        poll_key: result.pollKey,
        poll_question: result.pollQuestion,
        option: result.option,
        voters: result.voters,
        voter_names: result.voters.map((voter) => voter.name),
        total_votes: result.totalVotes,
        request_key: result.requestKey,
        updated_at: result.updatedAt,
      },
    }),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`Home Assistant state update failed: ${response.status} ${detail.slice(0, 200)}`);
  }
}

async function recoverPollRecord(body, pollKey, pollQuestion) {
  if (!groups[body.tournament]?.id) await resolveGroups();
  const group = groups[body.tournament];
  if (!group?.id || !group.isMember) throw new Error('poll group unresolved or account is not a member');
  const chat = await client.getChatById(group.id);
  const messages = await chat.fetchMessages({ limit: 200, fromMe: true });
  const polls = messages.filter((message) => message.type === 'poll_creation'
    && (!pollQuestion || message.pollName === pollQuestion));
  const message = polls.sort((a, b) => Number(b.timestamp || 0) - Number(a.timestamp || 0))[0];
  if (!message) throw new Error(`poll not found in group history: ${pollKey}`);
  const record = {
    tournament: body.tournament,
    groupName: group.name,
    question: message.pollName || pollQuestion || '',
    kind: 'poll',
    options: pollOptions,
    messageId: message.id?._serialized || message.id?.$1 || null,
    sentAt: message.timestamp ? new Date(Number(message.timestamp) * 1000).toISOString() : null,
    recovered: true,
  };
  if (!record.messageId) throw new Error(`poll message id not available: ${pollKey}`);
  const sent = readJson(sentPath, {});
  sent[pollKey] = record;
  writeJson(sentPath, sent);
  return record;
}

async function readPollVotes(body, pollKey, pollQuestion) {
  const sent = readJson(sentPath, {});
  let record = sent[pollKey];
  if (!record || record.kind !== 'poll' || !record.messageId || record.tournament !== body.tournament) {
    record = await recoverPollRecord(body, pollKey, pollQuestion);
  }

  const option = pollOptions[0] || 'Ci sono';
  const votes = await client.getPollVotes(record.messageId);
  const ownerNumber = digitsOnly(options.phone_number);
  const selected = votes.filter((vote) => (vote.selectedOptions || []).some((selectedOption) =>
    selectedOption.name === option || (selectedOption.name == null && selectedOption.localId === 0)
  ));

  const voters = [];
  for (const vote of selected) {
    const voterId = voterIdString(vote.voter);
    let contact = null;
    try {
      contact = voterId ? await client.getContactById(voterId) : null;
    } catch {
      contact = null;
    }
    const number = digitsOnly(contact?.number || voterId.split('@')[0]);
    if (ownerNumber && number === ownerNumber) continue;
    const name = contact?.name || contact?.pushname || contact?.shortName
      || (number ? `Sconosciuto (…${number.slice(-4)})` : 'Sconosciuto');
    voters.push({
      name,
      interactedAtTs: Number(vote.interractedAtTs || 0) || null,
    });
  }
  voters.sort((a, b) => (a.interactedAtTs || 0) - (b.interactedAtTs || 0) || a.name.localeCompare(b.name, 'it'));

  const result = {
    tournament: body.tournament,
    pollKey,
    pollQuestion: record.question,
    option,
    voters,
    totalVotes: votes.length,
    requestKey: body.idempotency_key,
    updatedAt: new Date().toISOString(),
  };
  latestPollVotes = result;
  writeJson(pollVotesPath, result);
  await publishPollVotesToHomeAssistant(result);
  return result;
}

function isTrustedUiRequest(req) {
  const ip = req.socket.remoteAddress || '';
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1' || ip === '172.30.32.2' || ip === '::ffff:172.30.32.2';
}

function sendJson(res, code, value) {
  const body = JSON.stringify(value);
  res.writeHead(code, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) });
  res.end(body);
}

function validSignature(body) {
  if (!options.api_secret || !body.signature) return false;
  const timestamp = Number(body.timestamp);
  if (!Number.isFinite(timestamp) || Math.abs(Date.now() / 1000 - timestamp) > 600) return false;
  const canonical = `${body.tournament}\n${body.question}\n${body.idempotency_key}\n${body.timestamp}`;
  const expected = crypto.createHmac('sha256', options.api_secret).update(canonical).digest('hex');
  const given = Buffer.from(String(body.signature), 'utf8');
  const wanted = Buffer.from(expected, 'utf8');
  return given.length === wanted.length && crypto.timingSafeEqual(given, wanted);
}

function parseImagePayload(question) {
  const prefix = '__IMAGE_PNG_BASE64__:';
  if (!String(question).startsWith(prefix)) return null;
  const rest = String(question).slice(prefix.length);
  const captionMarker = '\n__CAPTION__:';
  const markerIndex = rest.indexOf(captionMarker);
  const data = (markerIndex >= 0 ? rest.slice(0, markerIndex) : rest).trim();
  const caption = markerIndex >= 0 ? rest.slice(markerIndex + captionMarker.length).trim() : '';
  if (!data || data.length > 3_000_000 || !/^[A-Za-z0-9+/=]+$/.test(data)) {
    throw new Error('invalid image payload');
  }
  const bytes = Buffer.from(data, 'base64');
  const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (bytes.length < pngSignature.length || !bytes.subarray(0, pngSignature.length).equals(pngSignature)) {
    throw new Error('image payload is not PNG');
  }
  return { data, caption, byteLength: bytes.length };
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');

  if (req.method === 'GET' && url.pathname === '/') {
    if (!isTrustedUiRequest(req)) return sendJson(res, 403, { ok: false, error: 'forbidden' });
    const groupRows = Object.entries(groups).map(([tournament, group]) =>
      `<li><strong>${escapeHtml(tournament)}</strong>: ${escapeHtml(group.name || 'non risolto')} — membro: ${group.isMember ? 'sì' : 'no'}</li>`
    ).join('');
    const html = `<!doctype html><html lang="it"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Panzathinaikos WhatsApp</title>
<style>body{font-family:system-ui,sans-serif;max-width:720px;margin:40px auto;padding:0 20px;line-height:1.5}.code{font-size:42px;font-weight:800;letter-spacing:4px}.card{border:1px solid #ccc;border-radius:16px;padding:20px}button{font-size:16px;padding:10px 16px}</style>
<h1>Panzathinaikos WhatsApp</h1><div class="card">
<p>Stato: <strong>${escapeHtml(status)}</strong></p>
${pairingCode ? `<p>Codice di abbinamento:</p><div class="code">${escapeHtml(pairingCode)}</div><p>WhatsApp → Impostazioni → Dispositivi collegati → Collega un dispositivo → Collega con numero di telefono invece.</p>` : ''}
${lastError ? `<p>Ultimo errore: ${escapeHtml(lastError)}</p>` : ''}
<h2>Gruppi</h2><ul>${groupRows || '<li>Non ancora risolti</li>'}</ul>
${latestPollVotes ? `<h2>Ultimi voti letti</h2><p>${escapeHtml(latestPollVotes.pollQuestion)}<br>Opzione: <strong>${escapeHtml(latestPollVotes.option)}</strong> — ${latestPollVotes.voters.length} votanti</p><ol>${latestPollVotes.voters.map((voter) => `<li>${escapeHtml(voter.name)}</li>`).join('')}</ol>` : ''}
<form method="post" action="resolve-groups"><button type="submit">Risolvi di nuovo i gruppi</button></form>
</div></html>`;
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(html);
  }

  if (req.method === 'POST' && url.pathname === '/resolve-groups') {
    if (!isTrustedUiRequest(req)) return sendJson(res, 403, { ok: false, error: 'forbidden' });
    if (status !== 'ready') return sendJson(res, 409, { ok: false, error: `not ready: ${status}` });
    return resolveGroups()
      .then((resolved) => sendJson(res, 200, { ok: true, groups: resolved }))
      .catch((error) => sendJson(res, 500, { ok: false, error: String(error?.message || error) }));
  }

  if (req.method === 'POST' && url.pathname === '/poll') {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 4_000_000) req.destroy(new Error('request too large'));
    });
    req.on('end', async () => {
      try {
        const body = JSON.parse(raw || '{}');
        if (!validSignature(body)) return sendJson(res, 401, { ok: false, error: 'invalid signature or timestamp' });
        if (!Object.hasOwn(inviteCodes, body.tournament)) return sendJson(res, 400, { ok: false, error: 'unknown destination' });
        if (!inviteCodes[body.tournament]) return sendJson(res, 409, { ok: false, error: 'destination invite code not configured' });
        if (!body.question || !body.idempotency_key) return sendJson(res, 400, { ok: false, error: 'missing question or idempotency_key' });
        const imagePayload = parseImagePayload(body.question);
        const isTextMessage = !imagePayload && (['panzanews', 'panzaquote'].includes(body.tournament)
          || String(body.idempotency_key).includes('-promemoria-')
          || String(body.idempotency_key).includes('-messaggio-'));
        if (!imagePayload && !isTextMessage && pollOptions.length < 2) return sendJson(res, 500, { ok: false, error: 'poll options not configured' });
        if (status !== 'ready') return sendJson(res, 409, { ok: false, error: `not ready: ${status}` });

        const pollVotesPrefix = '__POLL_VOTES__:';
        if (String(body.question).startsWith(pollVotesPrefix)) {
          const rest = String(body.question).slice(pollVotesPrefix.length);
          const questionMarker = '\n__POLL_QUESTION__:';
          const markerIndex = rest.indexOf(questionMarker);
          const pollKey = (markerIndex >= 0 ? rest.slice(0, markerIndex) : rest).trim();
          const pollQuestion = markerIndex >= 0 ? rest.slice(markerIndex + questionMarker.length).trim() : '';
          if (!pollKey) return sendJson(res, 400, { ok: false, error: 'missing poll key' });
          const result = await readPollVotes(body, pollKey, pollQuestion);
          return sendJson(res, 200, { ok: true, kind: 'poll_votes', ...result });
        }

        const sent = readJson(sentPath, {});
        if (sent[body.idempotency_key]) {
          return sendJson(res, 200, { ok: true, duplicate: true, ...sent[body.idempotency_key] });
        }
        if (!groups[body.tournament]?.id) await resolveGroups();
        const group = groups[body.tournament];
        if (!group?.id || !group.isMember) {
          return sendJson(res, 409, { ok: false, error: 'group unresolved or account is not a member', group });
        }
        const message = imagePayload
          ? await client.sendMessage(
            group.id,
            new MessageMedia('image/png', imagePayload.data, 'classifica.png'),
            imagePayload.caption ? { caption: imagePayload.caption } : {},
          )
          : await client.sendMessage(
            group.id,
            isTextMessage
              ? body.question
              : new Poll(body.question, pollOptions, { allowMultipleAnswers: false }),
          );
        const record = {
          tournament: body.tournament,
          groupName: group.name,
          question: imagePayload ? imagePayload.caption : body.question,
          kind: imagePayload ? 'image' : (isTextMessage ? 'message' : 'poll'),
          options: imagePayload || isTextMessage ? [] : pollOptions,
          imageByteLength: imagePayload?.byteLength || null,
          messageId: message?.id?._serialized || message?.id?.$1 || null,
          sentAt: new Date().toISOString(),
        };
        sent[body.idempotency_key] = record;
        writeJson(sentPath, sent);
        return sendJson(res, 200, { ok: true, duplicate: false, ...record });
      } catch (error) {
        lastError = String(error?.message || error);
        console.error('Poll request error:', lastError);
        return sendJson(res, 500, { ok: false, error: lastError });
      }
    });
    return;
  }

  return sendJson(res, 404, { ok: false, error: 'not found' });
});

server.listen(3217, '0.0.0.0', () => console.log('Listening on port 3217'));
initializeWhatsApp();
