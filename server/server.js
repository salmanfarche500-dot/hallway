import express from 'express';
import http from 'http';
import cors from 'cors';
import { Server } from 'socket.io';
import { randomUUID } from 'crypto';

const PORT = process.env.PORT || 3001;
const ORIGINS = (process.env.CLIENT_ORIGIN || '*').split(',').map((s) => s.trim()).filter(Boolean);
const ANY_ORIGIN = ORIGINS.includes('*');
const MODES = new Set(['text', 'voice', 'video']);
const RELAX_AFTER_MS = 8000; // after this long, interest matching falls back to random
const REPORT_LIMIT = 3; // reports before a temporary pause
const BAN_MS = 15 * 60 * 1000;

const app = express();
app.use(cors({ origin: ANY_ORIGIN ? true : ORIGINS }));

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: ANY_ORIGIN ? '*' : ORIGINS },
  maxHttpBufferSize: 1e5,
});

/** id -> { id, ip, interests, mode, partner, matchId, last, since, stamps } */
const users = new Map();
/** socket ids waiting for a match, oldest first */
const queue = [];
/** ip -> { count, until } */
const reports = new Map();

app.get('/', (_req, res) => res.json({ ok: true, service: 'hallway' }));
app.get('/health', (_req, res) => res.json({ ok: true, online: users.size, waiting: queue.length }));

const ipOf = (socket) =>
  String(socket.handshake.headers['x-forwarded-for'] || '').split(',')[0].trim() || socket.handshake.address;

const cleanInterests = (raw) =>
  Array.isArray(raw)
    ? [...new Set(raw.map((t) => String(t).toLowerCase().trim().slice(0, 24)).filter(Boolean))].slice(0, 5)
    : [];

const sharedOf = (a, b) => a.interests.filter((t) => b.interests.includes(t));

const dequeue = (id) => {
  const i = queue.indexOf(id);
  if (i > -1) queue.splice(i, 1);
};

const banMinutesLeft = (ip) => {
  const r = reports.get(ip);
  return r && r.until > Date.now() ? Math.ceil((r.until - Date.now()) / 60000) : 0;
};

/** Best waiting partner: most shared interests wins. Without a shared interest, only match
 *  when one side has no interests or when the search has been relaxed. */
function findPartner(me, relaxed) {
  let best = null;
  let bestScore = -1;
  for (const id of queue) {
    if (id === me.id) continue;
    const c = users.get(id);
    if (!c || c.mode !== me.mode) continue;
    if (!relaxed && (c.id === me.last || me.id === c.last)) continue; // don't instantly re-pair
    const score = sharedOf(me, c).length;
    const open = relaxed || !me.interests.length || !c.interests.length;
    if (score === 0 && !open) continue;
    if (score > bestScore) {
      best = c;
      bestScore = score;
    }
  }
  return best;
}

function pair(caller, callee) {
  dequeue(caller.id);
  dequeue(callee.id);
  const matchId = randomUUID();
  caller.partner = callee.id;
  callee.partner = caller.id;
  caller.matchId = callee.matchId = matchId;
  const shared = sharedOf(caller, callee);
  io.to(caller.id).emit('matched', { matchId, role: 'caller', shared });
  io.to(callee.id).emit('matched', { matchId, role: 'callee', shared });
}

function search(me) {
  me.since = Date.now();
  const p = findPartner(me, false);
  if (p) pair(p, me); // the one who waited longest creates the WebRTC offer
  else if (!queue.includes(me.id)) queue.push(me.id);
}

function unpair(me) {
  if (!me.partner) return;
  const p = users.get(me.partner);
  me.last = me.partner;
  me.partner = null;
  me.matchId = null;
  if (p) {
    p.last = me.id;
    p.partner = null;
    p.matchId = null;
    io.to(p.id).emit('partner-left');
  }
}

setInterval(() => {
  for (const id of [...queue]) {
    const u = users.get(id);
    if (!u || !queue.includes(id) || Date.now() - u.since < RELAX_AFTER_MS) continue;
    const p = findPartner(u, true);
    if (p) pair(p, u);
  }
}, 2000);

io.on('connection', (socket) => {
  const me = {
    id: socket.id,
    ip: ipOf(socket),
    interests: [],
    mode: 'text',
    partner: null,
    matchId: null,
    last: null,
    since: 0,
    stamps: [],
  };
  users.set(socket.id, me);

  const blocked = () => {
    const minutes = banMinutesLeft(me.ip);
    if (minutes) socket.emit('banned', { minutes });
    return minutes > 0;
  };

  socket.on('join', (p = {}) => {
    if (blocked()) return;
    unpair(me);
    dequeue(me.id);
    me.mode = MODES.has(p.mode) ? p.mode : 'text';
    me.interests = cleanInterests(p.interests);
    search(me);
  });

  socket.on('next', () => {
    if (blocked()) return;
    unpair(me);
    dequeue(me.id);
    search(me);
  });

  socket.on('stop', () => {
    unpair(me);
    dequeue(me.id);
  });

  socket.on('message', (p) => {
    const text = typeof p?.text === 'string' ? p.text.trim().slice(0, 1000) : '';
    if (!text || !me.partner) return;
    const now = Date.now();
    me.stamps = me.stamps.filter((t) => now - t < 5000);
    if (me.stamps.length >= 10) return; // simple flood control
    me.stamps.push(now);
    io.to(me.partner).emit('message', { matchId: me.matchId, text, ts: now });
  });

  socket.on('typing', (isTyping) => {
    if (me.partner) io.to(me.partner).emit('typing', { matchId: me.matchId, isTyping: !!isTyping });
  });

  socket.on('state', (p) => {
    if (me.partner) io.to(me.partner).emit('state', { matchId: me.matchId, camOff: !!p?.camOff });
  });

  socket.on('signal', (data) => {
    if (!me.partner || !data || typeof data !== 'object') return;
    io.to(me.partner).emit('signal', { matchId: me.matchId, data });
  });

  socket.on('report', () => {
    if (!me.partner) return;
    const target = users.get(me.partner);
    if (target) {
      const r = reports.get(target.ip) || { count: 0, until: 0 };
      r.count += 1;
      console.log(`[report] ${target.id} reported (${r.count}/${REPORT_LIMIT})`);
      if (r.count >= REPORT_LIMIT) {
        r.count = 0;
        r.until = Date.now() + BAN_MS;
        io.to(target.id).emit('banned', { minutes: Math.ceil(BAN_MS / 60000) });
      }
      reports.set(target.ip, r);
    }
    unpair(me);
  });

  socket.on('disconnect', () => {
    unpair(me);
    dequeue(me.id);
    users.delete(me.id);
  });
});

server.listen(PORT, () => console.log(`Hallway server listening on :${PORT}`));
