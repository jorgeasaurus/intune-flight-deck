// Browser test: real page, real MSAL, real CSP. Microsoft login and Graph are faked. Run: npm run test:e2e
const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), path = require('path'), { execSync } = require('child_process');
const root = path.join(__dirname, '..'), out = process.env.SHOTS, cid = '11111111-1111-1111-1111-111111111111', tid = '22222222-2222-2222-2222-222222222222';
const heads = Object.fromEntries(JSON.parse(fs.readFileSync(root + '/vercel.json')).headers[0].headers.map(h => [h.key, h.value]));
const types = { html: 'text/html', js: 'text/javascript', css: 'text/css', woff2: 'font/woff2' };
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
let bad = 0; const check = (n, ok) => { if (!ok) bad++; console.log(ok ? 'PASS ' : 'FAIL ', n); };
const build = env => execSync('node build.mjs', { cwd: root, env: { ...process.env, ...env } });
(async () => {
  const srv = http.createServer((q, r) => { const f = root + '/dist' + (q.url.split('?')[0] === '/' ? '/index.html' : q.url.split('?')[0]); if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { ...heads, 'content-type': types[f.split('.').pop()] || 'text/plain' }); r.end(fs.readFileSync(f)); }).listen(0, 'localhost');
  await new Promise(r => srv.once('listening', r)); const base = `http://localhost:${srv.address().port}/`;
  const b = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : undefined), errs = [];
  const fresh = async () => {
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } }), posts = []; let nonce, asked = '', throttled = 0;
    await ctx.route('https://login.microsoftonline.com/**', async r => {
      const u = new URL(r.request().url());
      if (u.pathname.includes('/authorize')) { nonce = u.searchParams.get('nonce'); asked = u.searchParams.get('scope'); return r.fulfill({ status: 302, headers: { location: `${u.searchParams.get('redirect_uri')}#code=abc&client_info=${b64({ uid: 'u', utid: tid })}&state=${encodeURIComponent(u.searchParams.get('state'))}` } }); }
      const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
      if (u.pathname.endsWith('/token')) { const now = Math.floor(Date.now() / 1000); return r.fulfill({ headers: cors, json: { token_type: 'Bearer', expires_in: 3600, scope: asked, access_token: 'fake', refresh_token: 'r', client_info: b64({ uid: 'u', utid: tid }), id_token: `${b64({ alg: 'none' })}.${b64({ aud: cid, iss: `https://login.microsoftonline.com/${tid}/v2.0`, tid, oid: 'u', sub: 's', preferred_username: 'admin@example.com', name: 'Admin', nonce, iat: now, exp: now + 3600 })}.x` } }); }
      const a = `https://login.microsoftonline.com/${tid}`;
      return r.fulfill({ headers: cors, json: { authorization_endpoint: a + '/oauth2/v2.0/authorize', token_endpoint: a + '/oauth2/v2.0/token', end_session_endpoint: a + '/logout', issuer: a + '/v2.0', jwks_uri: a + '/keys', tenant_discovery_endpoint: a + '/v2.0/.well-known/openid-configuration', metadata: [] } });
    });
    const dev = (n, os) => ({ id: 'd' + n, deviceName: 'PC-' + n, userDisplayName: '<img src=x>', operatingSystem: os, osVersion: '10.0.26100.1', complianceState: 'noncompliant', isEncrypted: false, lastSyncDateTime: new Date(Date.now() - n * 36e5).toISOString(), totalStorageSpaceInBytes: 256e9, freeStorageSpaceInBytes: 9e9, model: 'Latitude' });
    await ctx.route('https://graph.microsoft.com/**', r => {
      const q = r.request(), u = q.url(), cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-expose-headers': '*' };
      if (q.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
      if (q.headers().authorization !== 'Bearer fake') return r.fulfill({ status: 401, headers: cors, json: {} });
      if (q.method() === 'POST') { posts.push([u.split('managedDevices/')[1], q.postData()]); return r.fulfill({ status: 204, headers: cors }); }
      if (u.includes('page2')) return r.fulfill({ headers: cors, json: { value: [dev(3, 'macOS')] } });
      if (/settingStates/.test(u)) return r.fulfill({ headers: cors, json: { value: [{ setting: 'Windows10CompliancePolicy.SecureBootEnabled', state: 'nonCompliant' }, { settingName: 'Firewall', state: 'compliant' }] } });
      if (/d2\/deviceCompliancePolicyStates/.test(u)) return r.fulfill({ status: 403, headers: cors, json: {} });
      if (/deviceCompliancePolicyStates/.test(u)) return r.fulfill({ headers: cors, json: { value: [{ id: 'p1', displayName: 'Base <img src=x>', state: 'nonCompliant', settingStates: [{ settingName: 'BitLocker', state: 'nonCompliant' }] }, { id: 'p1u', displayName: 'Base <img src=x>', state: 'nonCompliant', settingStates: [{ settingName: 'BitLocker', state: 'nonCompliant' }] }, { id: 'p2', displayName: 'Boot', state: 'nonCompliant' }, { id: 'p3', displayName: 'Fine', state: 'compliant' }] } });
      if (/managedDevices\/d1/.test(u)) return r.fulfill({ headers: cors, json: dev(1, 'Windows') });
      if (/managedDevices\?/.test(u)) { if (!throttled++) return r.fulfill({ status: 429, headers: { ...cors, 'retry-after': '1' }, json: {} }); return r.fulfill({ headers: cors, json: { value: [dev(1, 'Windows'), dev(2, 'Windows')], '@odata.nextLink': 'https://graph.microsoft.com/v1.0/page2' } }); }
      if (u.includes('deviceStatusOverview')) return r.fulfill({ headers: cors, json: { successCount: 4, failedCount: 1, errorCount: 0, pendingCount: 0 } });
      if (u.includes('beta/')) return r.fulfill({ status: 403, headers: cors, json: {} });
      return r.fulfill({ headers: cors, json: { value: [{ id: 'x', displayName: 'Item one', publisher: 'Contoso', '@odata.type': '#microsoft.graph.win32LobApp', lastModifiedDateTime: new Date().toISOString() }] } });
    });
    const p = await ctx.newPage(); p.on('pageerror', e => errs.push(e.message)); p.on('console', m => /Content Security Policy/.test(m.text()) && errs.push(m.text()));
    return { p, posts, asked: () => asked };
  };
  const txt = (p, s) => p.textContent(s);

  build({ ENTRA_CLIENT_ID: '', ENTRA_TENANT_ID: '' });
  { const { p } = await fresh(); await p.goto(base); await p.waitForTimeout(700); if (out) await p.screenshot({ path: out + '/web-demo.png' }); check('unconfigured shows the demo and the setup link', await txt(p, '#mode') === 'Demo' && await p.isVisible('#setup') && await p.isHidden('#in')); await p.click('#setup'); check('setup page names this URL', (await txt(p, '#cmd')).includes(base.slice(0, -1))); if (out) await p.screenshot({ path: out + '/web-setup.png' }); }

  build({ ENTRA_CLIENT_ID: cid, ENTRA_TENANT_ID: tid, COMMAND_LEVEL: 'none' });
  { const t = await fresh(), p = t.p; await p.goto(base); await p.click('#in'); await p.waitForFunction(() => /^3 devices/.test(document.querySelector('#count').textContent), null, { timeout: 15000 });
    check('sign-in, throttling retry and paging', await txt(p, '#who') === 'admin@example.com'); check('read-only, no write scope asked', await txt(p, '#mode') === 'Read only' && !t.asked().includes('Privileged')); check('read-only hides Enable commands', await p.isHidden('#arm') && await p.isDisabled('[data-a=syncDevice]'));
    check('page cannot be talked into a command', await p.evaluate(() => Graph.act('d1', 'syncDevice').then(() => false, () => true)) && !t.posts.length);
    const pick = async id => { await p.evaluate(id => { document.querySelector('[data-v=devices]').click(); document.querySelector(`tr[data-id=${id}]`).click(); }, id); await p.waitForTimeout(700); return txt(p, '#dev-alert'); };
    const d1 = await pick('d1'); check('failing settings named, inline and fetched, no duplicates', d1.split('BitLocker').length === 2 && /Secure Boot Enabled Boot/.test(d1) && !/Fine|Firewall/.test(d1));
    check('unreadable settings are reported', /Could not read/.test(await pick('d2')));
    await p.keyboard.press('3'); check('policies load, beta failure shown', /Item one/.test(await txt(p, '#policies')) && /beta/.test(await txt(p, '#policies'))); check('names are escaped', !await p.locator('img').count()); }

  build({ ENTRA_CLIENT_ID: cid, ENTRA_TENANT_ID: tid, COMMAND_LEVEL: 'destructive' });
  { const t = await fresh(), p = t.p; await p.goto(base); await p.click('#in'); await p.waitForFunction(() => /^3 devices/.test(document.querySelector('#count').textContent), null, { timeout: 15000 });
    check('commands stay off until enabled', await p.isDisabled('[data-a=syncDevice]') && !t.asked().includes('Privileged'));
    await p.click('#arm'); await p.waitForFunction(() => document.querySelector('#mode').textContent === 'Commands on' && /^3 devices/.test(document.querySelector('#count').textContent), null, { timeout: 15000 }); check('write scope asked only then', t.asked().includes('Privileged'));
    await p.evaluate(() => { document.querySelector('[data-v=devices]').click(); document.querySelector('tr[data-id=d1]').click(); });
    await p.click('[data-a=syncDevice]'); await p.waitForTimeout(300); check('sync sent', t.posts[0]?.[0] === 'd1/syncDevice');
    await p.click('[data-a=wipe]'); await p.fill('#dlg-i', 'pc-1'); check('wrong name keeps wipe locked', await p.isDisabled('#dlg-ok')); check('wrong name refused below the UI too', await p.evaluate(() => Graph.act('d1', 'wipe', 'pc-1').then(() => false, () => true)));
    await p.fill('#dlg-i', 'PC-1'); await p.click('#dlg-ok'); await p.waitForTimeout(400); check('wipe sent once with the right body', t.posts.length === 2 && /"keepUserData":false/.test(t.posts[1][1]));
    if (out) await p.screenshot({ path: out + '/web-live.png' }); }
  check('no script or CSP errors', !errs.length); if (errs.length) console.log(errs);
  await b.close(); srv.close(); build({ ENTRA_CLIENT_ID: '', ENTRA_TENANT_ID: '' }); process.exit(bad ? 1 : 0);
})();
