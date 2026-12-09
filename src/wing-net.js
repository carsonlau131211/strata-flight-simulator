// Two-player, ephemeral freeflight. Importing this module does not open a socket.
// Auto mode uses the official PeerJS cloud + PeerJS's supplied STUN/TURN defaults.
// Manual mode uses host ICE candidates only: no signalling, STUN or TURN requests.
// Manual tokens contain IP candidates; share privately. Across restrictive NATs,
// manual mode may not connect; auto mode's relay is the more compatible option.
const VERSION = 1;
const PREFIX = 'strata-wing-v2-';
const LABEL = 'strata-wing-v2';
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ23456789';
const STATUSES = new Set(['hangar', 'paused', 'flying']);
import {FLEET_IDS} from './atlas.js';
const AIRCRAFT=new Set(FLEET_IDS);
const MAX_MESSAGE = 2048, MAX_SIGNAL = 65536;
const INITIAL = { phase: 'idle', role: null, mode: null, code: '', error: '' };
const ERRORS = {
  'Enter an eight-character room code.': '請輸入八碼房間代碼。',
  'Room codes use eight letters A–Z or digits 2–9.': '房間代碼為八碼，只能使用英文字母 A–Z 或數字 2–9。',
  'Invalid or oversized manual connection text.': '手動連線文字無效或過長，請重新複製。',
  'Paste the complete WING1 manual connection text.': '請貼上完整的 WING1 手動連線文字。',
  'Manual connection text could not be decoded.': '無法讀取手動連線文字，請重新複製完整內容。',
  'Invalid manual offer or answer.': '手動邀請或回覆無效，請確認貼上的內容。',
  'The room server did not respond. Try again or use manual connection.': '房間伺服器沒有回應，請重試或改用手動連線。',
  'Could not join this room. Check the code and whether the host tab is open.': '無法加入房間，請確認代碼及房主的分頁是否仍開啟。',
  'This browser could not start WebRTC.': '此瀏覽器無法啟動 WebRTC，請使用新版瀏覽器。',
  'Room signalling was lost. Re-create the room or use manual connection.': '房間信令連線中斷，請重新建立房間或改用手動連線。',
  'Room server closed the connection. Re-create the room.': '房間伺服器已中斷連線，請重新建立房間。',
  'Room not found. Check the code; the host tab must stay open.': '找不到房間，請確認代碼；房主必須保持分頁開啟。',
  'Room code is already in use. Create a new room.': '此房間代碼已被使用，請建立新房間。',
  'Automatic connection failed. Try again or use manual connection.': '自動連線失敗，請重試或改用手動連線。',
  'The other pilot disconnected.': '另一位飛行員已斷線，可重新分享房間邀請。',
  'The peer connection failed.': '雙人連線失敗，請重新邀請。',
  'Pairing timed out.': '配對逾時，請確認房間尚未滿員後重試。',
  'Manual connection ended. Create a new offer to reconnect.': '手動連線已結束，請建立新的邀請以重新連線。',
  'Manual connection was interrupted. Create a new offer.': '手動連線中斷，請建立新的邀請。',
  'The other pilot disconnected. Create a new manual offer.': '另一位飛行員已斷線，請建立新的手動邀請。',
  'The manual data channel failed.': '手動資料連線失敗，請重新建立邀請。',
  'Manual offer expired. Create and share a fresh offer.': '手動邀請已過期，請重新建立並分享邀請。',
  'Manual pairing timed out. Start with a fresh host offer.': '手動配對逾時，請由房主重新建立邀請。',
  'Create a manual host offer before accepting one answer.': '請先建立手動邀請，再貼上對方的回覆；每份邀請只能接受一份回覆。',
  'This answer belongs to a different offer.': '此回覆屬於另一份邀請，請貼上目前邀請的回覆。',
  'Manual connection timed out. These networks may require automatic mode with a relay.': '手動連線逾時，此網路可能需要自動模式的中繼連線。',
  'Pilot handshake timed out.': '飛行員配對確認逾時，請重新邀請。',
  'Connection sequence exhausted.': '連線工作階段已達上限，請重新連線。',
  'Could not send to the other pilot.': '無法傳送資料給另一位飛行員，請重新連線。',
  'The other pilot left the room.': '另一位飛行員已離開房間。',
  'The other pilot stopped responding.': '另一位飛行員已無回應，請重新邀請。'
};
const ui = message => ERRORS[message] || message;
const exact = (o, keys) => o && typeof o === 'object' && !Array.isArray(o)
  && Object.keys(o).length === keys.length && keys.every(k => Object.hasOwn(o, k));
const number = (n, bound) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= bound;
const vector = (v, length, bound) => Array.isArray(v) && v.length === length && v.every(n => number(n, bound));
function poseCopy(p) {
  if (!exact(p, ['id', 'p', 'q', 'gear', 'aug']) || !AIRCRAFT.has(p.id)
    || !vector(p.p, 3, 1e8) || !vector(p.q, 4, 1.001) || typeof p.gear !== 'boolean'
    || !number(p.aug, 1) || p.aug < 0) return null;
  const norm = p.q.reduce((s, n) => s + n * n, 0);
  if (norm < 0.95 || norm > 1.05) return null;
  return { id: p.id, p: [...p.p], q: [...p.q], gear: p.gear, aug: p.aug };
}
function random(length = 8) {
  let result = '';
  // Rejection sampling avoids modulo bias for this 34-character alphabet.
  while (result.length < length) {
    for (const b of crypto.getRandomValues(new Uint8Array(length))) {
      if (b < 238 && result.length < length) result += ALPHABET[b % 34];
    }
  }
  return result;
}
function roomCode(input) {
  if (typeof input !== 'string' || input.length > 32) throw new Error(ui('Enter an eight-character room code.'));
  const text = input.trim().toUpperCase();
  if (!/^[A-Z2-9]{4}-?[A-Z2-9]{4}$/.test(text)) throw new Error(ui('Room codes use eight letters A–Z or digits 2–9.'));
  return text.replace('-', '');
}
function signalEncode(type, room, token, sdp) {
  const bytes = new TextEncoder().encode(JSON.stringify({ v: VERSION, type, room, token, sdp }));
  return 'WING1.' + btoa(Array.from(bytes, b => String.fromCharCode(b)).join(''))
    .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}
function signalDecode(input, type) {
  if (typeof input !== 'string' || input.length > MAX_SIGNAL) throw new Error(ui('Invalid or oversized manual connection text.'));
  const value = input.trim();
  if (!/^WING1\.[A-Za-z0-9_-]+$/.test(value)) throw new Error(ui('Paste the complete WING1 manual connection text.'));
  let o;
  try {
    const encoded = value.slice(6).replaceAll('-', '+').replaceAll('_', '/');
    const binary = atob(encoded);
    o = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(binary, c => c.charCodeAt(0))));
  } catch { throw new Error(ui('Manual connection text could not be decoded.')); }
  if (!exact(o, ['v', 'type', 'room', 'token', 'sdp']) || o.v !== VERSION || o.type !== type
    || typeof o.room !== 'string' || !/^[A-Z2-9]{8}$/.test(o.room)
    || typeof o.token !== 'string' || !/^[A-Z2-9]{32}$/.test(o.token)
    || typeof o.sdp !== 'string' || o.sdp.length > 48000 || !o.sdp.startsWith('v=0\r\n')
    || !/^m=application /m.test(o.sdp) || /^m=(audio|video) /m.test(o.sdp)
    || !/^a=fingerprint:sha-256 /m.test(o.sdp)) throw new Error(ui('Invalid manual offer or answer.'));
  return o;
}

class WingNet extends EventTarget {
  constructor() {
    super();
    this._state = Object.freeze({ ...INITIAL });
    this._epoch = 0;
    this._timers = new Set();
    this._cancellations = new Set();
    this._peer = this._pc = this._channel = this._transport = null;
    this._pending = null;
    this._status = 'hangar';
    this._unload = () => this.leave();
  }
  get state() { return this._state; }
  _stateChange(patch) {
    const next = { ...this._state, ...patch };
    if (Object.keys(next).every(k => next[k] === this._state[k])) return;
    this._state = Object.freeze(next);
    this.dispatchEvent(new CustomEvent('state', { detail: this._state }));
  }
  _timer(fn, ms) {
    const timer = setTimeout(() => { this._timers.delete(timer); fn(); }, ms);
    this._timers.add(timer);
    return timer;
  }
  _clear(timer) { clearTimeout(timer); this._timers.delete(timer); }
  _guard(epoch) { if (epoch !== this._epoch) throw new DOMException('連線已取消。', 'AbortError'); }
  _step(work, epoch) {
    this._guard(epoch);
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (error, value) => {
        if (settled) return;
        settled = true;
        this._clear(timer);
        this._cancellations.delete(cancel);
        error ? reject(error) : resolve(value);
      };
      const cancel = () => finish(new DOMException('連線已取消。', 'AbortError'));
      const timer = this._timer(() => finish(new Error('WebRTC 協商逾時，請重新建立連線。')), 10000);
      this._cancellations.add(cancel);
      Promise.resolve(work).then(value => {
        if (epoch !== this._epoch) cancel(); else finish(null, value);
      }, error => finish(error));
    });
  }
  _reset() {
    ++this._epoch;
    for (const timer of this._timers) clearTimeout(timer);
    this._timers.clear();
    for (const cancel of [...this._cancellations]) cancel();
    this._cancellations.clear();
    if (this._pending) { this._pending.reject(new DOMException('連線已取消。', 'AbortError')); this._pending = null; }
    const oldTransport = this._transport, oldPeer = this._peer, oldPC = this._pc;
    this._transport = this._channel = this._peer = this._pc = null;
    try { oldTransport?.close(); } catch { /* Already closed. */ }
    try { oldPC?.close(); } catch { /* Already closed. */ }
    try { oldPeer?.destroy(); } catch { /* Already destroyed. */ }
    this._token = ''; this._tx = this._rx = 0; this._accepted = false;
    this._signalAvailable = false;
    globalThis.removeEventListener?.('pagehide', this._unload);
  }
  leave() { this._reset(); this._status = 'hangar'; this._stateChange(INITIAL); }
  _begin(role, mode, code) {
    this._reset();
    const epoch = this._epoch;
    this._stateChange({ phase: role === 'host' ? 'opening' : 'joining', role, mode, code, error: '' });
    this._guard(epoch);
    globalThis.addEventListener?.('pagehide', this._unload);
    return epoch;
  }
  _fail(message) {
    message = ui(message);
    const snapshot = this._state;
    if (this._pending) { this._pending.reject(new Error(message)); this._pending = null; }
    this._reset();
    this._stateChange({ ...snapshot, phase: 'error', error: message });
  }
  _promise(ms, message) {
    return new Promise((resolve, reject) => {
      const timer = this._timer(() => this._fail(message), ms);
      this._pending = { resolve: value => { this._clear(timer); this._pending = null; resolve(value); }, reject };
    });
  }
  async host() {
    const code = random();
    const epoch = this._begin('host', 'auto', code);
    this._token = random(32);
    const ready = this._promise(15000, 'The room server did not respond. Try again or use manual connection.');
    this._createPeer(PREFIX + code, epoch);
    return ready;
  }
  async join(input) {
    let code;
    try { code = roomCode(input); } catch (e) { this._fail(e.message); throw e; }
    const epoch = this._begin('guest', 'auto', code);
    const ready = this._promise(30000, 'Could not join this room. Check the code and whether the host tab is open.');
    this._createPeer(undefined, epoch);
    return ready;
  }
  async _createPeer(id, epoch) {
    let peer;
    try {
      // esbuild bundles this dependency, but its capability probes and sockets
      // stay dormant until an explicit host()/join() call.
      const { default: Peer } = await import('peerjs');
      if (epoch !== this._epoch) return;
      // A random guest ID avoids the cloud's extra HTTP /id allocation endpoint.
      // Only hosts have our predictable, versioned room prefix.
      peer = new Peer(id || crypto.randomUUID(), { host: '0.peerjs.com', port: 443, secure: true, debug: 0 });
      this._peer = peer;
    } catch { if (epoch === this._epoch) this._fail('This browser could not start WebRTC.'); return; }
    const current = () => epoch === this._epoch && this._peer === peer;
    peer.on('open', () => {
      if (!current()) return;
      this._signalAvailable = true;
      this._clear(this._signalTimer);
      if (this.state.role === 'host') {
        if (!this._transport) this._stateChange({ phase: 'waiting', error: '' });
        this._pending?.resolve(this.state.code);
      } else if (!this._transport) {
        try {
          const connection = peer.connect(PREFIX + this.state.code, {
            label: LABEL, serialization: 'raw', reliable: true,
            metadata: { v: VERSION, room: this.state.code }
          });
          this._attachPeerConnection(connection, epoch);
        } catch { this._fail('Automatic connection failed. Try again or use manual connection.'); }
      }
    });
    peer.on('connection', c => {
      if (!current() || this.state.role !== 'host' || this._transport || c.label !== LABEL
        || c.serialization !== 'raw' || !c.reliable
        || !exact(c.metadata, ['v', 'room']) || c.metadata.v !== VERSION || c.metadata.room !== this.state.code) {
        c.on('error', () => {}); c.close(); return;
      }
      this._attachPeerConnection(c, epoch);
    });
    // Never accept media calls or request camera/microphone permission.
    peer.on('call', call => call.close());
    peer.on('disconnected', () => {
      if (!current()) return;
      this._signalAvailable = false;
      this._signalTimer = this._timer(() => {
        if (current() && !this._signalAvailable && this.state.phase !== 'connected')
          this._fail('Room signalling was lost. Re-create the room or use manual connection.');
      }, 12000);
      try { peer.reconnect(); } catch { /* Existing data channel can remain alive. */ }
    });
    peer.on('close', () => {
      if (!current()) return;
      this._signalAvailable = false;
      if (this.state.phase !== 'connected') this._fail('Room server closed the connection. Re-create the room.');
    });
    peer.on('error', error => {
      if (!current()) return;
      if (this.state.phase === 'connected' && ['network', 'socket-error', 'socket-closed', 'disconnected', 'unavailable-id'].includes(error.type)) {
        this._signalAvailable = false; return;
      }
      const message = error.type === 'peer-unavailable' ? 'Room not found. Check the code; the host tab must stay open.'
        : error.type === 'unavailable-id' ? 'Room code is already in use. Create a new room.'
          : 'Automatic connection failed. Try again or use manual connection.';
      this._fail(message);
    });
  }
  _attachPeerConnection(c, epoch) {
    this._transport = c;
    this._tx = this._rx = 0;
    c.on('open', () => { if (epoch === this._epoch && this._transport === c) { this._channel = c.dataChannel; this._opened(c); } });
    c.on('data', data => { if (epoch === this._epoch && this._transport === c) this._receive(data); });
    c.on('close', () => { if (epoch === this._epoch && this._transport === c) this._lost('The other pilot disconnected.'); });
    c.on('error', () => { if (epoch === this._epoch && this._transport === c) this._lost('The peer connection failed.'); });
    this._pairTimer = this._timer(() => {
      if (epoch === this._epoch && this._transport === c && this.state.phase !== 'connected') this._lost('Pairing timed out.');
    }, 15000);
  }
  _native(epoch) {
    // Intentionally no external ICE servers: manual exchange is cloud-independent.
    const pc = new RTCPeerConnection({ iceServers: [] });
    this._pc = pc;
    pc.onconnectionstatechange = () => {
      if (epoch !== this._epoch || this._pc !== pc) return;
      if (['failed', 'closed'].includes(pc.connectionState)) this._lost('Manual connection ended. Create a new offer to reconnect.');
      if (pc.connectionState === 'disconnected') {
        this._clear(this._disconnectTimer);
        this._disconnectTimer = this._timer(() => {
          if (epoch === this._epoch && pc.connectionState === 'disconnected') this._lost('Manual connection was interrupted. Create a new offer.');
        }, 8000);
      } else this._clear(this._disconnectTimer);
    };
    pc.ondatachannel = event => {
      if (epoch !== this._epoch || this._transport || event.channel.label !== LABEL || this.state.role !== 'guest') {
        event.channel.close(); return;
      }
      this._attachNative(event.channel, epoch);
    };
    return pc;
  }
  _attachNative(channel, epoch) {
    this._channel = channel;
    const transport = { send: data => channel.send(data), close: () => channel.close() };
    this._transport = transport;
    this._tx = this._rx = 0;
    channel.onopen = () => { if (epoch === this._epoch && this._transport === transport) this._opened(transport); };
    channel.onmessage = event => { if (epoch === this._epoch && this._transport === transport) this._receive(event.data); };
    channel.onclose = () => { if (epoch === this._epoch && this._transport === transport) this._lost('The other pilot disconnected. Create a new manual offer.'); };
    channel.onerror = () => { if (epoch === this._epoch && this._transport === transport) this._lost('The manual data channel failed.'); };
  }
  _gather(pc, epoch) {
    return new Promise((resolve, reject) => {
      let timer;
      const finish = error => {
        this._clear(timer);
        pc.removeEventListener('icegatheringstatechange', changed);
        this._cancellations.delete(cancel);
        error ? reject(error) : resolve();
      };
      const changed = () => { if (pc.iceGatheringState === 'complete') finish(); };
      const cancel = () => finish(new DOMException('連線已取消。', 'AbortError'));
      this._cancellations.add(cancel);
      pc.addEventListener('icegatheringstatechange', changed);
      // Non-trickle: copy all candidates gathered so far after at most 8 seconds.
      timer = this._timer(() => finish(), 8000);
      if (epoch !== this._epoch) cancel();
      else changed();
    });
  }
  async manualHost() {
    const code = random();
    const epoch = this._begin('host', 'manual', code);
    this._token = random(32);
    try {
      const pc = this._native(epoch);
      this._attachNative(pc.createDataChannel(LABEL, { ordered: true }), epoch);
      const description = await this._step(pc.createOffer(), epoch); this._guard(epoch);
      await this._step(pc.setLocalDescription(description), epoch); this._guard(epoch);
      await this._gather(pc, epoch); this._guard(epoch);
      const offer = signalEncode('offer', code, this._token, pc.localDescription.sdp);
      this._stateChange({ phase: 'waiting' });
      this._inviteTimer = this._timer(() => this._fail('Manual offer expired. Create and share a fresh offer.'), 300000);
      return offer;
    } catch (e) {
      if (epoch !== this._epoch) throw e;
      const message = '無法建立手動邀請，請重試或使用新版瀏覽器。';
      this._fail(message); throw new Error(message);
    }
  }
  async manualJoin(input) {
    let offer;
    try { offer = signalDecode(input, 'offer'); } catch (e) { this._fail(e.message); throw e; }
    const epoch = this._begin('guest', 'manual', offer.room);
    this._token = offer.token;
    try {
      const pc = this._native(epoch);
      await this._step(pc.setRemoteDescription({ type: 'offer', sdp: offer.sdp }), epoch); this._guard(epoch);
      const description = await this._step(pc.createAnswer(), epoch); this._guard(epoch);
      await this._step(pc.setLocalDescription(description), epoch); this._guard(epoch);
      await this._gather(pc, epoch); this._guard(epoch);
      const answer = signalEncode('answer', offer.room, offer.token, pc.localDescription.sdp);
      this._inviteTimer = this._timer(() => this._fail('Manual pairing timed out. Start with a fresh host offer.'), 120000);
      return answer;
    } catch (e) {
      if (epoch !== this._epoch) throw e;
      const message = '無法加入手動邀請，請確認邀請完整且仍有效。';
      this._fail(message); throw new Error(message);
    }
  }
  async manualAccept(input) {
    if (this.state.mode !== 'manual' || this.state.role !== 'host' || this.state.phase !== 'waiting' || !this._pc || this._accepted)
      throw new Error(ui('Create a manual host offer before accepting one answer.'));
    // Invalid or wrong-room answers do not destroy a still-valid host offer.
    const answer = signalDecode(input, 'answer');
    if (answer.room !== this.state.code || answer.token !== this._token) throw new Error(ui('This answer belongs to a different offer.'));
    this._accepted = true;
    this._clear(this._inviteTimer);
    const epoch = this._epoch;
    this._stateChange({ phase: 'joining', error: '' });
    const ready = this._promise(30000, 'Manual connection timed out. These networks may require automatic mode with a relay.');
    // Attach a rejection handler immediately in case leave() occurs during SDP application.
    ready.catch(() => {});
    try {
      await this._step(this._pc.setRemoteDescription({ type: 'answer', sdp: answer.sdp }), epoch); this._guard(epoch);
      await ready;
    } catch (e) {
      if (epoch !== this._epoch) throw e;
      const message = '無法接受手動回覆，請重新建立邀請並交換連線文字。';
      this._fail(message); throw new Error(message);
    }
  }
  _opened(transport) {
    if (this._transport !== transport) return;
    this._lastReceive = Date.now();
    if (this.state.role === 'guest') this._send('hello', null, '');
    this._pairTimer = this._timer(() => {
      if (this._transport === transport && this.state.phase !== 'connected') this._lost('Pilot handshake timed out.');
    }, 10000);
  }
  _send(type, body, token = this._token) {
    if (!this._transport || this._channel?.readyState !== 'open' || this._channel.bufferedAmount > 65536) return false;
    if (!Number.isSafeInteger(this._tx + 1)) { this._lost('Connection sequence exhausted.'); return false; }
    const text = JSON.stringify({ v: VERSION, t: type, room: this.state.code, token, seq: this._tx + 1, body });
    if (text.length > MAX_MESSAGE) return false;
    try { this._transport.send(text); ++this._tx; return true; }
    catch { this._lost('Could not send to the other pilot.'); return false; }
  }
  _receive(data) {
    if (typeof data !== 'string' || data.length > MAX_MESSAGE) return;
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (!exact(m, ['v', 't', 'room', 'token', 'seq', 'body']) || m.v !== VERSION || m.room !== this.state.code
      || typeof m.token !== 'string' || !Number.isSafeInteger(m.seq) || m.seq <= this._rx || m.seq < 1) return;
    let body;
    if (m.t === 'hello') {
      if (this.state.role !== 'host' || this.state.phase === 'connected' || m.token !== '' || m.body !== null || this._rx !== 0) return;
      this._rx = m.seq; this._lastReceive = Date.now(); this._send('welcome', null); return;
    }
    if (m.t === 'welcome') {
      if (this.state.role !== 'guest' || this.state.phase === 'connected' || m.body !== null || this._rx !== 0
        || !/^[A-Z2-9]{32}$/.test(m.token) || (this.state.mode === 'manual' && m.token !== this._token)) return;
      this._token = m.token; this._rx = m.seq; this._lastReceive = Date.now();
      if (this._send('ready', null)) this._connected(); return;
    }
    if (m.token !== this._token) return;
    if (m.t === 'ready') {
      if (this.state.role !== 'host' || this.state.phase === 'connected' || this._rx === 0 || m.body !== null) return;
      this._rx = m.seq; this._lastReceive = Date.now(); this._connected(); return;
    }
    if (this.state.phase !== 'connected') return;
    if (m.t === 'pose') { body = poseCopy(m.body); if (!body) return; }
    else if (m.t === 'status') { if (typeof m.body !== 'string' || !STATUSES.has(m.body)) return; body = m.body; }
    else if (m.t === 'ping' || m.t === 'bye') { if (m.body !== null) return; }
    else return;
    this._rx = m.seq; this._lastReceive = Date.now();
    if (m.t === 'pose' || m.t === 'status') this.dispatchEvent(new CustomEvent(m.t, { detail: body }));
    if (m.t === 'bye') this._lost('The other pilot left the room.');
  }
  _connected() {
    this._clear(this._pairTimer); this._clear(this._inviteTimer);
    this._stateChange({ phase: 'connected', error: '' });
    this._pending?.resolve();
    this._send('status', this._status);
    const transport = this._transport;
    const tick = () => {
      if (this._transport !== transport || this.state.phase !== 'connected') return;
      // Software WebGL compilation and mobile tab scheduling can stall JS for tens of seconds.
      // An explicit close still takes effect immediately; stale flying models hide separately.
      if (Date.now() - this._lastReceive > 90000) { this._lost('The other pilot stopped responding.'); return; }
      this._send('ping', null);
      this._heartbeat = this._timer(tick, 3000);
    };
    this._heartbeat = this._timer(tick, 3000);
  }
  _lost(message) {
    message = ui(message);
    if (this.state.role === 'host' && this.state.mode === 'auto' && this._signalAvailable && this._peer && !this._peer.destroyed) {
      const transport = this._transport;
      this._transport = this._channel = null;
      this._clear(this._heartbeat); this._clear(this._pairTimer);
      try { transport?.close(); } catch { /* Already closed. */ }
      this._token = random(32); this._rx = this._tx = 0;
      this._stateChange({ phase: 'waiting', error: message });
    } else this._fail(message);
  }
  sendPose(pose) {
    const clean = poseCopy(pose);
    return !!clean && this.state.phase === 'connected' && this._send('pose', clean);
  }
  sendStatus(status) {
    if (typeof status !== 'string' || !STATUSES.has(status)) return false;
    this._status = status;
    return this.state.phase === 'connected' && this._send('status', status);
  }
}

export const wingNet = new WingNet();
