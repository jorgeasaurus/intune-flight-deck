// Copies src to dist, adds the auth library and fonts, and writes public config from environment variables.
import { cpSync, rmSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const GUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function listFiles(dir, prefix = '') {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(full, rel));
    else if (entry.isFile()) out.push(rel);
  }
  return out;
}

export function hashDir(dir) {
  return listFiles(dir).map(f => ({
    file: f,
    hash: createHash('sha256').update(readFileSync(join(dir, f))).digest('hex').slice(0, 16)
  }));
}

export function build(env = process.env, { root = '.', log = console.log } = {}) {
  const { ENTRA_CLIENT_ID: clientId = '', ENTRA_TENANT_ID: tenantId = '', COMMAND_LEVEL: commands = 'none' } = env;
  if (clientId || tenantId) for (const [k, v] of Object.entries({ ENTRA_CLIENT_ID: clientId, ENTRA_TENANT_ID: tenantId })) if (!GUID.test(v)) throw Error(`${k} must be a GUID`);
  if (!['none', 'actions', 'destructive'].includes(commands)) throw Error('COMMAND_LEVEL must be none, actions or destructive');
  const srcDir = join(root, 'src'), distDir = join(root, 'dist'), nmDir = join(root, 'node_modules');
  rmSync(distDir, { recursive: true, force: true });
  cpSync(srcDir, distDir, { recursive: true });
  cpSync(join(nmDir, '@azure/msal-browser/lib/msal-browser.min.js'), join(distDir, 'msal.js'));
  for (const w of [400, 500, 600, 700]) cpSync(join(nmDir, `@fontsource/chakra-petch/files/chakra-petch-latin-${w}-normal.woff2`), join(distDir, `cp${w}.woff2`));
  writeFileSync(join(distDir, 'blank.html'), '<!doctype html><title>Signing in</title>');
  writeFileSync(join(distDir, 'config.js'), `window.DECK = ${JSON.stringify({ clientId, tenantId, commands })};\n`);
  const hashes = hashDir(srcDir);
  for (const { hash, file } of hashes) log(hash, file);
  log(clientId ? `Tenant sign-in on, commands: ${commands}` : 'No ENTRA_CLIENT_ID: demo only');
  return hashes;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) build();
