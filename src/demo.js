// Sample fleet, shaped like Microsoft Graph managedDevice / policy / app objects. Seeded, so it is the same every load.
function demoData() {
  let s = 20320321;
  const r = () => ((s = Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9 | 0) >>> 0) / 4294967296;
  const pick = a => a[Math.floor(r() * a.length)];
  const hex = n => Array.from({ length: n }, () => Math.floor(r() * 16).toString(16)).join('');
  const guid = () => [8, 4, 4, 4, 12].map(hex).join('-');
  const first = 'Amara Jonas Priya Mateo Lena Tobias Yuki Noor Callum Ines Dmitri Folake Greta Hassan Mira Oskar Paula Ravi Selma Theo'.split(' ');
  const last = 'Okafor Lindqvist Raman Vargas Hoffmann Brandt Tanaka Haddad Reid Moreau Petrov Adeyemi Nyberg Karimi Kovac Dahl Santos Iyer Aydin Novak'.split(' ');
  const kinds = [
    { w: .56, os: 'Windows', pre: 'WS', gb: [256, 512, 1024], v: ['10.0.26200.7462', '10.0.26200.7462', '10.0.26100.7462', '10.0.22631.6199'], m: [['Lenovo', 'ThinkPad X1 Carbon Gen 12'], ['Dell Inc.', 'Latitude 7450'], ['HP', 'EliteBook 840 G11'], ['Microsoft Corporation', 'Surface Laptop 7'], ['Dell Inc.', 'OptiPlex 7020']] },
    { w: .16, os: 'macOS', pre: 'MB', gb: [512, 1024], v: ['26.2', '26.1', '15.7.3'], m: [['Apple', 'MacBook Air'], ['Apple', 'MacBook Pro']] },
    { w: .18, os: 'iOS', pre: 'IP', gb: [128, 256], v: ['26.2', '26.1', '18.7.3'], m: [['Apple', 'iPhone 16'], ['Apple', 'iPhone 17'], ['Apple', 'iPad Air']] },
    { w: .10, os: 'Android', pre: 'AN', gb: [128, 256], v: ['16', '15', '14'], m: [['Google', 'Pixel 9'], ['Samsung', 'Galaxy S25']] }
  ];
  const now = Date.now(), H = 36e5, iso = t => new Date(t).toISOString();
  const devices = Array.from({ length: 212 }, () => {
    let x = r(), k = kinds.find(k => (x -= k.w) < 0) || kinds[0];
    const f = pick(first), l = pick(last), [manufacturer, model] = pick(k.m);
    const b = r(), hours = b < .5 ? .1 + r() * 8 : b < .8 ? 8 + r() * 40 : b < .92 ? 48 + r() * 240 : b < .965 ? 288 + r() * 400 : 740 + r() * 1700;
    const c = r(), enc = c < .955, risk = r();
    const state = !enc || hours > 1100 || risk > .985 ? 'noncompliant' : r() < .05 ? 'inGracePeriod' : r() < .035 ? 'noncompliant' : 'compliant';
    const total = pick(k.gb) * 1e9;
    return {
      id: guid(), deviceName: `${k.pre}-${hex(6).toUpperCase()}`, userDisplayName: `${f} ${l}`, userPrincipalName: `${f}.${l}@example.com`.toLowerCase(),
      operatingSystem: k.os, osVersion: pick(k.v), complianceState: state, managedDeviceOwnerType: k.os === 'Android' && r() < .5 ? 'personal' : 'company',
      lastSyncDateTime: iso(now - hours * H), enrolledDateTime: iso(now - (90 + r() * 900) * 24 * H), model, manufacturer, serialNumber: hex(10).toUpperCase(),
      isEncrypted: enc, jailBroken: 'False', totalStorageSpaceInBytes: total, freeStorageSpaceInBytes: Math.round(total * (r() < .05 ? .02 + r() * .07 : .15 + r() * .7)),
      partnerReportedThreatState: risk > .985 ? 'highSeverity' : 'secured'
    };
  });
  const pol = (name, kind, type, ok, failed, error, pending) => ({ id: guid(), name, kind, type, modified: iso(now - (2 + r() * 200) * 24 * H), ok, failed, error, pending });
  const app = (name, publisher, type) => ({ id: guid(), name, publisher, type, state: 'published', modified: iso(now - (2 + r() * 150) * 24 * H) });
  return {
    devices,
    policies: { warnings: [], items: [
      pol('Windows baseline', 'Compliance', 'windows10CompliancePolicy', 104, 9, 1, 3), pol('macOS baseline', 'Compliance', 'macOSCompliancePolicy', 30, 2, 0, 1),
      pol('iOS and iPadOS baseline', 'Compliance', 'iosCompliancePolicy', 36, 2, 0, 2), pol('Android work profile', 'Compliance', 'androidWorkProfileCompliancePolicy', 18, 3, 1, 0),
      pol('Windows Update ring: broad', 'Configuration', 'windowsUpdateForBusinessConfiguration'), pol('Windows Update ring: pilot', 'Configuration', 'windowsUpdateForBusinessConfiguration'), pol('Corporate Wi-Fi', 'Configuration', 'windowsWifiEnterpriseEAPConfiguration'),
      pol('BitLocker', 'Settings catalog', 'windows10'), pol('Defender attack surface rules', 'Settings catalog', 'windows10'), pol('FileVault', 'Settings catalog', 'macOS')] },
    apps: { items: [app('Company Portal', 'Microsoft', 'winGetApp'), app('Microsoft 365 Apps', 'Microsoft', 'officeSuiteApp'), app('Microsoft Edge', 'Microsoft', 'windowsMicrosoftEdgeApp'), app('7-Zip', 'Igor Pavlov', 'win32LobApp'), app('PowerShell 7', 'Microsoft', 'win32LobApp'), app('Visual Studio Code', 'Microsoft', 'win32LobApp'), app('Microsoft Teams', 'Microsoft', 'iosStoreApp'), app('Microsoft Outlook', 'Microsoft', 'androidManagedStoreApp')] }
  };
}
// Same shape as Graph.reasons: the failing settings for one sample device.
function demoReasons(d) {
  const w = /windows/i.test(d.operatingSystem), policy = w ? 'Windows baseline' : /mac/i.test(d.operatingSystem) ? 'macOS baseline' : /ios/i.test(d.operatingSystem) ? 'iOS and iPadOS baseline' : 'Android work profile', out = [];
  if (!d.isEncrypted) out.push(w ? 'BitLocker' : 'Encryption of data storage on device');
  if (d.partnerReportedThreatState === 'highSeverity') out.push('Device threat level');
  if (Date.now() - Date.parse(d.lastSyncDateTime) > 30 * 864e5) return [...out.map(rule => ({ rule, policy })), { rule: 'Is active', policy: 'Default Device Compliance Policy' }];
  if (!out.length) out.push('Minimum OS version');
  return out.map(rule => ({ rule, policy }));
}
