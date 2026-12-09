import {wingNet} from './wing-net.js';

const ROOM = /^[A-Z2-9]{8}$/;
const CANONICAL = 'https://rawcdn.githack.com/carsonlau131211/strata-flight-simulator/v1.2.0/index.html';

function chineseError(error) {
  const message = String(error || '');
  if (!message || /[\u3400-\u9fff]/.test(message)) return message;
  if (/different offer/.test(message)) return '回覆資料不屬於這份邀請。請朋友用目前的邀請重新產生回覆。';
  if (/complete WING1|decode|Invalid.*(offer|answer|manual)|oversized/.test(message)) return '配對資料無效或不完整。請完整複製 WING1 開頭的資料再貼上。';
  if (/before accepting/.test(message)) return '請先重新產生房主邀請，再交換新的回覆資料。';
  if (/expired|fresh.*offer/.test(message)) return '手動邀請已到期或中斷。請房主重新產生邀請，雙方交換新的資料。';
  if (/Room not found|Could not join this room/.test(message)) return '找不到房間。請確認房間碼正確，而且房主仍開啟頁面。';
  if (/already in use/.test(message)) return '房間碼已被使用，請重新建立房間。';
  if (/other pilot.*(disconnect|left)/.test(message)) return '朋友已離開或中斷連線。要再次一起飛，請重新配對。';
  if (/WebRTC|RTCPeerConnection/.test(message)) return '瀏覽器無法啟動 WebRTC。請改用支援的系統瀏覽器。';
  if (/server|signalling|Automatic/.test(message)) return '自動配對服務無法連線。請重試，或改用手動配對。';
  if (/timed out|timeout|handshake/i.test(message)) return '連線等候逾時。請確認朋友仍在線；網路可能阻擋 P2P，手動模式可改試自動配對。';
  if (/cancelled/.test(message)) return '連線已取消。';
  return '連線無法完成。請重新配對，並確認雙方瀏覽器與網路支援 P2P。';
}

export function roomFromLink(value) {
  const text = String(value || '').trim();
  if (ROOM.test(text.toUpperCase())) return text.toUpperCase();
  try {
    const url = new URL(text, location.href);
    const hash = new URLSearchParams(url.hash.slice(1));
    return (url.searchParams.get('room') || hash.get('room') || '').trim().toUpperCase();
  } catch { return ''; }
}

export function roomShareURL(code, href = location.href) {
  const url = new URL(href);
  const share = url.protocol === 'file:' ? new URL(CANONICAL) : url;
  share.searchParams.set('room', code);
  share.searchParams.delete('multiplayer');
  const hash = new URLSearchParams(share.hash.slice(1));
  if (hash.has('room') || hash.has('multiplayer')) {
    hash.delete('room'); hash.delete('multiplayer');
    share.hash = hash.toString();
  }
  return share.href;
}

export function initWingLobby({launch, pause, isActive = () => false}) {
  const $ = id => document.getElementById(id);
  const dialog = $('wing-lobby');
  if (!dialog) return;
  let task = false, sequence = 0, lastAction = null, localError = '', note = '';
  let snapshot = {...wingNet.state};
  const live = () => snapshot.phase !== 'idle';
  const guestAnswerReady = () => snapshot.phase === 'joining' && snapshot.mode === 'manual' && snapshot.role === 'guest' && !!$('wing-answer-out').value;
  const busy = () => task || snapshot.phase === 'opening' || (snapshot.phase === 'joining' && !guestAnswerReady());
  const validCode = () => ROOM.test(snapshot.code || '');
  const statusText = {
    idle: '尚未連線', opening: '正在建立房間…', waiting: '等待朋友連線',
    joining: '正在加入…', connected: '雙人已連線', error: '連線未成功'
  };
  function render() {
    const s = snapshot, connected = s.phase === 'connected';
    dialog.dataset.phase = s.phase;
    dialog.setAttribute('aria-busy', String(busy()));
    $('wing-status').textContent = s.phase === 'joining' && guestAnswerReady() ? '等待房主完成連線' : statusText[s.phase] || '尚未連線';
    $('wing-status-detail').textContent = s.phase === 'waiting'
      ? (s.mode === 'manual' ? '手動配對中；交換資料後，等候對方完成連線。' : '房間已開啟，請傳送邀請給一位朋友。')
      : connected ? '朋友已連上。兩人可各自開始自由飛行。暫停只影響自己的飛機。'
      : s.phase === 'idle' ? '兩人合作自由飛行，沒有對戰。按下連線按鈕才會使用網路。'
      : s.phase === 'error' ? '請重試，或改用下方的手動配對。' : '正在處理連線，請稍候。';
    if (guestAnswerReady()) $('wing-status-detail').textContent = '請把回覆資料傳回房主。等候期間也可先起飛。';
    $('wing-mode').textContent = s.mode === 'manual' ? '手動配對 · 同一 Wi-Fi／區域網路' : s.mode === 'auto' ? '房間碼 · 自動配對' : '尚未選擇配對方式';
    $('wing-role').textContent = s.role === 'host' ? '你是房主' : s.role === 'guest' ? '你是加入者' : '最多 2 人';
    $('wing-error').textContent = chineseError(localError || s.error);
    $('wing-error').hidden = !($('wing-error').textContent);
    $('wing-notice').textContent = note;
    $('wing-share').hidden = !(s.mode === 'auto' && validCode() && ['waiting', 'connected'].includes(s.phase));
    $('wing-room-code').value = validCode() ? s.code : '';
    $('wing-share-url').value = validCode() ? roomShareURL(s.code) : '';
    $('wing-host').disabled = busy() || (live() && s.phase !== 'error');
    $('wing-join').disabled = busy() || (live() && s.phase !== 'error');
    $('wing-manual-host').disabled = busy() || (live() && s.phase !== 'error');
    $('wing-manual-join').disabled = busy() || (live() && s.phase !== 'error');
    $('wing-manual-accept').disabled = busy() || s.mode !== 'manual' || s.role !== 'host' || connected || s.phase === 'idle';
    $('wing-leave').disabled = s.phase === 'idle' && !task;
    $('wing-disconnect').hidden = !connected;
    $('wing-retry').hidden = !(localError || s.phase === 'error') || !lastAction;
    $('wing-retry').disabled = busy();
    $('wing-launch').disabled = busy();
    $('wing-launch').textContent = connected ? '開始雙人自由飛行' : s.phase === 'waiting' || guestAnswerReady() ? '先起飛，繼續等候朋友' : '先開始自由飛行';
    $('wing-pause').hidden = !isActive();
    const indicator = $('wing-hangar-status');
    indicator.dataset.phase = s.phase;
    indicator.textContent = connected ? '雙人已連線 · 2 / 2' : s.phase === 'waiting' || guestAnswerReady() ? '等待朋友 · 1 / 2' : s.phase === 'error' ? '連線未成功' : busy() ? '連線處理中' : '尚未連線';
    $('wing-open').setAttribute('aria-label', `雙人連線：${indicator.textContent}`);
  }
  function resetManual() {
    for (const id of ['wing-offer-out', 'wing-answer-out', 'wing-offer-in', 'wing-answer-in']) $(id).value = '';
  }
  function leave() {
    sequence++; task = false; wingNet.leave(); snapshot = {...wingNet.state};
    localError = ''; note = '已離開房間。要再連線，請重新建立或加入。';
    resetManual(); render();
  }
  async function run(kind, action) {
    if (busy()) return;
    if (snapshot.phase === 'error') { wingNet.leave(); snapshot = {...wingNet.state}; }
    const ticket = ++sequence;
    task = true; localError = ''; note = ''; lastAction = {kind, action}; render();
    try { await action(ticket); }
    catch (e) { if (ticket === sequence) localError = String(e?.message || e || '連線失敗，請重試。'); }
    finally { if (ticket === sequence) { task = false; snapshot = {...wingNet.state}; render(); } }
  }
  async function copy(id) {
    const field = $(id);
    if (!field.value) { note = '請先產生配對資料。'; render(); return; }
    try {
      if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable');
      await navigator.clipboard.writeText(field.value);
      note = '已複製。請透過你使用的訊息工具傳給朋友。';
    } catch {
      field.focus(); field.select();
      note = '瀏覽器無法複製。已選取文字，請長按或使用 Ctrl / ⌘ + C 複製。';
    }
    render();
  }
  function open() {
    if (!dialog.open) dialog.showModal();
    render();
  }
  $('wing-open').addEventListener('click', open);
  $('wing-close').addEventListener('click', () => dialog.close());
  // Escape closes the window only; the room remains until explicitly left.
  dialog.addEventListener('cancel', () => { note = ''; });
  $('wing-host').addEventListener('click', () => run('host', async () => { resetManual(); await wingNet.host(); }));
  $('wing-join').addEventListener('click', () => {
    const code = roomFromLink($('wing-join-input').value);
    if (!ROOM.test(code)) { localError = '請輸入 8 位房間碼（A–Z、2–9），或含 room 的邀請網址。'; render(); $('wing-join-input').focus(); return; }
    $('wing-join-input').value = code;
    run('join', async () => { resetManual(); await wingNet.join(code); });
  });
  $('wing-join-input').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('wing-join').click(); } });
  $('wing-manual-host').addEventListener('click', () => run('manual-host', async ticket => {
    resetManual(); const offer = await wingNet.manualHost();
    if (ticket === sequence) { $('wing-offer-out').value = offer; note = '邀請資料已產生。傳給朋友，再貼上他回傳的回覆資料。'; }
  }));
  $('wing-manual-join').addEventListener('click', () => {
    const offer = $('wing-offer-in').value.trim();
    if (!offer) { localError = '請先貼上房主傳來的邀請資料。'; render(); $('wing-offer-in').focus(); return; }
    run('manual-join', async ticket => {
      $('wing-answer-out').value = ''; const answer = await wingNet.manualJoin(offer);
      if (ticket === sequence) { $('wing-answer-out').value = answer; note = '回覆資料已產生。傳回房主，等候他按「完成連線」。'; }
    });
  });
  $('wing-manual-accept').addEventListener('click', () => {
    const answer = $('wing-answer-in').value.trim();
    if (!answer) { localError = '請先貼上朋友回傳的回覆資料。'; render(); $('wing-answer-in').focus(); return; }
    run('manual-accept', () => wingNet.manualAccept(answer));
  });
  $('wing-retry').addEventListener('click', () => {
    if (!lastAction) return;
    // A timed-out accept has lost its RTCPeerConnection: create a fresh offer.
    if (lastAction.kind === 'manual-accept' && snapshot.phase === 'error') {
      $('wing-manual').open = true;
      $('wing-manual-host').click();
    } else run(lastAction.kind, lastAction.action);
  });
  $('wing-leave').addEventListener('click', leave);
  $('wing-disconnect').addEventListener('click', leave);
  $('wing-launch').addEventListener('click', () => { dialog.close(); launch(); });
  $('wing-pause').addEventListener('click', () => { dialog.close(); pause?.(); });
  dialog.querySelectorAll('[data-wing-copy]').forEach(button => button.addEventListener('click', () => copy(button.dataset.wingCopy)));
  wingNet.addEventListener('state', e => { snapshot = {...e.detail}; render(); });
  render();
  const url = new URL(location.href), hash = new URLSearchParams(url.hash.slice(1));
  const incoming = url.searchParams.has('room') || hash.has('room');
  if (incoming) {
    const code = roomFromLink(location.href);
    $('wing-join-input').value = code;
    if (!ROOM.test(code)) localError = '邀請網址中的房間碼無效。請向朋友索取新的邀請。';
    else note = '已填入邀請房間。按「加入房間」才會開始連線。';
  }
  if (incoming || url.searchParams.get('multiplayer') === '1' || hash.get('multiplayer') === '1') open();
  return {open, leave};
}
