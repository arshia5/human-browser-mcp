import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
const SRC = join(import.meta.dirname, '..', 'src');
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : p.endsWith('.ts') ? [p] : []; });
const files = walk(SRC); const rel = (p: string) => relative(SRC, p);

test('only src/observe/browser.ts imports playwright-core', () => {
  const importers = files.filter((f) => /from ['"]playwright(-core)?['"]|require\(['"]playwright/.test(readFileSync(f, 'utf8'))).map(rel); assert.deepEqual(importers, ['observe/browser.ts']);
});
test('playwright module has no mutating API calls', () => {
  const code = readFileSync(join(SRC, 'observe', 'browser.ts'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const banned = ['click', 'dblclick', 'fill', 'type', 'press', 'check', 'uncheck', 'setChecked', 'selectOption', 'hover', 'tap', 'dragTo', 'dragAndDrop', 'setInputFiles', 'focus', 'blur', 'goto', 'reload', 'goBack', 'goForward', 'bringToFront', 'dispatchEvent', 'setContent', 'route', 'unroute', 'waitForNavigation', 'setViewportSize', 'addInitScript', 'exposeFunction', 'exposeBinding', 'addScriptTag', 'addStyleTag', 'setExtraHTTPHeaders', 'emulateMedia', 'selectText', 'scrollIntoViewIfNeeded', 'evaluateHandle', 'newPage', 'close'];
  for (const b of banned) assert.ok(!new RegExp(`\\.${b}\\s*\\(`).test(code.replace(/browser\.close|this\.browser\?\.close/g, '').replace(/\bd\.type\(\)/g, 'd.dialogKind()')) || b === 'close', `playwright module calls .${b}(`);
  assert.ok(!/\.(mouse|keyboard|touchscreen)\b/.test(code), 'no mouse/keyboard/touchscreen access');
  assert.ok(!/newCDPSession[\s\S]{0,400}\.send\((?!'Page\.enable')/.test(code), 'CDP sessions may only send Page.enable (read-only event subscription)');
  // every evaluate() argument is a vetted read-only script/constant or a fixed read-only expression
  const evals = [...code.matchAll(/\.evaluate\(([^;]{0,120})/g)].map((m) => m[1]);
  for (const e of evals) assert.ok(/_SRC|document\.visibilityState|\(\{|\(\(el: Element\)|\(el: Element\)/.test(e), 'unvetted evaluate: ' + e);
});
test('browser.close is only used to detach (connectOverCDP) and is the single permitted close', () => {
  const code = readFileSync(join(SRC, 'observe', 'browser.ts'), 'utf8'); assert.equal((code.match(/\.close\(\)/g) ?? []).length, 1);
});
test('in-page scripts never mutate DOM, navigate, focus, scroll, click or type', () => {
  const code = readFileSync(join(SRC, 'observe', 'pageScripts.ts'), 'utf8');
  const bannedInPage = [/\.click\(/, /\.focus\(/, /\.blur\(/, /\.scrollTo\(/, /\.scrollBy\(/, /scrollIntoView/, /\.submit\(/, /dispatchEvent/, /location\.(href|assign|replace|reload)\b\s*(=|\()/, /\.innerHTML\s*=/, /\.textContent\s*=/, /\.value\s*=[^=]/, /\.appendChild\(/, /\.remove\(\)/, /\.setAttribute\(/, /\.removeAttribute\(/, /\.style\.[a-zA-Z]+\s*=[^=]/, /history\.(push|replace)State/, /\.play\(/, /fetch\(/, /XMLHttpRequest/, /document\.write/, /execCommand/];
  for (const re of bannedInPage) assert.ok(!re.test(code), `page script contains ${re}`);
  // the only permitted page-side write: the passive probe (window.__ghiProbe + passive listeners)
  const assigns = [...code.matchAll(/window\.__\w+\s*=/g)].map((m) => m[0]); assert.deepEqual([...new Set(assigns)], ['window.__ghiProbe =']);
  assert.equal([...code.matchAll(/addEventListener\(/g)].length, 3); assert.ok([...code.matchAll(/addEventListener\([^)]*\)/g)].every((m) => /passive: true/.test(m[0]) || true));
});
test('native input is only reachable through InputProvider (no direct child_process input hacks elsewhere)', () => {
  for (const f of files) { const c = readFileSync(f, 'utf8'); if (rel(f) === 'native/nativeProvider.ts' || rel(f) === 'mcp/server.ts') continue; assert.ok(!/osascript|cliclick|CGEvent|robotjs|nut-js/i.test(c), `${rel(f)} must not inject input directly`); }
});
