{
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const psEsc = s => String(s ?? '').replace(/'/g, "''");
const isAbortError = e => e?.name === 'AbortError' || e?.code === 'ABORT_ERR';

/* ---------- State ---------- */
const S = { live: false, actions: [], devices: [], policies: null, apps: null, errors: {}, why: {}, view: 'orbit', f: '', p: '', q: '', sort: 'lastSyncDateTime', dir: 1, sel: null, log: [], rows: 150, ps: '', busy: null };
const PLAT = ['Windows', 'macOS', 'iOS / iPadOS', 'Android', 'Other'];
const platform = d => { const o = d.operatingSystem || ''; return /windows/i.test(o) ? PLAT[0] : /mac/i.test(o) ? PLAT[1] : /ios|ipad/i.test(o) ? PLAT[2] : /android/i.test(o) ? PLAT[3] : PLAT[4]; };
const PLAT_PS = { Windows: "'Windows'", macOS: "'mac'", 'iOS / iPadOS': "'iOS|iPad'", Android: "'Android'" };
const age = d => (Date.now() - Date.parse(d.lastSyncDateTime)) / 36e5;
const free = d => d.totalStorageSpaceInBytes > 0 ? d.freeStorageSpaceInBytes / d.totalStorageSpaceInBytes : null;
const BADTHREAT = ['mediumSeverity', 'highSeverity', 'compromised'];
const CHECKS = [
  { id: 'nc', name: 'Not compliant', c: C.red, t: d => ['noncompliant', 'conflict', 'error'].includes(d.complianceState), ps: "$_.ComplianceState -in 'noncompliant','conflict','error'" },
  { id: 'enc', name: 'Not encrypted', c: C.red, t: d => d.isEncrypted === false, ps: '-not $_.IsEncrypted' },
  { id: 'thr', name: 'Threat reported', c: C.red, t: d => BADTHREAT.includes(d.partnerReportedThreatState) || /^true$/i.test(d.jailBroken), ps: "($_.PartnerReportedThreatState -in 'mediumSeverity','highSeverity','compromised' -or $_.JailBroken -eq 'True')" },
  { id: 'old', name: 'No check-in for 30 days', c: C.amber, t: d => !(age(d) <= 720), ps: '$_.LastSyncDateTime -lt (Get-Date).AddDays(-30)' },
  { id: 'gr', name: 'In grace period', c: C.lime, t: d => d.complianceState === 'inGracePeriod', ps: "$_.ComplianceState -eq 'inGracePeriod'" },
  { id: 'dsk', name: 'Under 10% storage free', c: C.lime, t: d => { const f = free(d); return f !== null && f < .1; }, ps: '$_.TotalStorageSpaceInBytes -and $_.FreeStorageSpaceInBytes / $_.TotalStorageSpaceInBytes -lt 0.1' }
];
const ACTIONS = [
  { id: 'syncDevice', name: 'Sync', cls: 'go' }, { id: 'windowsDefenderScan', name: 'Defender scan', win: 1 },
  { id: 'rebootNow', name: 'Restart', ask: 'The device restarts. Unsaved work can be lost.' }, { id: 'remoteLock', name: 'Remote lock', mobile: 1, ask: 'The device locks and needs its passcode to open.' },
  { id: 'bulk', name: 'Sync all shown', cls: 'wide' },
  { id: 'retire', name: 'Retire', cls: 'dng', ask: 'Removes company data and unenrols the device. This cannot be undone from here.' }, { id: 'wipe', name: 'Wipe', cls: 'dng', ask: 'Factory resets the device. Everything on it is erased. This cannot be undone.' }
];
const STATE = { compliant: ['Compliant', ''], noncompliant: ['Not compliant', 'bad'], inGracePeriod: ['Grace period', 'warn'], conflict: ['Conflict', 'bad'], error: ['Error', 'bad'], configManager: ['Config Manager', ''], unknown: ['Not evaluated', 'unk'] };
const st = d => STATE[d.complianceState] || [d.complianceState || 'Not evaluated', 'unk'];
const ago = h => !Number.isFinite(h) || h > 24 * 3650 ? 'Never' : h < 1 ? `${Math.max(0, Math.round(h * 60))} min ago` : h < 48 ? `${Math.round(h)} h ago` : `${Math.round(h / 24)} days ago`;
const day = s => { const d = new Date(s); return isNaN(d) || d.getFullYear() < 2000 ? '–' : d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }); };
const gb = b => b >= 1e12 ? (b / 1e12).toFixed(1) + ' TB' : Math.round(b / 1e9) + ' GB';
const osv = d => String(d.osVersion || '').replace(/^10\.0\./, ''); // Windows: build number only
const byId = id => S.devices.find(d => d.id === id);
let toastT; const toast = (t, bad) => { $('toast').textContent = t; $('toast').className = bad ? 'bad' : ''; clearTimeout(toastT); toastT = setTimeout(() => $('toast').textContent = '', 4500); };

const shown = () => {
  const q = S.q.trim().toLowerCase(), f = CHECKS.find(c => c.id === S.f);
  const L = S.devices.filter(d => (!f || f.t(d)) && (!S.p || platform(d) === S.p) && (!q || [d.deviceName, d.userDisplayName, d.userPrincipalName, d.serialNumber, d.model].some(v => v && v.toLowerCase().includes(q))));
  const val = d => S.sort === 'free' ? free(d) ?? 2 : S.sort === 'lastSyncDateTime' ? Date.parse(d.lastSyncDateTime) || 0 : String(d[S.sort] || '').toLowerCase();
  return L.sort((a, b) => { const x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : 0) * S.dir; });
};
const filterPs = () => {
  const c = [], f = CHECKS.find(c => c.id === S.f), q = psEsc(S.q.trim());
  if (f) c.push(f.ps); if (PLAT_PS[S.p]) c.push(`$_.OperatingSystem -match ${PLAT_PS[S.p]}`);
  if (q) c.push(`"$($_.DeviceName) $($_.UserDisplayName) $($_.UserPrincipalName) $($_.SerialNumber) $($_.Model)".Contains('${q}', 'OrdinalIgnoreCase')`);
  return 'Get-MgDeviceManagementManagedDevice -All' + (c.length ? ` | Where-Object { ${c.join(' -and ')} }` : '');
};
const actionPs = (d, a) => {
  const body = a === 'windowsDefenderScan' ? ` -Body '{"quickScan":true}' -ContentType 'application/json'` : a === 'wipe' ? ` -Body '{"keepEnrollmentData":false,"keepUserData":false}' -ContentType 'application/json'` : '';
  return `Invoke-MgGraphRequest -Method POST -Uri 'v1.0/deviceManagement/managedDevices/${psEsc(encodeURIComponent(d.id))}/${psEsc(a)}'${body}`;
};
const showPs = t => { S.ps = t; $('ps-t').textContent = t; };

/* ---------- Render ---------- */
const VIEWS = [['orbit', 'Orbit'], ['devices', 'Devices'], ['policies', 'Policies'], ['apps', 'Apps'], ['log', 'Log']];
$('nav').innerHTML = VIEWS.map(([id, n], i) => `<button data-v="${id}" title="Key ${i + 1}">${n}<i></i></button>`).join('');
$('dev-nav').innerHTML = [['prev', 'Previous'], ['next', 'Next'], ['worst', 'Next alert']].map(([id, n]) => `<button data-s="${id}">${n}<i></i></button>`).join('');

const COLS = [['deviceName', 'Device'], ['userDisplayName', 'User', 'opt'], ['operatingSystem', 'Platform', 'opt'], ['complianceState', 'State'], ['lastSyncDateTime', 'Last check-in'], ['free', 'Free storage', 'opt']];
function drawDevices(L) {
  if (!L.length) return $('devices').innerHTML = `<div class="empty"><b>${S.devices.length ? 'No devices match' : 'No devices'}</b>${esc(S.errors.devices || (S.devices.length ? 'Change the search or clear the filter.' : 'This tenant has no managed devices, or your account cannot read them.'))}</div>`;
  $('devices').innerHTML = `<table><thead><tr>${COLS.map(([k, n, c]) => `<th class="${c || ''}"${S.sort === k ? ` aria-sort="${S.dir > 0 ? 'ascending' : 'descending'}"` : ''}><button data-sort="${k}">${n}</button></th>`).join('')}</tr></thead><tbody>${L.slice(0, S.rows).map(d => {
    const [t, c] = st(d), f = free(d);
    return `<tr data-id="${esc(d.id)}" aria-selected="${d.id === S.sel}"><td><button class="name">${esc(d.deviceName)}</button></td><td class="opt">${esc(d.userDisplayName || 'No user')}</td><td class="opt">${esc(d.operatingSystem)} ${esc(osv(d))}</td><td><span class="st ${c}">${esc(t)}</span></td><td>${ago(age(d))}</td><td class="opt">${f === null ? '–' : `${Math.round(f * 100)}% of ${gb(d.totalStorageSpaceInBytes)}`}</td></tr>`;
  }).join('')}</tbody></table>${L.length > S.rows ? `<button class="btn more" id="more">Show more (${L.length - S.rows} left)</button>` : ''}`;
}
const loading = (what, name) => S.errors[what] ? `<div class="empty"><b>Could not load ${name}</b>${esc(S.errors[what])}</div>` : `<div class="empty"><b>Loading ${name}</b>Reading from Microsoft Graph.</div>`;
function drawPolicies() {
  if (!S.policies) return $('policies').innerHTML = loading('policies', 'policies');
  const bar = p => { const v = [[p.ok, C.mint, 'succeeded'], [p.failed, C.red, 'failed'], [p.error, C.amber, 'error'], [p.pending, C.dim, 'pending']], n = v.reduce((s, x) => s + (x[0] || 0), 0); return n ? `<div class="stack" role="img" aria-label="${v.map(x => `${x[0]} ${x[2]}`).join(', ')}">${v.filter(x => x[0]).map(x => `<i style="flex:${x[0]};background:${x[1]}"></i>`).join('')}</div>` : '–'; };
  $('policies').innerHTML = (S.policies.warnings || []).map(w => `<p class="warnline">${esc(w)}</p>`).join('') + (S.policies.items.length ? `<table><thead><tr><th><span>Policy</span></th><th class="opt"><span>Kind</span></th><th><span>Device status</span></th><th><span>Failed</span></th><th class="opt"><span>Changed</span></th></tr></thead><tbody>${S.policies.items.map(p => `<tr><td>${esc(p.name)}</td><td class="opt">${esc(p.kind)}</td><td>${bar(p)}</td><td>${p.failed == null ? '–' : p.failed + (p.error || 0)}</td><td class="opt">${day(p.modified)}</td></tr>`).join('')}</tbody></table>` : '<div class="empty"><b>No policies</b>Nothing is configured in this tenant yet.</div>');
}
function drawApps() {
  if (!S.apps) return $('apps').innerHTML = loading('apps', 'apps');
  const human = t => String(t || '').replace(/App$/, '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/^./, c => c.toUpperCase());
  $('apps').innerHTML = S.apps.items.length ? `<table><thead><tr><th><span>App</span></th><th><span>Publisher</span></th><th class="opt"><span>Type</span></th><th class="opt"><span>State</span></th><th class="opt"><span>Changed</span></th></tr></thead><tbody>${S.apps.items.map(a => `<tr><td>${esc(a.name)}</td><td>${esc(a.publisher)}</td><td class="opt">${esc(human(a.type))}</td><td class="opt">${esc(a.state)}</td><td class="opt">${day(a.modified)}</td></tr>`).join('')}</tbody></table>` : '<div class="empty"><b>No apps</b>Nothing has been added to this tenant yet.</div>';
}
function drawLog() {
  $('log').innerHTML = S.log.length ? `<table><thead><tr><th><span>Time</span></th><th><span>Command</span></th><th><span>Device</span></th><th><span>Result</span></th></tr></thead><tbody>${S.log.map(l => `<tr><td>${l.t}</td><td>${esc(l.a)}</td><td>${esc(l.d)}</td><td><span class="st ${l.c}">${esc(l.r)}</span></td></tr>`).join('')}</tbody></table>` : '<div class="empty"><b>No commands sent</b>Commands from this session are listed here with their result.</div>';
}
function drawRing() {
  const G = PLAT.map(p => { const L = S.devices.filter(d => platform(d) === p); return { p, n: L.length, ok: L.filter(d => d.complianceState === 'compliant').length }; }).filter(g => g.n);
  const n = S.devices.length, ok = G.reduce((s, g) => s + g.ok, 0), pt = (r, a) => `${(100 + r * Math.sin(a)).toFixed(1)} ${(100 - r * Math.cos(a)).toFixed(1)}`;
  const arc = (r, f) => { const a = Math.min(f, .9999) * Math.PI * 2; return `M${pt(r, 0)}A${r} ${r} 0 ${a > Math.PI ? 1 : 0} 1 ${pt(r, a)}`; };
  const ticks = Array.from({ length: 60 }, (_, i) => `M${pt(97, i * Math.PI / 30)}L${pt(i % 5 ? 94 : 90, i * Math.PI / 30)}`).join('');
  $('ring').innerHTML = `<svg viewBox="0 0 200 200" role="img" aria-label="${n ? Math.round(ok / n * 100) : 0}% of devices compliant" fill="none"><circle cx="100" cy="100" r="98" stroke="${C.ink}" stroke-width="1.5"/><path d="${ticks}" stroke="${C.dim}"/>${G.map((g, i) => { const r = 82 - i * 11, on = !S.p || S.p === g.p; return `<circle cx="100" cy="100" r="${r}" stroke="#ff3b28" stroke-width="7" opacity="${on ? .55 : .15}"/><path d="${arc(r, g.ok / g.n)}" stroke="${C.ink}" stroke-width="8" opacity="${on ? 1 : .3}"/>`; }).join('')}<circle cx="100" cy="100" r="31" fill="#070c0c" stroke="${C.amber}" stroke-width="2.5"/><text x="100" y="108" text-anchor="middle" fill="${C.ink}" font-weight="700" font-size="23">${n ? Math.round(ok / n * 100) : 0}%</text></svg><ul>${G.map(g => `<li><button data-p="${g.p}" aria-pressed="${S.p === g.p}">${g.p}<b>${Math.round(g.ok / g.n * 100)}%</b><small>${g.n}</small></button></li>`).join('')}</ul>`;
}
function drawWatch() {
  $('watch').innerHTML = CHECKS.map(c => { const n = S.devices.filter(c.t).length; return `<button data-f="${c.id}" aria-pressed="${S.f === c.id}" style="--c:${c.c}"><b class="${n ? '' : 'zero'}">${n}</b><span>${c.name}</span><small>${S.devices.length ? (n / S.devices.length * 100).toFixed(n ? 1 : 0) : 0}%</small></button>`; }).join('');
}
// Loaded when a failing device is selected; the short wait skips devices the admin is only stepping past.
let whyT, whyAc = null, whyId = null;
function explain(d) {
  if (S.why[d.id]) return;
  if (whyId === d.id && (whyT || whyAc)) return;
  clearTimeout(whyT); whyT = null; whyAc?.abort(); whyAc = null;
  if (!S.live) { S.why[d.id] = { list: demoReasons(d) }; return; }
  whyId = d.id;
  whyT = setTimeout(async () => {
    whyT = null;
    const ac = whyAc = new AbortController();
    const mine = S.why[d.id] = { wait: true };
    try { mine.list = await Graph.reasons(d.id, { signal: ac.signal }); }
    catch (e) {
      if (isAbortError(e) || ac.signal.aborted) { if (S.why[d.id] === mine) delete S.why[d.id]; return; }
      mine.error = e.message;
      if (e.signIn) $('in').hidden = false;
    } finally {
      if (whyAc === ac) whyAc = null;
    }
    mine.wait = false; if (S.sel === d.id && S.why[d.id] === mine) { drawDevice(); paint(); }
  }, 250);
}
function reasonHtml(w) {
  if (!w || w.wait) return '<p>Reading the failing settings</p>';
  if (w.error) return `<p>Could not read the failing settings. ${esc(w.error)}</p>`;
  if (!w.list.length) return '<p>Intune lists no failing setting. The device may need to check in.</p>';
  return `<ul${w.list.length > 2 ? ' tabindex="0" aria-label="Failing settings"' : ''}>${w.list.map(r => `<li><b>${esc(r.rule || 'Setting not reported')}</b> ${esc(r.policy)}</li>`).join('')}</ul>`;
}
function drawDevice() {
  const d = byId(S.sel), bad = d ? CHECKS.filter(c => c.t(d)) : [], alert = bad.some(c => c.id === 'nc');
  $('dev-screen').classList.toggle('alert', alert); hull.set(d, alert); $('dev-alert').hidden = !alert;
  if (!d) { $('dev-head').innerHTML = '<b>No device selected</b><span>Pick one on the orbit or in the list.</span>'; $('dev-disk').innerHTML = $('dev-tags').innerHTML = $('dev-facts').innerHTML = ''; $('dev-facts').hidden = true; return; }
  $('dev-facts').hidden = false;
  $('dev-head').innerHTML = `<b>${esc(d.deviceName)}</b><span>${esc(d.model || 'Unknown model')}</span>`;
  if (alert) explain(d);
  $('dev-alert').innerHTML = `<b>Alert</b><div><strong>${S.why[d.id]?.list?.length > 1 ? `${S.why[d.id].list.length} settings failing` : 'Not compliant'}</strong>${reasonHtml(S.why[d.id])}</div>`;
  const f = free(d); $('dev-disk').className = f !== null && f < .1 ? 'low' : '';
  $('dev-disk').innerHTML = f === null ? '' : `<div class="g">${Array.from({ length: 10 }, (_, i) => `<i class="${i < Math.max(1, Math.round((1 - f) * 10)) ? 'on' : ''}"></i>`).join('')}</div>${Math.round((1 - f) * 100)}% used<br> ${gb(d.freeStorageSpaceInBytes)} free`;
  const [t, c] = st(d);
  const encTag = d.isEncrypted === true ? ['Encrypted', ''] : d.isEncrypted === false ? ['Not encrypted', 'bad'] : ['Encryption unknown', ''];
  $('dev-tags').innerHTML = [...(alert ? [] : [[t, c === 'unk' ? '' : c]]), encTag, [d.managedDeviceOwnerType === 'personal' ? 'Personal' : d.managedDeviceOwnerType === 'company' ? 'Company' : 'Owner unknown', ''], [ago(age(d)), age(d) <= 720 ? '' : 'warn']].map(([a, b]) => `<span class="${b}">${esc(a)}</span>`).join('');
  $('dev-facts').innerHTML = [['User', d.userDisplayName || 'No user'], ['OS', `${d.operatingSystem} ${osv(d)}`, `${d.operatingSystem} ${osv(d).replace(/^(\d{5})\.\d+$/, '$1')}`], ['Serial', d.serialNumber], ['Enrolled', day(d.enrolledDateTime)]].map(([a, b, short]) => `<div><dt>${a}</dt><dd title="${esc(b)}">${esc(short || b || '–')}</dd></div>`).join('');
}
function drawCmds(n) {
  const d = byId(S.sel), b = S.busy;
  $('cmd-target').textContent = b?.id === 'bulk' && !b.confirming
    ? (b.cancelled ? `Cancelling sync (${b.done}/${b.total})…` : `Syncing ${b.done} of ${b.total}…`)
    : b && !b.confirming
      ? `Sending ${b.name} to ${b.deviceName}…`
      : d ? `Target ${d.deviceName}` : 'No target';
  $('cmds').innerHTML = ACTIONS.map(a => {
    if (a.id === 'bulk' && b?.id === 'bulk' && !b.confirming) {
      return `<button data-a="cancel-bulk" class="wide dng" ${b.cancelled ? 'disabled title="Cancelling…"' : ''}>${b.cancelled ? `Cancelling (${b.done}/${b.total})…` : `Cancel sync (${b.done}/${b.total})`}</button>`;
    }
    const need = a.id === 'bulk' ? 'syncDevice' : a.id, k = d && platform(d), mob = k === PLAT[2] || k === PLAT[3];
    const no = b ? 'Command in progress' : !S.actions.includes(need) ? Graph.offers ? 'Select Enable commands first' : 'This deployment is read-only' : a.id === 'bulk' ? (n ? '' : 'No devices shown') : !d ? 'Select a device' : a.win && k !== 'Windows' ? 'Windows only' : a.mobile && !mob ? 'Phones and tablets only' : a.id === 'wipe' && k === 'macOS' ? 'Wipe Macs from the Intune admin center, where you can set the recovery PIN' : '';
    const label = b && !b.confirming && b.id === a.id ? `${a.name}…` : a.id === 'bulk' ? n > 100 ? 'Sync first 100 shown' : `Sync ${n} shown` : a.name;
    return `<button data-a="${a.id}" class="${a.cls || ''}" ${no ? `disabled title="${esc(no)}"` : ''}>${label}</button>`;
  }).join('');
}
function draw() {
  const L = shown(), dev = S.view === 'orbit' || S.view === 'devices';
  if (!byId(S.sel)) S.sel = null;
  orbit.sel = S.sel; orbit.set(L, PLAT, platform);
  for (const [id, n] of VIEWS) { $(id).hidden = id !== S.view; if (id === S.view) $('view-title').textContent = n; }
  for (const b of $('nav').children) b.dataset.v === S.view ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current');
  $('q').hidden = !dev; $('clear').hidden = !dev || !(S.f || S.p || S.q);
  $('count').textContent = dev ? `${L.length === S.devices.length ? '' : L.length + ' of '}${S.devices.length} devices${S.f ? `, ${CHECKS.find(c => c.id === S.f).name.toLowerCase()}` : ''}${S.p ? `, ${S.p}` : ''}` : '';
  if (S.view === 'devices') drawDevices(L); if (S.view === 'policies') drawPolicies(); if (S.view === 'apps') drawApps(); if (S.view === 'log') drawLog();
  drawRing(); drawWatch(); drawDevice(); drawCmds(L.length); paint();
}
const refilter = () => { S.rows = 150; draw(); showPs(filterPs()); };
const select = id => {
  S.sel = id; draw(); const d = byId(id); if (d) { const idPs = psEsc(d.id); showPs(CHECKS[0].t(d) ? `Get-MgDeviceManagementManagedDeviceCompliancePolicyState -ManagedDeviceId '${idPs}' | Where-Object State -NE 'compliant'` : `Get-MgDeviceManagementManagedDevice -ManagedDeviceId '${idPs}'`); }
  document.querySelector('#devices tr[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
};

/* ---------- Commands ---------- */
let answer;
const ask = ({ title, text, ok, hard, name }) => new Promise(done => {
  answer = done; $('dlg').className = hard ? '' : 'calm'; $('dlg-bar').textContent = hard ? 'Alert' : 'Confirm'; $('dlg-t').textContent = title; $('dlg-d').textContent = text; $('dlg-ok').textContent = ok;
  $('dlg-l').hidden = !hard; $('dlg-l').firstElementChild.textContent = `Type ${name} to confirm`; $('dlg-i').value = ''; $('dlg-i').dataset.want = hard ? name : ''; $('dlg-ok').disabled = !!hard; $('dlg').showModal(); (hard ? $('dlg-i') : $('dlg-no')).focus();
});
const settle = v => { const f = answer; answer = null; $('dlg').close(); f?.(v); };
$('dlg-i').oninput = e => $('dlg-ok').disabled = e.target.value !== e.target.dataset.want;
$('dlg-f').onsubmit = e => { e.preventDefault(); if (!$('dlg-ok').disabled) settle($('dlg-i').value || true); };
$('dlg-no').onclick = () => settle(false); $('dlg').oncancel = e => { e.preventDefault(); settle(false); };

function cancelBulk() {
  if (S.busy?.id === 'bulk' && !S.busy.cancelled) {
    S.busy.cancelled = true;
    S.busy.ac?.abort();
    drawCmds(shown().length);
  }
}
async function send(d, a, confirm, signal) {
  const l = { t: new Date().toLocaleTimeString(), a: a.name, d: d.deviceName, r: 'Sending', c: 'warn' }; S.log.unshift(l);
  try {
    if (S.live) await Graph.act(d.id, a.id, confirm, { signal });
    else setTimeout(() => {
      if (a.id === 'syncDevice') d.lastSyncDateTime = new Date().toISOString();
      if (a.id === 'retire' || a.id === 'wipe') S.devices = S.devices.filter(x => x !== d);
      l.r = 'Done (simulated)'; l.c = ''; draw();
    }, 900 + Math.random() * 1400);
    // Intune queues commands; accepted does not mean the device has run it.
    l.r = S.live ? 'Accepted, waiting for device' : 'Queued (simulated)'; l.c = S.live ? '' : 'warn'; return true;
  } catch (e) {
    if (isAbortError(e)) { l.r = 'Cancelled'; l.c = 'warn'; return 'aborted'; }
    l.r = e.message; l.c = 'bad';
    if (e.signIn) $('in').hidden = false;
    toast(`${a.name} failed for ${d.deviceName}: ${e.message}`, true);
    return e.signIn ? 'auth' : false;
  }
}
async function run(id) {
  if (S.busy) return;
  const a = ACTIONS.find(x => x.id === id);
  if (!a) return;
  if (id === 'bulk') {
    const L = shown().slice(0, 100), sync = ACTIONS[0];
    if (!L.length) return;
    S.busy = { id: 'bulk', confirming: true };
    drawCmds(shown().length);
    try {
      if (!await ask({ title: `Sync ${L.length} devices`, text: 'Asks each device now shown to check in. Up to 100 per run.', ok: 'Sync devices' })) return;
      const ac = new AbortController();
      S.busy = { id: 'bulk', done: 0, total: L.length, ac, cancelled: false };
      showPs(filterPs() + ' | ForEach-Object { Invoke-MgGraphRequest -Method POST -Uri "v1.0/deviceManagement/managedDevices/$($_.Id)/syncDevice" }');
      drawCmds(shown().length);
      let ok = 0, stoppedAuth = false;
      for (const d of L) {
        if (S.busy.cancelled || ac.signal.aborted) break;
        const res = await send(d, sync, undefined, ac.signal);
        if (res === 'aborted') break;
        if (res === 'auth') { stoppedAuth = true; break; }
        if (res) ok++;
        S.busy.done++;
        drawCmds(shown().length);
        if (S.view === 'log') drawLog();
      }
      if (!stoppedAuth) {
        const cancelled = S.busy.cancelled || ac.signal.aborted;
        toast(cancelled ? `Sync cancelled (${ok} of ${L.length} sent)` : `Sync sent to ${ok} of ${L.length} devices`, cancelled || ok < L.length);
      }
    } finally {
      S.busy = null;
      draw();
    }
    return;
  }
  const d = byId(S.sel); if (!d) return;
  const hard = id === 'retire' || id === 'wipe';
  S.busy = { id, name: a.name, deviceId: d.id, deviceName: d.deviceName, confirming: !!a.ask };
  drawCmds(shown().length);
  try {
    let c = true;
    if (a.ask) {
      c = await ask({ title: `${a.name} ${d.deviceName}`, text: `${a.ask} User: ${d.userDisplayName || 'none'}.`, ok: a.name, hard, name: d.deviceName });
      if (!c) return;
    }
    S.busy.confirming = false;
    drawCmds(shown().length);
    showPs(actionPs(d, id));
    if (await send(d, a, hard ? c : undefined) === true) toast(`${a.name} sent to ${d.deviceName}`);
  } finally {
    S.busy = null;
    draw();
  }
}

/* ---------- Loading ---------- */
let loadAc = null;
async function load() {
  if (!S.live) {
    if (!S.devices.length) { const x = demoData(); S.devices = x.devices; S.policies = x.policies; S.apps = x.apps; }
    if (!S.sel) S.sel = (S.devices.find(d => d.isEncrypted === false && CHECKS[0].t(d)) || S.devices.find(CHECKS[0].t) || S.devices[0])?.id || null;
    draw();
    return true;
  }
  loadAc?.abort();
  const ac = loadAc = new AbortController();
  S.why = {};
  let ok = true, aborted = false;
  await Promise.all(['devices', 'policies', 'apps'].map(async k => {
    try {
      const r = await Graph.load(k, { signal: ac.signal });
      if (ac.signal.aborted) { aborted = true; return; }
      delete S.errors[k];
      if (k === 'devices') S.devices = r.items; else S[k] = r;
    } catch (e) {
      if (isAbortError(e) || ac.signal.aborted) { aborted = true; return; }
      ok = false;
      S.errors[k] = e.message;
      toast(e.message, true);
      if (e.signIn) $('in').hidden = false;
    }
    draw();
  }));
  if (ac !== loadAc || aborted) return false;
  if (!S.sel) S.sel = (S.devices.find(d => d.isEncrypted === false && CHECKS[0].t(d)) || S.devices.find(CHECKS[0].t) || S.devices[0])?.id || null;
  draw();
  return ok;
}
const session = s => {
  S.live = !!s; S.actions = s ? s.actions : ACTIONS.map(a => a.id);
  $('who').textContent = s ? s.account : 'Sample fleet, not a real tenant';
  $('mode').textContent = s ? (s.actions.length ? 'Commands on' : 'Read only') : 'Demo'; $('mode').className = s && !s.actions.length ? 'ro' : '';
  $('in').hidden = !!s || !Graph.configured; $('out').hidden = !s;
  $('arm').hidden = !s || !Graph.offers; $('arm').textContent = s?.actions.length ? 'Disable commands' : 'Enable commands';
  $('setup').hidden = Graph.configured;
};
async function boot() {
  draw(); showPs(filterPs());
  try { session(await Graph.init()); }
  catch (e) { session(null); toast('Sign-in failed: ' + (e.errorMessage || e.message), true); }
  await load();
}
const go = f => () => Promise.resolve(f()).catch(e => toast('Sign-in failed: ' + (e.errorMessage || e.message), true));
$('in').onclick = go(() => Graph.signIn()); $('out').onclick = go(() => Graph.signOut());
$('arm').onclick = go(async () => { if (S.actions.length) { Graph.disable(); location.reload(); } else await Graph.enable(); });

/* ---------- Input ---------- */
$('nav').onclick = e => { const b = e.target.closest('button'); if (b) { S.view = b.dataset.v; draw(); } };
const step = n => { const L = shown(); if (!L.length) return; const i = L.findIndex(d => d.id === S.sel); select(L[i < 0 ? 0 : (i + n + L.length) % L.length].id); };
$('dev-nav').onclick = e => {
  const s = e.target.closest('button')?.dataset.s; if (!s) return; if (s !== 'worst') return step(s === 'next' ? 1 : -1);
  const L = shown().filter(CHECKS[0].t); if (!L.length) return toast('No alerts among the devices shown'); select(L[(L.findIndex(d => d.id === S.sel) + 1) % L.length].id);
};
$('ring').onclick = e => { const b = e.target.closest('[data-p]'); if (b) { S.p = S.p === b.dataset.p ? '' : b.dataset.p; toDevices(); } };
$('watch').onclick = e => { const b = e.target.closest('[data-f]'); if (b) { S.f = S.f === b.dataset.f ? '' : b.dataset.f; toDevices(); } };
const toDevices = () => { if (S.view !== 'orbit' && S.view !== 'devices') S.view = 'devices'; refilter(); };
$('devices').onclick = e => {
  const h = e.target.closest('[data-sort]'); if (h) { const k = h.dataset.sort; S.dir = S.sort === k ? -S.dir : 1; S.sort = k; draw(); return document.querySelector(`[data-sort="${k}"]`).focus(); }
  if (e.target.id === 'more') { S.rows += 150; return draw(); }
  const r = e.target.closest('tr[data-id]'); if (r) select(r.dataset.id);
};
$('cmds').onclick = e => {
  const b = e.target.closest('button');
  if (!b || b.disabled) return;
  if (b.dataset.a === 'cancel-bulk') { cancelBulk(); return; }
  run(b.dataset.a);
};
$('cmds').onpointerover = e => { const b = e.target.closest('button'), d = byId(S.sel); if (b && d && b.dataset.a !== 'bulk' && b.dataset.a !== 'cancel-bulk') $('ps-t').textContent = actionPs(d, b.dataset.a); };
$('cmds').onpointerleave = () => $('ps-t').textContent = S.ps;
$('q').oninput = e => { S.q = e.target.value; refilter(); };
$('clear').onclick = () => { S.f = S.p = S.q = $('q').value = ''; refilter(); };
$('refresh').onclick = async e => {
  const btn = e.currentTarget;
  btn.disabled = true;
  try {
    const ok = await load();
    if (!S.live) toast('Sample data does not change on refresh', false);
    else if (ok) toast('Fleet reloaded', false);
  } finally {
    btn.disabled = false;
  }
};
$('ps-copy').onclick = () => navigator.clipboard.writeText($('ps-t').textContent).then(() => toast('Command copied'), () => toast('Copy was blocked by the browser', true));
addEventListener('keydown', e => {
  if ($('dlg').open || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.target.matches('input')) { if (e.key === 'Escape') e.target.blur(); return; }
  if (e.key === '/') { e.preventDefault(); if (S.view !== 'orbit') S.view = 'devices'; draw(); $('q').focus(); }
  else if (VIEWS[e.key - 1]) { S.view = VIEWS[e.key - 1][0]; draw(); }
  else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); step(e.key === 'ArrowDown' ? 1 : -1); }
});
// Drag turns the model; a press without movement is a click.
function drag(cv, turn, click) {
  let p = null, far = 0;
  cv.onpointerdown = e => { p = [e.clientX, e.clientY]; far = 0; cv.setPointerCapture(e.pointerId); };
  cv.addEventListener('pointermove', e => { if (!p) return; const x = e.clientX - p[0], y = e.clientY - p[1]; far += Math.abs(x) + Math.abs(y); p = [e.clientX, e.clientY]; if (far > 5) { turn(x, y); paint(); } });
  cv.onpointerup = e => { if (p && far <= 5) click?.(e); p = null; }; cv.onpointercancel = () => p = null;
}
const oc = $('orbit-c'), dc = $('dev-c');
drag(oc, x => orbit.rot -= x * .005, e => { const h = orbit.pick(e.offsetX, e.offsetY); if (h) select(h.id); });
drag(dc, (x, y) => { hull.yaw += x * .01; hull.tip = Math.max(-.3, Math.min(1.2, hull.tip + y * .006)); });
oc.addEventListener('pointermove', e => {
  orbit.held = true; const h = orbit.pick(e.offsetX, e.offsetY); oc.classList.toggle('hit', !!h); $('tip').hidden = !h; if (!h) return;
  $('tip').textContent = `${h.d.deviceName}, ${h.d.userDisplayName || 'no user'}, ${ago(age(h.d))}`;
  $('tip').style.left = Math.max(4, Math.min(h.x + 14, oc.clientWidth - $('tip').offsetWidth - 8)) + 'px'; $('tip').style.top = Math.max(4, Math.min(h.y + 14, oc.clientHeight - 40)) + 'px';
});
oc.onpointerleave = () => { orbit.held = false; $('tip').hidden = true; };

/* ---------- Loop ---------- */
function paint() { if (S.view === 'orbit') orbit.draw(oc); hull.draw(dc, room()); }
// Free space for the wireframe: under the alert or name, above the facts, and between or above the side readouts.
function room() {
  const W = dc.clientWidth, H = dc.clientHeight, top = $('dev-alert').hidden ? $('dev-head') : $('dev-alert');
  const t = top.offsetTop + top.offsetHeight + 10, disk = $('dev-disk'), tags = $('dev-tags'), narrow = matchMedia('(max-width:640px)').matches;
  if (!S.sel) return { l: 40, r: W - 40, t: 90, b: H - 40 };
  return narrow ? { l: 40, r: W - 40, t, b: Math.min(disk.offsetTop, tags.offsetTop) - 8 } : { l: disk.offsetLeft + disk.offsetWidth, r: tags.offsetLeft - 4, t, b: $('dev-facts').offsetTop - 8 };
}
let was = 0;
function tick(t) { requestAnimationFrame(tick); if (t - was < 33 || document.hidden) return; const dt = Math.min(t - was, 100) / 1000; was = t; if (!orbit.held) orbit.rot += dt * .012; hull.yaw += dt * .16; paint(); }
if (!calm) requestAnimationFrame(tick);
const ro = new ResizeObserver(paint); ro.observe(oc); ro.observe(dc); document.fonts?.ready.then(paint);
const clock = () => $('clock').textContent = new Date().toISOString().slice(0, 19).replace('T', ' ') + ' UTC'; clock(); setInterval(clock, 1000);

boot();
}
