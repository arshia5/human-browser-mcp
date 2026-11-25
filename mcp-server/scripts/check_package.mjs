// prepack gate: verifies the shipped artifacts exist and match the manifest (integrity), and that the native helper is a signed universal binary.
import { readFileSync, existsSync } from 'node:fs'; import { createHash } from 'node:crypto'; import { execFileSync } from 'node:child_process'; import { join, dirname } from 'node:path'; import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..'); const fail = (m) => { console.error('check_package: ' + m); process.exit(1); };
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');
const man = JSON.parse(readFileSync(join(root, 'models/manifest.json'), 'utf8'));
for (const [k, m] of Object.entries(man.models)) { const f = join(root, 'models', m.file); if (!existsSync(f)) fail(`missing ${m.file}`); if (sha(f) !== m.sha256) fail(`${k}: sha256 mismatch`); }
if (sha(join(root, 'models/registry.json')) !== man.registry_sha256) fail('registry sha mismatch');
const bin = join(root, 'native/bin/ghi-input'); if (!existsSync(bin)) fail('native helper missing: run npm run build:native');
if (readFileSync(bin + '.sha256', 'utf8').split(/\s+/)[0] !== sha(bin)) fail('native helper sha mismatch');
if (process.platform === 'darwin') { const info = execFileSync('lipo', ['-info', bin]).toString(); if (!/arm64/.test(info) || !/x86_64/.test(info)) fail('native helper is not universal'); execFileSync('codesign', ['--verify', bin]); }
if (!existsSync(join(root, 'dist/cli.js'))) fail('dist missing'); console.log('check_package: ok');
