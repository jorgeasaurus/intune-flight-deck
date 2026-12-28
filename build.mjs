// Copies src to dist, adds the auth library and fonts, and writes public config from environment variables.
import { cpSync, rmSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
const { ENTRA_CLIENT_ID: clientId = '', ENTRA_TENANT_ID: tenantId = '', COMMAND_LEVEL: commands = 'none' } = process.env;
const guid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
if (clientId || tenantId) for (const [k, v] of Object.entries({ ENTRA_CLIENT_ID: clientId, ENTRA_TENANT_ID: tenantId })) if (!guid.test(v)) throw Error(`${k} must be a GUID`);
if (!['none', 'actions', 'destructive'].includes(commands)) throw Error('COMMAND_LEVEL must be none, actions or destructive');
rmSync('dist', { recursive: true, force: true });
cpSync('src', 'dist', { recursive: true });
cpSync('node_modules/@azure/msal-browser/lib/msal-browser.min.js', 'dist/msal.js');
for (const w of [400, 500, 600, 700]) cpSync(`node_modules/@fontsource/chakra-petch/files/chakra-petch-latin-${w}-normal.woff2`, `dist/cp${w}.woff2`);
writeFileSync('dist/blank.html', '<!doctype html><title>Signing in</title>');
writeFileSync('dist/config.js', `window.DECK = ${JSON.stringify({ clientId, tenantId, commands })};\n`);
for (const f of readdirSync('src')) console.log(createHash('sha256').update(readFileSync(`src/${f}`)).digest('hex').slice(0, 16), f);
console.log(clientId ? `Tenant sign-in on, commands: ${commands}` : 'No ENTRA_CLIENT_ID: demo only');
