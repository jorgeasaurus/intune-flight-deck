// Sign-in and Microsoft Graph, called straight from the browser as the signed-in admin.
// Entra scopes and the admin's Intune role decide what is allowed; COMMAND_LEVEL only decides what this page offers.
const Graph = (() => {
  const cfg = window.DECK || {}, V1 = 'https://graph.microsoft.com/v1.0', DM = V1 + '/deviceManagement';
  const READ = ['DeviceManagementManagedDevices.Read.All', 'DeviceManagementConfiguration.Read.All', 'DeviceManagementApps.Read.All'];
  const WRITE = 'DeviceManagementManagedDevices.PrivilegedOperations.All';
  const SAFE = ['syncDevice', 'rebootNow', 'remoteLock', 'windowsDefenderScan'], HARD = ['retire', 'wipe'];
  const LEVEL = { actions: SAFE, destructive: [...SAFE, ...HARD] }[cfg.commands] || [];
  const FIELDS = 'id,deviceName,userDisplayName,userPrincipalName,operatingSystem,osVersion,complianceState,managedDeviceOwnerType,lastSyncDateTime,enrolledDateTime,model,manufacturer,serialNumber,isEncrypted,jailBroken,totalStorageSpaceInBytes,freeStorageSpaceInBytes,partnerReportedThreatState';
  const FETCH_TIMEOUT_MS = 30_000, MAX_PAGES = 100;
  let app = null, account = null, on = false;
  const loadControllers = new Map();
  const scopes = () => on ? [...READ, WRITE] : READ;
  const isAbortError = e => e?.name === 'AbortError' || e?.code === 'ABORT_ERR';
  const isTimeoutError = e => e?.name === 'TimeoutError';
  const abortError = signal => signal?.reason || new DOMException('Aborted', 'AbortError');
  const signInError = (msg = 'Your sign-in has expired. Sign in again.') => { const x = Error(msg); x.signIn = true; return x; };
  const hasScope = (list, target) => {
    const want = target.toLowerCase();
    return Array.isArray(list) && list.some(s => {
      if (typeof s !== 'string') return false;
      const v = s.toLowerCase();
      return v === want || v.endsWith('/' + want);
    });
  };
  const isGraphUrl = url => {
    if (typeof url !== 'string') return false;
    try {
      const u = new URL(url);
      return u.protocol === 'https:' && u.hostname === 'graph.microsoft.com' && !u.username && !u.password;
    } catch { return false; }
  };
  const combineSignals = signals => {
    const active = signals.filter(Boolean);
    if (!active.length) return undefined;
    if (active.length === 1) return active[0];
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.any === 'function') return AbortSignal.any(active);
    const ac = new AbortController();
    for (const s of active) {
      if (s.aborted) { ac.abort(s.reason); return ac.signal; }
      s.addEventListener('abort', () => ac.abort(s.reason), { once: true });
    }
    return ac.signal;
  };
  const makeSignal = (signal, ms = FETCH_TIMEOUT_MS) => {
    const t = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(ms) : null;
    return combineSignals([signal, t]);
  };
  const sleep = (ms, signal) => {
    if (!signal) return new Promise(f => setTimeout(f, ms));
    if (signal.aborted) return Promise.reject(abortError(signal));
    return new Promise((resolve, reject) => {
      const onAbort = () => { clearTimeout(id); reject(abortError(signal)); };
      const id = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve(); }, ms);
      signal.addEventListener('abort', onAbort, { once: true });
    });
  };

  async function token(forceRefresh = false) {
    try {
      const req = { scopes: scopes(), account, redirectUri: location.origin + '/blank.html' };
      if (forceRefresh) req.forceRefresh = true;
      return (await app.acquireTokenSilent(req)).accessToken;
    } catch (e) {
      if (typeof msal !== 'undefined' && msal.InteractionRequiredAuthError && e instanceof msal.InteractionRequiredAuthError) throw signInError();
      if (forceRefresh) throw signInError();
      throw e;
    }
  }
  async function call(url, method = 'GET', body, { signal, timeoutMs = FETCH_TIMEOUT_MS } = {}) {
    let throttles = 0, retried401 = false, forceNext = false;
    for (;;) {
      if (signal?.aborted) throw abortError(signal);
      const tok = await token(forceNext);
      forceNext = false;
      let r;
      try {
        r = await fetch(url, {
          method,
          signal: makeSignal(signal, timeoutMs),
          headers: { Authorization: 'Bearer ' + tok, ...(body && { 'Content-Type': 'application/json' }) },
          body: body && JSON.stringify(body)
        });
      } catch (e) {
        if (signal?.aborted) throw e;
        if (isTimeoutError(e)) throw Error('Microsoft Graph request timed out.');
        throw e;
      }
      if (r.status === 401) {
        if (!retried401) { retried401 = true; forceNext = true; continue; }
        throw signInError();
      }
      // A 429 means Graph did not run the request, so repeating it is safe for commands too.
      if (r.status === 429 && throttles < 4) {
        const attempt = throttles++;
        await sleep(Math.min(60, Number(r.headers.get('Retry-After')) || 2 ** attempt) * 1000, signal);
        continue;
      }
      const j = r.status === 204 ? {} : await r.json().catch(() => ({}));
      if (r.ok) return j;
      throw Error(r.status === 403 ? 'Your account does not have the Intune permission for this.' : j.error?.message || `Graph returned ${r.status}`);
    }
  }
  async function all(url, { signal, maxPages = MAX_PAGES, timeoutMs = FETCH_TIMEOUT_MS } = {}) {
    const out = [];
    let pages = 0;
    while (url) {
      if (signal?.aborted) throw abortError(signal);
      if (pages >= maxPages) throw Error(`Stopped paging after ${maxPages} pages.`);
      if (!isGraphUrl(url)) throw Error('Unexpected paging address');
      const p = await call(url, 'GET', undefined, { signal, timeoutMs });
      pages++;
      if (Array.isArray(p?.value)) out.push(...p.value);
      url = typeof p?.['@odata.nextLink'] === 'string' ? p['@odata.nextLink'] : '';
    }
    return out;
  }
  const kind = o => String(o['@odata.type'] || '').replace('#microsoft.graph.', '');

  const routes = {
    devices: async opts => ({ items: await all(`${DM}/managedDevices?$select=${FIELDS}`, opts) }),
    async policies(opts = {}) {
      const warnings = [], soft = (p, t) => p.catch(e => { if (isAbortError(e) || opts.signal?.aborted) throw e; warnings.push(t); return []; });
      const [comp, conf, cat] = await Promise.all([
        all(DM + '/deviceCompliancePolicies', opts),
        soft(all(DM + '/deviceConfigurations', opts), 'Configuration profiles could not be read'),
        soft(all('https://graph.microsoft.com/beta/deviceManagement/configurationPolicies', opts), 'Settings catalog (beta endpoint) could not be read')
      ]);
      const items = [];
      for (let i = 0; i < comp.length; i += 5) items.push(...await Promise.all(comp.slice(i, i + 5).map(async p => {
        const o = await call(`${DM}/deviceCompliancePolicies/${encodeURIComponent(p.id)}/deviceStatusOverview`, 'GET', undefined, opts).catch(e => {
          if (isAbortError(e) || opts.signal?.aborted) throw e;
          warnings.push(`Status unavailable for ${p.displayName}`);
          return {};
        });
        return { id: p.id, name: p.displayName, kind: 'Compliance', type: kind(p), modified: p.lastModifiedDateTime, ok: o.successCount, failed: o.failedCount, error: o.errorCount, pending: o.pendingCount };
      })));
      items.push(...conf.map(p => ({ id: p.id, name: p.displayName, kind: 'Configuration', type: kind(p), modified: p.lastModifiedDateTime })), ...cat.map(p => ({ id: p.id, name: p.name, kind: 'Settings catalog', type: p.platforms, modified: p.lastModifiedDateTime })));
      return { items, warnings };
    },
    apps: async opts => ({ items: (await all(V1 + '/deviceAppManagement/mobileApps', opts)).map(a => ({ id: a.id, name: a.displayName, publisher: a.publisher, type: kind(a), state: a.publishingState, modified: a.lastModifiedDateTime })) })
  };

  return {
    configured: !!cfg.clientId, offers: LEVEL.length > 0,
    async init() {
      if (!cfg.clientId || self !== top) return null; // Never sign in inside someone else's frame.
      app = new msal.PublicClientApplication({ auth: { clientId: cfg.clientId, authority: 'https://login.microsoftonline.com/' + cfg.tenantId, redirectUri: location.origin + '/', postLogoutRedirectUri: location.origin + '/' }, cache: { cacheLocation: 'sessionStorage' } });
      await app.initialize();
      const r = await app.handleRedirectPromise();
      account = r?.account || app.getAllAccounts()[0] || null;
      if (r?.state === 'commands' && hasScope(r.scopes, WRITE)) sessionStorage.setItem('commands', '1');
      on = !!account && LEVEL.length > 0 && sessionStorage.getItem('commands') === '1';
      return account && { account: account.username, tenant: account.tenantId, actions: on ? LEVEL : [] };
    },
    signIn: () => app.loginRedirect({ scopes: READ, prompt: 'select_account' }),
    enable: () => app.acquireTokenRedirect({ scopes: [...READ, WRITE], account, state: 'commands' }),
    disable() { sessionStorage.removeItem('commands'); on = false; },
    signOut() { sessionStorage.removeItem('commands'); return app.logoutRedirect({ account }); },
    async load(name, opts = {}) {
      const prev = loadControllers.get(name);
      if (prev) prev.abort();
      const ac = new AbortController();
      loadControllers.set(name, ac);
      const signal = combineSignals([ac.signal, opts.signal]);
      try {
        return await routes[name]({ ...opts, signal });
      } finally {
        if (loadControllers.get(name) === ac) loadControllers.delete(name);
      }
    },
    // Which compliance settings fail on one device. Per-setting results can be missing from the list, so ask for them then.
    async reasons(id, opts = {}) {
      const base = `${DM}/managedDevices/${encodeURIComponent(id)}/deviceCompliancePolicyStates`, failing = s => /^(noncompliant|error|conflict)$/i.test(s.state), out = new Map();
      for (const p of (await all(base, opts)).filter(failing)) {
        const list = p.settingStates?.length ? p.settingStates : await all(`${base}/${encodeURIComponent(p.id)}/settingStates`, opts).catch(e => { if (isAbortError(e) || opts.signal?.aborted) throw e; return []; });
        const bad = list.filter(failing).map(s => s.settingName || String(s.setting || '').split('.').pop().replace(/([a-z0-9])([A-Z])/g, '$1 $2'));
        for (const rule of bad.length ? bad : ['']) out.set(rule + '|' + p.displayName, { rule, policy: p.displayName }); // The same policy can be listed once per user.
      }
      return [...out.values()];
    },
    async act(id, action, confirm, opts = {}) {
      if (!on || !LEVEL.includes(action)) throw Error('Commands are not enabled');
      const url = `${DM}/managedDevices/${encodeURIComponent(id)}`;
      if (HARD.includes(action)) { // Compare with the live record, not the copy on screen.
        const d = await call(url + '?$select=id,deviceName,operatingSystem', 'GET', undefined, opts);
        if (confirm !== d.deviceName) throw Error('Device name does not match. Nothing was sent.');
        if (action === 'wipe' && /mac/i.test(d.operatingSystem)) throw Error('Wipe Macs from the Intune admin center.');
      }
      await call(`${url}/${action}`, 'POST', action === 'wipe' ? { keepEnrollmentData: false, keepUserData: false } : action === 'windowsDefenderScan' ? { quickScan: true } : undefined, opts);
    }
  };
})();
