import assert from 'node:assert/strict';
import http from 'node:http';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';

// Run: node wing-net-test.mjs
// No game files or generated build files are changed. Tests run separate pages,
// with two real native peer connections, not mocks or BroadcastChannel pairing.
const bundle = await build({ entryPoints: ['src/wing-net.js'], bundle: true,
  write: false, format: 'esm', platform: 'browser' });
const server = http.createServer((req, res) => {
  if (req.url === '/net.js') {
    res.writeHead(200, { 'Content-Type': 'text/javascript' });
    res.end(bundle.outputFiles[0].text);
  } else {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<!doctype html><title>Isolated wing-net test</title>');
  }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
  headless: true, args: ['--no-sandbox'] });
const contexts = [];
async function page() {
  const context = await browser.newContext(); contexts.push(context);
  const p = await context.newPage();
  const outside = [];
  const sockets = [];
  p.on('websocket', socket => {
    const entry = { url: socket.url(), received: [], errors: [] }; sockets.push(entry);
    socket.on('framereceived', frame => entry.received.push(String(frame.payload).slice(0, 500)));
    socket.on('socketerror', error => entry.errors.push(error));
  });
  p.on('request', request => { if (!request.url().startsWith(base)) outside.push(request.url()); });
  await p.addInitScript(() => {
    window.testPCs = [];
    const RTC = window.RTCPeerConnection;
    window.RTCPeerConnection = new Proxy(RTC, { construct(target, args) {
      const pc = new target(...args); window.testPCs.push(pc); return pc;
    } });
  });
  await p.goto(base);
  await p.evaluate(async () => {
    window.net = (await import('/net.js')).wingNet;
    window.events = { state: [], pose: [], status: [] };
    for (const type of Object.keys(window.events)) net.addEventListener(type, e => events[type].push(e.detail));
  });
  return { p, outside, sockets };
}
try {
  const a = await page(), b = await page();
  await a.p.waitForTimeout(300);
  assert.equal(await a.p.evaluate(() => testPCs.length), 0, 'Import must not instantiate WebRTC');
  assert.equal(await a.p.evaluate(() => net.state.phase), 'idle');
  assert.deepEqual(a.outside, []);
  console.log('PASS: idle import has no peer connections or external requests');

  const offer = await a.p.evaluate(() => net.manualHost());
  assert.match(offer, /^WING1\./);
  assert.match(await a.p.evaluate(() => net.state.code), /^[A-Z2-9]{8}$/);
  assert.equal(await a.p.evaluate(() => net.state.phase), 'waiting');
  const answer = await b.p.evaluate(offer => net.manualJoin(offer), offer);
  assert.match(answer, /^WING1\./);
  await a.p.evaluate(answer => net.manualAccept(answer), answer);
  await b.p.waitForFunction(() => net.state.phase === 'connected');
  assert.equal(await a.p.evaluate(() => testPCs.length), 1);
  assert.equal(await b.p.evaluate(() => testPCs.length), 1);
  assert.equal(await a.p.evaluate(() => testPCs[0].connectionState), 'connected');
  assert.equal(await b.p.evaluate(() => testPCs[0].connectionState), 'connected');
  assert.deepEqual(a.outside, []); assert.deepEqual(b.outside, []);
  console.log('PASS: two actual native RTCPeerConnections connect via complete manual offer/answer without outside requests');

  const pose = { id: 'b738', p: [123, 456, -789], q: [0, 0, 0, 1], gear: true, aug: 0.7 };
  assert.equal(await a.p.evaluate(pose => net.sendPose(pose), pose), true);
  await b.p.waitForFunction(() => events.pose.length === 1);
  assert.deepEqual(await b.p.evaluate(() => events.pose[0]), pose);
  await b.p.evaluate(() => net.sendStatus('paused'));
  await a.p.waitForFunction(() => events.status.includes('paused'));
  assert.equal(await a.p.evaluate(() => net.sendPose({ id: 'b737', p: [0, 0, 0], q: [0, 0, 0, 1], gear: true, aug: 0 })), false);
  assert.equal(await a.p.evaluate(() => net.sendStatus('invalid')), false);
  console.log('PASS: bidirectional pose/status, actual b738 ID and local coordinates');

  // Inject malformed wire messages through the real encrypted SCTP data channel.
  await a.p.evaluate(() => {
    const base = { v: 1, t: 'pose', room: net.state.code, token: net._token, seq: net._tx + 1,
      body: { id: 'c172', p: [0, 0, 0], q: [0, 0, 0, 1], gear: true, aug: 0 } };
    const send = m => net._channel.send(JSON.stringify(m));
    send({ ...base, room: 'ZZZZZZZZ' });
    send({ ...base, token: 'WRONG' });
    send({ ...base, seq: 0 });
    send({ ...base, seq: '8' });
    send({ ...base, body: { ...base.body, p: [null, 0, 0] } });
    send({ ...base, body: { ...base.body, q: [0, 0, 0, 0] } });
    send({ ...base, body: { ...base.body, aug: -1 } });
    send({ ...base, body: { ...base.body, extra: true } });
    send({ ...base, t: 'unknown' });
    net._channel.send('{bad json'); net._channel.send('x'.repeat(3000));
    net.sendPose(base.body);
    send({ ...base, seq: net._tx }); // replay of just-sent sequence
  });
  await b.p.waitForFunction(() => events.pose.length === 2);
  await b.p.waitForTimeout(200);
  assert.equal(await b.p.evaluate(() => events.pose.length), 2);
  console.log('PASS: strict wire schemas, finite numeric values, room/session binding, oversize and replay rejection');

  // Let both heartbeat timers run; peer activity must keep the connection alive.
  await a.p.waitForTimeout(3500);
  assert.equal(await a.p.evaluate(() => net.state.phase), 'connected');
  await b.p.evaluate(() => net.leave());
  await a.p.waitForFunction(() => net.state.phase === 'error');
  assert.equal(await b.p.evaluate(() => net.state.phase), 'idle');
  assert.equal(await a.p.evaluate(() => testPCs[0].connectionState), 'closed');
  console.log('PASS: heartbeat and disconnect cleanup; manual host requires a fresh invite');

  const fresh = await a.p.evaluate(() => net.manualHost());
  await assert.rejects(a.p.evaluate(answer => net.manualAccept(answer), answer), /另一份邀請/);
  assert.equal(await a.p.evaluate(() => net.state.phase), 'waiting');
  assert.ok(fresh !== offer);
  await a.p.evaluate(() => net.leave());
  const cancelled = await a.p.evaluate(async () => {
    const work = net.manualHost(); net.leave();
    try { await work; return 'unexpected success'; } catch (e) { return e.name; }
  });
  assert.equal(cancelled, 'AbortError');
  assert.equal(await a.p.evaluate(() => net.state.phase), 'idle');
  console.log('PASS: stale-answer binding, manual-operation cancellation, fresh-room lifecycle');

  // Optional live-cloud integration, not run by default because availability and
  // firewall/TURN access depend on the environment. Still two isolated browsers.
  if (process.env.WING_TEST_CLOUD === '1') {
    const code = await a.p.evaluate(() => net.host());
    try {
      await b.p.evaluate(code => net.join(code.slice(0, 4).toLowerCase() + '-' + code.slice(4).toLowerCase()), code);
    } catch (error) {
      for (const [name, entry] of [['host', a], ['guest', b]]) {
        console.error(name, 'WebSockets', entry.sockets);
        console.error(name, await entry.p.evaluate(() => ({ state: net.state,
          events: events.state, peer: net._peer?.id, signal: net._signalAvailable,
          transport: { label: net._transport?.label, metadata: net._transport?.metadata,
            open: net._transport?.open, channel: net._channel?.readyState },
          pcs: testPCs.map(pc => ({ connection: pc.connectionState, ice: pc.iceConnectionState,
            gathering: pc.iceGatheringState, signalling: pc.signalingState,
            local: !!pc.localDescription, remote: !!pc.remoteDescription })) })));
      }
      throw error;
    }
    await a.p.waitForFunction(() => net.state.phase === 'connected');
    const c = await page();
    await assert.rejects(c.p.evaluate(code => net.join(code), code));
    assert.equal(await a.p.evaluate(() => net.state.phase), 'connected');
    await b.p.evaluate(() => net.leave());
    await a.p.waitForFunction(() => net.state.phase === 'waiting');
    assert.equal(await a.p.evaluate(() => net.state.code), code);
    await b.p.evaluate(code => net.join(code), code);
    await a.p.waitForFunction(() => net.state.phase === 'connected');
    console.log('PASS: live official-cloud room, case/hyphen code input, one guest, host invite reuse');
  }
  await a.p.evaluate(() => net.leave()); await b.p.evaluate(() => net.leave());
  console.log('All wing-net tests passed.');
} finally {
  for (const context of contexts) await context.close();
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
