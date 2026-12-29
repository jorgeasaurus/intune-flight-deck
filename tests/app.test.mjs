import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const APP_SRC = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

function makeElement(id = '', tag = 'div') {
  const classes = new Set();
  const attrs = new Map();
  let html = '';
  let text = '';
  const el = {
    id,
    tagName: tag.toUpperCase(),
    hidden: false,
    disabled: false,
    open: false,
    value: '',
    dataset: {},
    style: {},
    clientWidth: 800,
    clientHeight: 600,
    offsetTop: 0,
    offsetLeft: 0,
    offsetWidth: 100,
    offsetHeight: 20,
    children: [],
    firstElementChild: { textContent: '' },
    classList: {
      toggle(name, force) {
        if (force === undefined) { classes.has(name) ? classes.delete(name) : classes.add(name); }
        else if (force) classes.add(name);
        else classes.delete(name);
      },
      contains: name => classes.has(name)
    },
    get className() { return [...classes].join(' '); },
    set className(v) { classes.clear(); for (const c of String(v || '').split(/\s+/).filter(Boolean)) classes.add(c); },
    get innerHTML() { return html; },
    set innerHTML(v) { html = String(v); },
    get textContent() { return text; },
    set textContent(v) { text = String(v); },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    removeAttribute(k) { attrs.delete(k); },
    getAttribute(k) { return attrs.get(k) ?? null; },
    addEventListener() {},
    setPointerCapture() {},
    focus() {},
    showModal() { this.open = true; },
    close() { this.open = false; },
    matches: () => false,
    closest: () => null
  };
  return el;
}

function parseButtons(html) {
  const buttons = [];
  const re = /<button([^>]*)>([\s\S]*?)<\/button>/g;
  let m;
  while ((m = re.exec(html))) {
    const attrStr = m[1];
    const dataA = /data-a="([^"]+)"/.exec(attrStr)?.[1] || '';
    const disabled = /\bdisabled\b/.test(attrStr);
    const title = /title="([^"]*)"/.exec(attrStr)?.[1] || '';
    const cls = /class="([^"]*)"/.exec(attrStr)?.[1] || '';
    buttons.push({ dataA, disabled, title, cls, text: m[2] });
  }
  return buttons;
}

function makeButtonTarget(btn) {
  const node = {
    dataset: { a: btn.dataA },
    disabled: btn.disabled,
    closest: sel => (sel === 'button' ? node : null)
  };
  return node;
}

async function bootApp({ devices = [], loadImpl, actImpl, actions = ['syncDevice', 'windowsDefenderScan', 'rebootNow', 'remoteLock', 'retire', 'wipe'], live = true } = {}) {
  const ids = [
    'nav', 'dev-nav', 'orbit', 'devices', 'policies', 'apps', 'log', 'view-title',
    'q', 'clear', 'count', 'ring', 'watch', 'dev-screen', 'dev-alert', 'dev-head',
    'dev-disk', 'dev-tags', 'dev-facts', 'cmd-target', 'cmds', 'ps-t', 'ps-copy',
    'dlg', 'dlg-bar', 'dlg-t', 'dlg-d', 'dlg-ok', 'dlg-l', 'dlg-i', 'dlg-f', 'dlg-no',
    'toast', 'who', 'mode', 'in', 'out', 'arm', 'setup', 'refresh', 'orbit-c', 'dev-c',
    'tip', 'clock'
  ];
  const els = new Map(ids.map(id => [id, makeElement(id)]));
  const $ = id => els.get(id);

  const Graph = {
    configured: true,
    offers: true,
    async init() {
      return live ? { account: 'admin@example.com', tenant: 't1', actions } : null;
    },
    async load(name, opts) {
      if (loadImpl) return loadImpl(name, opts);
      if (name === 'devices') return { items: devices };
      if (name === 'policies') return { items: [], warnings: [] };
      if (name === 'apps') return { items: [] };
    },
    async reasons() { return []; },
    async act(id, action, confirm, opts) {
      if (actImpl) return actImpl(id, action, confirm, opts);
    },
    signIn() {},
    signOut() {},
    enable() {},
    disable() {}
  };

  const sandbox = {
    document: {
      hidden: false,
      fonts: null,
      getElementById: id => els.get(id),
      querySelector: () => null
    },
    C: { ink: '#eaf3ef', dim: '#93aaa2', mint: '#a9d8bf', lime: '#e2f01c', amber: '#ff9b45', red: '#ff3b28' },
    orbit: { sel: null, rot: 0, held: false, set() {}, draw() {}, pick() { return null; } },
    hull: { yaw: 0, tip: 0, set() {}, draw() {} },
    calm: true,
    demoData: () => ({ devices, policies: { items: [], warnings: [] }, apps: { items: [] } }),
    demoReasons: () => [],
    Graph,
    ResizeObserver: class { observe() {} },
    matchMedia: () => ({ matches: false }),
    addEventListener() {},
    requestAnimationFrame() {},
    setInterval() { return 0; },
    clearInterval() {},
    setTimeout,
    clearTimeout,
    AbortController,
    AbortSignal,
    DOMException,
    navigator: { clipboard: { writeText: async () => {} } },
    location: { reload() {} }
  };

  const ctx = vm.createContext(sandbox);
  vm.runInContext(APP_SRC, ctx);
  // Let boot() microtasks finish
  await new Promise(r => setTimeout(r, 20));
  return { $, els, Graph };
}

const sampleDevice = (overrides = {}) => ({
  id: 'd1',
  deviceName: 'WS-01',
  userDisplayName: 'Alice',
  operatingSystem: 'Windows',
  osVersion: '10.0.26100.1',
  complianceState: 'compliant',
  managedDeviceOwnerType: 'company',
  lastSyncDateTime: new Date().toISOString(),
  enrolledDateTime: new Date().toISOString(),
  model: 'ThinkPad',
  serialNumber: 'SN1',
  isEncrypted: true,
  jailBroken: 'False',
  totalStorageSpaceInBytes: 256e9,
  freeStorageSpaceInBytes: 128e9,
  partnerReportedThreatState: 'secured',
  ...overrides
});

test('src/app.js no longer contains unused store helper', () => {
  assert.doesNotMatch(APP_SRC, /\bconst\s+store\s*=/);
});

test('drawDevice renders neutral Encryption unknown when isEncrypted is null/undefined', async () => {
  for (const val of [null, undefined]) {
    const { $ } = await bootApp({ devices: [sampleDevice({ id: 'd-null', isEncrypted: val })] });
    const html = $('dev-tags').innerHTML;
    assert.match(html, /<span class="">Encryption unknown<\/span>/);
    assert.doesNotMatch(html, /Not encrypted/);
    assert.doesNotMatch(html, /class="bad"/);
  }

  // Explicit false still renders red Not encrypted
  {
    const { $ } = await bootApp({ devices: [sampleDevice({ id: 'd-false', isEncrypted: false })] });
    assert.match($('dev-tags').innerHTML, /<span class="bad">Not encrypted<\/span>/);
  }

  // Explicit true renders neutral Encrypted
  {
    const { $ } = await bootApp({ devices: [sampleDevice({ id: 'd-true', isEncrypted: true })] });
    assert.match($('dev-tags').innerHTML, /<span class="">Encrypted<\/span>/);
  }
});

test('PowerShell commands escape single quotes in device IDs', async () => {
  const tricky = sampleDevice({ id: "dev'1;calc", deviceName: 'WS-QUOTE' });
  const { $ } = await bootApp({ devices: [tricky] });

  // Selecting via devices table click triggers select()
  const row = { dataset: { id: tricky.id }, closest: sel => (sel === 'tr[data-id]' ? row : null) };
  $('devices').onclick({ target: row });
  assert.match($('ps-t').textContent, /-ManagedDeviceId 'dev''1;calc'/);

  // Clicking syncDevice triggers actionPs()
  const syncBtn = parseButtons($('cmds').innerHTML).find(b => b.dataA === 'syncDevice');
  $('cmds').onclick({ target: makeButtonTarget(syncBtn) });
  await new Promise(r => setTimeout(r, 10));
  assert.match($('ps-t').textContent, /managedDevices\/dev''1%3Bcalc\/syncDevice'/);
});

test('in-flight guard blocks double-submit on Sync and Defender scan and disables buttons', async () => {
  const calls = [];
  let release;
  const { $ } = await bootApp({
    devices: [sampleDevice()],
    actImpl: (id, action) => new Promise(resolve => {
      calls.push([id, action]);
      release = resolve;
    })
  });

  const syncBtn = parseButtons($('cmds').innerHTML).find(b => b.dataA === 'syncDevice');
  assert.equal(syncBtn.disabled, false);

  // Fire two rapid clicks before the first resolves
  $('cmds').onclick({ target: makeButtonTarget(syncBtn) });
  $('cmds').onclick({ target: makeButtonTarget(syncBtn) });

  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], ['d1', 'syncDevice']);

  // All command buttons must be disabled while in flight and progress text shown
  const during = parseButtons($('cmds').innerHTML);
  assert.ok(during.every(b => b.disabled));
  assert.equal(during.find(b => b.dataA === 'syncDevice').text, 'Sync…');
  assert.match($('cmd-target').textContent, /Sending Sync to WS-01/);

  // Clicking Defender scan while Sync is in flight is ignored
  $('cmds').onclick({ target: makeButtonTarget({ dataA: 'windowsDefenderScan', disabled: false }) });
  assert.equal(calls.length, 1);

  release();
  await new Promise(r => setTimeout(r, 15));

  // Buttons re-enable after completion
  const after = parseButtons($('cmds').innerHTML);
  assert.equal(after.find(b => b.dataA === 'syncDevice').disabled, false);
  assert.equal(after.find(b => b.dataA === 'windowsDefenderScan').disabled, false);
});

test('bulk sync shows live progress, blocks re-entry, and supports cancellation', async () => {
  const devices = [
    sampleDevice({ id: 'd1', deviceName: 'WS-1' }),
    sampleDevice({ id: 'd2', deviceName: 'WS-2' }),
    sampleDevice({ id: 'd3', deviceName: 'WS-3' })
  ];
  const calls = [];
  const resolvers = [];
  const signals = [];

  const { $ } = await bootApp({
    devices,
    actImpl: (id, action, _confirm, opts) => new Promise((resolve, reject) => {
      calls.push([id, action]);
      signals.push(opts.signal);
      opts.signal.addEventListener('abort', () => reject(opts.signal.reason || new DOMException('Aborted', 'AbortError')), { once: true });
      resolvers.push(resolve);
    })
  });

  // Start bulk sync -> opens confirmation modal
  const bulkBtn = parseButtons($('cmds').innerHTML).find(b => b.dataA === 'bulk');
  $('cmds').onclick({ target: makeButtonTarget(bulkBtn) });
  assert.equal($('dlg').open, true);

  // Confirm modal
  $('dlg-f').onsubmit({ preventDefault() {} });
  await new Promise(r => setTimeout(r, 10));

  // First device is now in flight; bulk button is now enabled Cancel sync (0/3)
  assert.equal(calls.length, 1);
  let btns = parseButtons($('cmds').innerHTML);
  const cancelBtn0 = btns.find(b => b.dataA === 'cancel-bulk');
  assert.ok(cancelBtn0);
  assert.equal(cancelBtn0.disabled, false);
  assert.equal(cancelBtn0.text, 'Cancel sync (0/3)');
  assert.equal($('cmd-target').textContent, 'Syncing 0 of 3…');
  assert.ok(btns.filter(b => b.dataA !== 'cancel-bulk').every(b => b.disabled));

  // Finish device 1 -> device 2 starts, progress updates to (1/3)
  resolvers[0]();
  await new Promise(r => setTimeout(r, 10));
  assert.equal(calls.length, 2);
  btns = parseButtons($('cmds').innerHTML);
  const cancelBtn1 = btns.find(b => b.dataA === 'cancel-bulk');
  assert.equal(cancelBtn1.text, 'Cancel sync (1/3)');
  assert.equal($('cmd-target').textContent, 'Syncing 1 of 3…');

  // Cancel mid-run while device 2 is in flight
  $('cmds').onclick({ target: makeButtonTarget(cancelBtn1) });
  await new Promise(r => setTimeout(r, 15));

  assert.equal(signals[1].aborted, true);
  assert.equal(calls.length, 2); // device 3 was never sent
  assert.match($('toast').textContent, /Sync cancelled \(1 of 3 sent\)/);
  assert.equal(parseButtons($('cmds').innerHTML).find(b => b.dataA === 'bulk').disabled, false);
});

test('failed refresh preserves error toast and does not overwrite with Fleet reloaded', async () => {
  let shouldFail = false;
  const { $ } = await bootApp({
    devices: [sampleDevice()],
    loadImpl: async name => {
      if (shouldFail && name === 'devices') {
        const err = Error('Your sign-in has expired. Sign in again.');
        err.signIn = true;
        throw err;
      }
      return name === 'devices' ? { items: [sampleDevice()] } : { items: [], warnings: [] };
    }
  });

  // Trigger a failing refresh
  shouldFail = true;
  const refreshBtn = $('refresh');
  await refreshBtn.onclick({ currentTarget: refreshBtn });
  assert.equal(refreshBtn.disabled, false);
  assert.equal($('toast').textContent, 'Your sign-in has expired. Sign in again.');
  assert.equal($('toast').className, 'bad');
  assert.equal($('in').hidden, false);

  // Trigger a successful refresh
  shouldFail = false;
  await refreshBtn.onclick({ currentTarget: refreshBtn });
  assert.equal($('toast').textContent, 'Fleet reloaded');
  assert.equal($('toast').className, '');
});
