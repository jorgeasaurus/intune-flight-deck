import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const GRAPH_SRC = readFileSync(new URL('../src/graph.js', import.meta.url), 'utf8');
const CID = '11111111-1111-1111-1111-111111111111';
const TID = '22222222-2222-2222-2222-222222222222';

function createStorage() {
  const map = new Map();
  return {
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: k => map.delete(k)
  };
}

class InteractionRequiredAuthError extends Error {
  constructor(msg = 'interaction_required') { super(msg); this.name = 'InteractionRequiredAuthError'; }
}

function loadGraph({
  deck = { clientId: CID, tenantId: TID, commands: 'destructive' },
  redirectResult = { account: { username: 'admin@example.com', tenantId: TID }, scopes: [] },
  accounts = [],
  acquireTokenSilent = async () => ({ accessToken: 'tok-1' }),
  fetchImpl = async () => new Response(JSON.stringify({ value: [] }), { status: 200 }),
  storage = createStorage()
} = {}) {
  const tokenCalls = [];
  const fetchCalls = [];
  const pca = {
    async initialize() {},
    async handleRedirectPromise() { return redirectResult; },
    getAllAccounts() { return accounts; },
    async acquireTokenSilent(req) { tokenCalls.push(req); return acquireTokenSilent(req); },
    async loginRedirect() {},
    async acquireTokenRedirect() {},
    async logoutRedirect() {}
  };
  const win = { DECK: deck };
  const sandbox = {
    window: win,
    self: win,
    top: win,
    location: { origin: 'https://deck.example.test' },
    sessionStorage: storage,
    URL,
    AbortController,
    AbortSignal,
    DOMException,
    setTimeout,
    clearTimeout,
    msal: {
      InteractionRequiredAuthError,
      PublicClientApplication: function () { return pca; }
    },
    fetch: async (url, init) => {
      fetchCalls.push({ url, init });
      return fetchImpl(url, init);
    }
  };
  const ctx = vm.createContext(sandbox);
  vm.runInContext(GRAPH_SRC + '\n;globalThis.__Graph = Graph;', ctx);
  return { Graph: ctx.__Graph, storage, tokenCalls, fetchCalls };
}

test('init() matches write scope case-insensitively and handles missing r.scopes safely', async () => {
  // Lowercase scope
  {
    const { Graph, storage } = loadGraph({
      redirectResult: {
        account: { username: 'admin@example.com', tenantId: TID },
        state: 'commands',
        scopes: ['devicemanagementmanageddevices.privilegedoperations.all']
      }
    });
    const s = await Graph.init();
    assert.equal(storage.getItem('commands'), '1');
    assert.ok(s.actions.includes('syncDevice'));
  }

  // URI-prefixed mixed-case scope
  {
    const { Graph, storage } = loadGraph({
      redirectResult: {
        account: { username: 'admin@example.com', tenantId: TID },
        state: 'commands',
        scopes: ['https://graph.microsoft.com/DeviceManagementManagedDevices.PrivilegedOperations.All']
      }
    });
    const s = await Graph.init();
    assert.equal(storage.getItem('commands'), '1');
    assert.ok(s.actions.includes('wipe'));
  }

  // Missing / undefined scopes must not throw
  {
    const { Graph, storage } = loadGraph({
      redirectResult: {
        account: { username: 'admin@example.com', tenantId: TID },
        state: 'commands',
        scopes: undefined
      }
    });
    const s = await Graph.init();
    assert.equal(storage.getItem('commands'), null);
    assert.deepEqual([...s.actions], []);
  }

  // Suffix-spoofed scope must not match
  {
    const { Graph, storage } = loadGraph({
      redirectResult: {
        account: { username: 'admin@example.com', tenantId: TID },
        state: 'commands',
        scopes: ['NotDeviceManagementManagedDevices.PrivilegedOperations.All']
      }
    });
    const s = await Graph.init();
    assert.equal(storage.getItem('commands'), null);
    assert.deepEqual([...s.actions], []);
  }
});

test('HTTP 401 refreshes token with forceRefresh and retries once', async () => {
  let attempt = 0;
  const { Graph, tokenCalls } = loadGraph({
    acquireTokenSilent: async req => ({ accessToken: req.forceRefresh ? 'fresh-tok' : 'stale-tok' }),
    fetchImpl: async (_url, init) => {
      attempt++;
      if (attempt === 1) {
        assert.equal(init.headers.Authorization, 'Bearer stale-tok');
        return new Response(JSON.stringify({ error: { message: 'InvalidAuthenticationToken' } }), { status: 401 });
      }
      assert.equal(init.headers.Authorization, 'Bearer fresh-tok');
      return new Response(JSON.stringify({ value: [{ id: 'd1' }] }), { status: 200 });
    }
  });
  await Graph.init();
  const res = await Graph.load('devices');
  assert.deepEqual(JSON.parse(JSON.stringify(res.items)), [{ id: 'd1' }]);
  assert.equal(tokenCalls.length, 2);
  assert.equal(tokenCalls[0].forceRefresh, undefined);
  assert.equal(tokenCalls[1].forceRefresh, true);
});

test('HTTP 401 after forceRefresh sets err.signIn = true', async () => {
  const { Graph } = loadGraph({
    fetchImpl: async () => new Response(JSON.stringify({ error: { message: 'Unauthorized' } }), { status: 401 })
  });
  await Graph.init();
  await assert.rejects(
    () => Graph.load('devices'),
    err => err.signIn === true && /sign in again/i.test(err.message)
  );
});

test('HTTP 401 with InteractionRequiredAuthError during forceRefresh sets err.signIn = true', async () => {
  const { Graph } = loadGraph({
    acquireTokenSilent: async req => {
      if (req.forceRefresh) throw new InteractionRequiredAuthError('consent required');
      return { accessToken: 'stale-tok' };
    },
    fetchImpl: async () => new Response('{}', { status: 401 })
  });
  await Graph.init();
  await assert.rejects(
    () => Graph.load('devices'),
    err => err.signIn === true
  );
});

test('fetch receives an AbortSignal timeout and reports timeout errors cleanly', async () => {
  const { Graph, fetchCalls } = loadGraph({
    fetchImpl: (_url, init) => new Promise((_resolve, reject) => {
      assert.ok(init.signal instanceof AbortSignal);
      const keepAlive = setTimeout(() => {}, 1000);
      init.signal.addEventListener('abort', () => { clearTimeout(keepAlive); reject(init.signal.reason); }, { once: true });
    })
  });
  await Graph.init();
  await assert.rejects(
    () => Graph.load('devices', { timeoutMs: 25 }),
    /timed out/i
  );
  assert.equal(fetchCalls.length, 1);
});

test('all() guards non-array p.value, enforces maxPages cap, and validates @odata.nextLink host', async () => {
  // Missing / non-array value does not throw TypeError
  {
    const { Graph } = loadGraph({
      fetchImpl: async () => new Response(JSON.stringify({ '@odata.context': 'ok' }), { status: 200 })
    });
    await Graph.init();
    const res = await Graph.load('devices');
    assert.deepEqual([...res.items], []);
  }

  // Max pages cap stops infinite pagination
  {
    let n = 0;
    const { Graph } = loadGraph({
      fetchImpl: async () => new Response(JSON.stringify({
        value: [{ id: `d${++n}` }],
        '@odata.nextLink': `https://graph.microsoft.com/v1.0/deviceManagement/managedDevices?page=${n + 1}`
      }), { status: 200 })
    });
    await Graph.init();
    await assert.rejects(
      () => Graph.load('devices', { maxPages: 3 }),
      /Stopped paging after 3 pages/
    );
    assert.equal(n, 3);
  }

  // Rejects spoofed nextLink host with userinfo
  {
    const { Graph } = loadGraph({
      fetchImpl: async () => new Response(JSON.stringify({
        value: [{ id: 'd1' }],
        '@odata.nextLink': 'https://graph.microsoft.com@evil.example/v1.0/leak'
      }), { status: 200 })
    });
    await Graph.init();
    await assert.rejects(
      () => Graph.load('devices'),
      /Unexpected paging address/
    );
  }
});

test('overlapping Graph.load() aborts the earlier in-flight request', async () => {
  const signals = [];
  let resolvers = [];
  const { Graph } = loadGraph({
    fetchImpl: (_url, init) => new Promise((resolve, reject) => {
      signals.push(init.signal);
      init.signal.addEventListener('abort', () => reject(init.signal.reason || new DOMException('Aborted', 'AbortError')), { once: true });
      resolvers.push(resolve);
    })
  });
  await Graph.init();
  const first = Graph.load('devices');
  const firstRejected = assert.rejects(() => first, e => e.name === 'AbortError');
  await new Promise(r => setTimeout(r, 10));
  const second = Graph.load('devices');
  await new Promise(r => setTimeout(r, 10));

  assert.equal(signals.length, 2);
  assert.equal(signals[0].aborted, true);
  assert.equal(signals[1].aborted, false);

  resolvers[1](new Response(JSON.stringify({ value: [{ id: 'fresh' }] }), { status: 200 }));
  await firstRejected;
  const res = await second;
  assert.deepEqual(JSON.parse(JSON.stringify(res.items)), [{ id: 'fresh' }]);
});

test('policies() URL-encodes policy IDs in deviceStatusOverview path', async () => {
  const urls = [];
  const { Graph } = loadGraph({
    fetchImpl: async url => {
      urls.push(url);
      if (url.endsWith('/deviceCompliancePolicies')) {
        return new Response(JSON.stringify({ value: [{ id: 'pol/1?x=2#frag', displayName: 'Baseline' }] }), { status: 200 });
      }
      if (url.includes('/deviceStatusOverview')) {
        return new Response(JSON.stringify({ successCount: 2, failedCount: 0, errorCount: 0, pendingCount: 0 }), { status: 200 });
      }
      return new Response(JSON.stringify({ value: [] }), { status: 200 });
    }
  });
  await Graph.init();
  const res = await Graph.load('policies');
  assert.equal(res.items.length, 1);
  assert.ok(urls.some(u => u.includes('/deviceCompliancePolicies/pol%2F1%3Fx%3D2%23frag/deviceStatusOverview')));
});

test('act() forwards caller AbortSignal to abort in-flight requests', async () => {
  const { Graph } = loadGraph({
    redirectResult: {
      account: { username: 'admin@example.com', tenantId: TID },
      state: 'commands',
      scopes: ['DeviceManagementManagedDevices.PrivilegedOperations.All']
    },
    fetchImpl: (_url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(init.signal.reason || new DOMException('Aborted', 'AbortError')), { once: true });
    })
  });
  await Graph.init();
  const ac = new AbortController();
  const pending = Graph.act('d1', 'syncDevice', undefined, { signal: ac.signal });
  setTimeout(() => ac.abort(), 15);
  await assert.rejects(() => pending, e => e.name === 'AbortError');
});

test('repeated HTTP 429 with Retry-After stops after 4 retries', async () => {
  let attempts = 0;
  const { Graph } = loadGraph({
    fetchImpl: async () => {
      attempts++;
      return new Response(JSON.stringify({ error: { message: 'Too Many Requests' } }), {
        status: 429,
        headers: { 'Retry-After': '0.005' }
      });
    }
  });
  await Graph.init();
  await assert.rejects(
    () => Graph.load('devices'),
    /Too Many Requests/
  );
  assert.equal(attempts, 5);
});
