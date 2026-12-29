import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { listFiles, hashDir, build } from '../build.mjs';

const REPO_ROOT = resolve('.');

test('listFiles and hashDir recurse nested directories without EISDIR', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ifd-list-'));
  try {
    mkdirSync(join(dir, 'nested', 'deep'), { recursive: true });
    mkdirSync(join(dir, 'empty-dir'));
    writeFileSync(join(dir, 'a.js'), 'console.log(1);\n');
    writeFileSync(join(dir, 'nested', 'b.txt'), 'hello');
    writeFileSync(join(dir, 'nested', 'deep', 'c.css'), 'body{}');

    assert.deepEqual(listFiles(dir), ['a.js', 'nested/b.txt', 'nested/deep/c.css']);
    const hashes = hashDir(dir);
    assert.equal(hashes.length, 3);
    assert.deepEqual(hashes.map(h => h.file), ['a.js', 'nested/b.txt', 'nested/deep/c.css']);
    for (const { hash } of hashes) assert.match(hash, /^[0-9a-f]{16}$/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('build succeeds when src contains nested subdirectories and validates env vars', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ifd-build-'));
  try {
    mkdirSync(join(dir, 'src', 'assets'), { recursive: true });
    writeFileSync(join(dir, 'src', 'index.html'), '<!doctype html>');
    writeFileSync(join(dir, 'src', 'assets', 'icon.svg'), '<svg/>');
    symlinkSync(join(REPO_ROOT, 'node_modules'), join(dir, 'node_modules'));

    const logs = [];
    const hashes = build({ COMMAND_LEVEL: 'none' }, { root: dir, log: (...a) => logs.push(a.join(' ')) });

    assert.deepEqual(hashes.map(h => h.file), ['assets/icon.svg', 'index.html']);
    assert.ok(existsSync(join(dir, 'dist', 'assets', 'icon.svg')));
    assert.ok(existsSync(join(dir, 'dist', 'msal.js')));
    assert.ok(existsSync(join(dir, 'dist', 'blank.html')));
    assert.match(readFileSync(join(dir, 'dist', 'config.js'), 'utf8'), /"commands":"none"/);

    assert.throws(() => build({ ENTRA_CLIENT_ID: 'not-a-guid', ENTRA_TENANT_ID: '11111111-1111-1111-1111-111111111111' }, { root: dir, log: () => {} }), /ENTRA_CLIENT_ID must be a GUID/);
    assert.throws(() => build({ COMMAND_LEVEL: 'invalid' }, { root: dir, log: () => {} }), /COMMAND_LEVEL must be none, actions or destructive/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
