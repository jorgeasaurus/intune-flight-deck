// Sign-in and Microsoft Graph, called straight from the browser as the signed-in admin.
// Entra scopes and the admin's Intune role decide what is allowed; COMMAND_LEVEL only decides what this page offers.
const Graph = (() => {
  const cfg = window.DECK || {}, V1 = 'https://graph.microsoft.com/v1.0', DM = V1 + '/deviceManagement';
  const READ = ['DeviceManagementManagedDevices.Read.All', 'DeviceManagementConfiguration.Read.All', 'DeviceManagementApps.Read.All'];
  const WRITE = 'DeviceManagementManagedDevices.PrivilegedOperations.All';
  const SAFE = ['syncDevice', 'rebootNow', 'remoteLock', 'windowsDefenderScan'], HARD = ['retire', 'wipe'];
  const LEVEL = { actions: SAFE, destructive: [...SAFE, ...HARD] }[cfg.commands] || [];
  const FIELDS = 'id,deviceName,userDisplayName,userPrincipalName,operatingSystem,osVersion,complianceState,managedDeviceOwnerType,lastSyncDateTime,enrolledDateTime,model,manufacturer,serialNumber,isEncrypted,jailBroken,totalStorageSpaceInBytes,freeStorageSpaceInBytes,partnerReportedThreatState';
  let app = null, account = null, on = false;
  const scopes = () => on ? [...READ, WRITE] : READ;

  async function token() {
    try { return (await app.acquireTokenSilent({ scopes: scopes(), account, redirectUri: location.origin + '/blank.html' })).accessToken; }
    catch (e) {
      if (e instanceof msal.InteractionRequiredAuthError) { const x = Error('Your sign-in has expired. Sign in again.'); x.signIn = true; throw x; }
      throw e;
    }
  }
  async function call(url, method = 'GET', body) {
    for (let n = 0; ; n++) {
      const r = await fetch(url, { method, headers: { Authorization: 'Bearer ' + await token(), ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) });
      // A 429 means Graph did not run the request, so repeating it is safe for commands too.
      if (r.status === 429 && n < 4) { await new Promise(f => setTimeout(f, Math.min(60, Number(r.headers.get('Retry-After')) || 2 ** n) * 1000)); continue; }
      const j = r.status === 204 ? {} : await r.json().catch(() => ({}));
      if (r.ok) return j;
      throw Error(r.status === 403 ? 'Your account does not have the Intune permission for this.' : j.error?.message || `Graph returned ${r.status}`);
    }
  }
  async function all(url) {
    const out = [];
    while (url) {
      if (!url.startsWith('https://graph.microsoft.com/')) throw Error('Unexpected paging address');
      const p = await call(url); out.push(...p.value); url = p['@odata.nextLink'];
    }
    return out;
  }
  const kind = o => String(o['@odata.type'] || '').replace('#microsoft.graph.', '');

  const routes = {
    devices: async () => ({ items: await all(`${DM}/managedDevices?$select=${FIELDS}`) }),
    async policies() {
      const warnings = [], soft = (p, t) => p.catch(() => { warnings.push(t); return []; });
      const [comp, conf, cat] = await Promise.all([all(DM + '/deviceCompliancePolicies'), soft(all(DM + '/deviceConfigurations'), 'Configuration profiles could not be read'),
        soft(all('https://graph.microsoft.com/beta/deviceManagement/configurationPolicies'), 'Settings catalog (beta endpoint) could not be read')]);
      const items = [];
      for (let i = 0; i < comp.length; i += 5) items.push(...await Promise.all(comp.slice(i, i + 5).map(async p => {
        const o = await call(`${DM}/deviceCompliancePolicies/${p.id}/deviceStatusOverview`).catch(() => { warnings.push(`Status unavailable for ${p.displayName}`); return {}; });
        return { id: p.id, name: p.displayName, kind: 'Compliance', type: kind(p), modified: p.lastModifiedDateTime, ok: o.successCount, failed: o.failedCount, error: o.errorCount, pending: o.pendingCount };
      })));
      items.push(...conf.map(p => ({ id: p.id, name: p.displayName, kind: 'Configuration', type: kind(p), modified: p.lastModifiedDateTime })), ...cat.map(p => ({ id: p.id, name: p.name, kind: 'Settings catalog', type: p.platforms, modified: p.lastModifiedDateTime })));
      return { items, warnings };
    },
    apps: async () => ({ items: (await all(V1 + '/deviceAppManagement/mobileApps')).map(a => ({ id: a.id, name: a.displayName, publisher: a.publisher, type: kind(a), state: a.publishingState, modified: a.lastModifiedDateTime })) })
  };

  return {
    configured: !!cfg.clientId, offers: LEVEL.length > 0,
    async init() {
      if (!cfg.clientId || self !== top) return null; // Never sign in inside someone else's frame.
      app = new msal.PublicClientApplication({ auth: { clientId: cfg.clientId, authority: 'https://login.microsoftonline.com/' + cfg.tenantId, redirectUri: location.origin + '/', postLogoutRedirectUri: location.origin + '/' }, cache: { cacheLocation: 'sessionStorage' } });
      await app.initialize();
      const r = await app.handleRedirectPromise();
      account = r?.account || app.getAllAccounts()[0] || null;
      if (r?.state === 'commands' && r.scopes.some(s => s.endsWith(WRITE))) sessionStorage.setItem('commands', '1');
      on = !!account && LEVEL.length > 0 && sessionStorage.getItem('commands') === '1';
      return account && { account: account.username, tenant: account.tenantId, actions: on ? LEVEL : [] };
    },
    signIn: () => app.loginRedirect({ scopes: READ, prompt: 'select_account' }),
    enable: () => app.acquireTokenRedirect({ scopes: [...READ, WRITE], account, state: 'commands' }),
    disable() { sessionStorage.removeItem('commands'); on = false; },
    signOut() { sessionStorage.removeItem('commands'); return app.logoutRedirect({ account }); },
    load: name => routes[name](),
    // Which compliance settings fail on one device. Per-setting results can be missing from the list, so ask for them then.
    async reasons(id) {
      const base = `${DM}/managedDevices/${encodeURIComponent(id)}/deviceCompliancePolicyStates`, failing = s => /^(noncompliant|error|conflict)$/i.test(s.state), out = new Map();
      for (const p of (await all(base)).filter(failing)) {
        const list = p.settingStates?.length ? p.settingStates : await all(`${base}/${encodeURIComponent(p.id)}/settingStates`).catch(() => []);
        const bad = list.filter(failing).map(s => s.settingName || String(s.setting || '').split('.').pop().replace(/([a-z0-9])([A-Z])/g, '$1 $2'));
        for (const rule of bad.length ? bad : ['']) out.set(rule + '|' + p.displayName, { rule, policy: p.displayName }); // The same policy can be listed once per user.
      }
      return [...out.values()];
    },
    async act(id, action, confirm) {
      if (!on || !LEVEL.includes(action)) throw Error('Commands are not enabled');
      const url = `${DM}/managedDevices/${encodeURIComponent(id)}`;
      if (HARD.includes(action)) { // Compare with the live record, not the copy on screen.
        const d = await call(url + '?$select=id,deviceName,operatingSystem');
        if (confirm !== d.deviceName) throw Error('Device name does not match. Nothing was sent.');
        if (action === 'wipe' && /mac/i.test(d.operatingSystem)) throw Error('Wipe Macs from the Intune admin center.');
      }
      await call(`${url}/${action}`, 'POST', action === 'wipe' ? { keepEnrollmentData: false, keepUserData: false } : action === 'windowsDefenderScan' ? { quickScan: true } : undefined);
    }
  };
})();
