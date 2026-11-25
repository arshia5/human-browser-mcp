import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { startSite, launchChrome, sleep } from './helpers.ts';

const ROOT = join(import.meta.dirname, '..'); const CLI = join(ROOT, 'dist', 'cli.js');
let site: any, chrome: any; const opened: Client[] = [];
before(async () => { execFileSync('npx', ['tsc', '-p', 'tsconfig.json'], { cwd: ROOT, stdio: 'pipe' }); site = await startSite(); chrome = await launchChrome(site.url + '/form.html'); await sleep(300); });
after(async () => { for (const c of opened) await c.close().catch(() => {}); chrome.kill(); await site.close(); });
async function connect(args: string[] = ['--simulate']) { const t = new StdioClientTransport({ command: 'node', args: [CLI, ...args], stderr: 'pipe' }); const c = new Client({ name: 'test', version: '1' }); await c.connect(t); opened.push(c); return { c, t }; }
const J = (r: any) => JSON.parse(r.content[0].text);

test('initialize + tools/list: typed schemas, descriptions, annotations', async () => {
  const { c } = await connect(); assert.equal(c.getServerVersion()?.name, 'human-browser-mcp'); assert.ok(c.getServerCapabilities()?.tools); assert.ok(c.getInstructions()?.includes('UNTRUSTED'));
  const { tools } = await c.listTools(); const names = tools.map((t) => t.name);
  for (const n of ['browser_connect', 'browser_launch', 'tabs_list', 'page_snapshot', 'accessibility_tree', 'element_geometry', 'document_geometry', 'scroll_state', 'calibrate', 'click', 'type_text', 'scroll', 'scroll_to', 'find_elements', 'inspect_scroll', 'press_key', 'navigate', 'stop', 'resume', 'status', 'permission_diagnostics', 'health_check', 'model_status', 'model_benchmark']) assert.ok(names.includes(n), 'missing tool ' + n);
  for (const t of tools) { assert.ok(t.description && t.description.length > 20, t.name); assert.equal(t.inputSchema.type, 'object'); assert.ok(t.annotations, t.name); }
  assert.equal(tools.find((t) => t.name === 'click')!.annotations!.readOnlyHint, false); assert.equal(tools.find((t) => t.name === 'page_snapshot')!.annotations!.readOnlyHint, true); await c.close();
});
test('status/health/model tools return structured consistent results', async () => {
  const { c } = await connect(); for (const n of ['status', 'health_check', 'model_status', 'permission_diagnostics']) { const r: any = await c.callTool({ name: n, arguments: {} }); const o = J(r); assert.equal(o.status, 'ok', n + JSON.stringify(o)); assert.ok(o.actionId.startsWith('act_') && typeof o.durationMs === 'number' && Array.isArray(o.warnings) && o.state, n); assert.deepEqual(r.structuredContent.status, 'ok'); }
  const m = J(await c.callTool({ name: 'model_status', arguments: {} })); assert.ok(m.data.models.mouse.verified && m.data.models.typing.sha256.length === 64);
  const b = J(await c.callTool({ name: 'model_benchmark', arguments: { iterations: 5 } })); assert.ok(b.data.mouse.p95Ms < 100 && b.data.typing.p95Ms < 100); await c.close();
});
test('interaction refused without authorization (structured error, isError)', async () => {
  const { c } = await connect(); const r: any = await c.callTool({ name: 'click', arguments: { target: { text: 'Go' } } }); assert.equal(r.isError, true); const o = J(r); assert.equal(o.status, 'failed'); assert.equal(o.error.code, 'NOT_AUTHORIZED'); await c.close();
});
test('schema violations and unknown tools are protocol errors', async () => {
  const { c } = await connect(); const bad: any = await c.callTool({ name: 'page_snapshot', arguments: { maxElements: 0 } }).catch((e) => e); assert.ok(bad.isError === true || bad instanceof Error, 'rejects invalid args'); const unk: any = await c.callTool({ name: 'nope', arguments: {} }).catch((e) => e); assert.ok(unk.isError === true || unk instanceof Error); await c.close();
});
test('non-loopback CDP endpoint refused; no browser => BROWSER_DISCONNECTED', async () => {
  const { c } = await connect(); let o = J(await c.callTool({ name: 'browser_connect', arguments: { endpoint: 'http://example.com:9222' } })); assert.equal(o.error.code, 'NOT_AUTHORIZED'); o = J(await c.callTool({ name: 'tabs_list', arguments: {} })); assert.equal(o.error.code, 'BROWSER_DISCONNECTED'); await c.close();
});
test('observation over MCP against a real browser (read-only tools)', async () => {
  const { c } = await connect(['--simulate', '--cdp', chrome.endpoint.replace(/^ws:\/\/([^/]+)\/.*/, 'http://$1')]); await sleep(500);
  const tabs = J(await c.callTool({ name: 'tabs_list', arguments: {} })); assert.equal(tabs.status, 'ok'); assert.ok(tabs.data.tabs[0].url.endsWith('/form.html'));
  const snap = J(await c.callTool({ name: 'page_snapshot', arguments: { maxElements: 50 } })); assert.ok(snap.data.elements.some((e: any) => e.id === 'name')); assert.equal(snap.untrustedContent, true);
  const ref = snap.data.elements.find((e: any) => e.id === 'name').ref; const g = J(await c.callTool({ name: 'element_geometry', arguments: { ref } })); assert.ok(g.data.topCenter);
  const a = J(await c.callTool({ name: 'accessibility_tree', arguments: {} })); assert.ok(a.data.yaml.includes('textbox')); assert.equal(J(await c.callTool({ name: 'document_geometry', arguments: {} })).status, 'ok'); assert.equal(J(await c.callTool({ name: 'scroll_state', arguments: {} })).status, 'ok');
  const h = J(await c.callTool({ name: 'health_check', arguments: {} })); assert.equal(h.data.browserConnected, true); await c.close();
});
test('authorized click with simulation provider but no OS: calibration fails safely, nothing clicked', async () => {
  const { c } = await connect(['--simulate', '--authorize-input', '--time-scale', '20', '--cdp', chrome.endpoint.replace(/^ws:\/\/([^/]+)\/.*/, 'http://$1')]); await sleep(500);
  const snap = J(await c.callTool({ name: 'page_snapshot', arguments: { maxElements: 50 } })); const ref = snap.data.elements.find((e: any) => e.id === 'name').ref;
  const r: any = await c.callTool({ name: 'click', arguments: { ref } }); const o = J(r); assert.equal(o.status, 'failed'); assert.equal(o.error.code, 'CALIBRATION_FAILED', JSON.stringify(o)); assert.equal(J(await c.callTool({ name: 'status', arguments: {} })).data.state, 'FAILED'); await c.close();
});
test('stop then resume protocol; resume requires literal confirm=true', async () => {
  const { c } = await connect(['--simulate', '--authorize-input']); let o = J(await c.callTool({ name: 'stop', arguments: {} })); assert.equal(o.data.stopped, true); let s = J(await c.callTool({ name: 'status', arguments: {} })); assert.equal(s.data.cancelled, true); assert.equal(s.data.state, 'CANCELLED');
  const bad: any = await c.callTool({ name: 'resume', arguments: { confirm: false } }).catch((e) => e); assert.ok(bad.isError === true || bad instanceof Error); o = J(await c.callTool({ name: 'resume', arguments: { confirm: true } })); assert.equal(o.status, 'ok'); s = J(await c.callTool({ name: 'status', arguments: {} })); assert.equal(s.data.cancelled, false); await c.close();
});
test('process exits cleanly when stdin closes', async () => {
  const { c, t } = await connect(); const pid = (t as any)._process?.pid; await c.close(); await sleep(800); if (pid) assert.throws(() => process.kill(pid, 0), /ESRCH/);
});

test('elicitation: with a capable client the HUMAN approves resume; the model flag alone is not enough', async () => {
  const t = new StdioClientTransport({ command: 'node', args: [CLI, '--simulate', '--authorize-input'], stderr: 'pipe' }); const c = new Client({ name: 'elicit', version: '1' }, { capabilities: { elicitation: {} } }); opened.push(c);
  let answer = false; let asked = 0; c.setRequestHandler(ElicitRequestSchema, async () => { asked++; return { action: 'accept', content: { approve: answer } }; }); await c.connect(t);
  await c.callTool({ name: 'stop', arguments: {} }); let o = J(await c.callTool({ name: 'resume', arguments: { confirm: true } })); assert.equal(o.error?.code, 'NOT_AUTHORIZED', 'human declined'); assert.equal(asked, 1);
  assert.equal(J(await c.callTool({ name: 'status', arguments: {} })).data.cancelled, true, 'still latched'); answer = true; o = J(await c.callTool({ name: 'resume', arguments: { confirm: true } })); assert.equal(o.status, 'ok'); assert.equal(asked, 2); await c.close();
});
test('agent documentation: instructions carry the quickstart and the full guide is readable as an MCP resource', async () => {
  const { c } = await connect(); try {
    const ins = (c as any).getInstructions?.() as string; assert.ok(ins && /LOOP:/.test(ins) && /NEVER scroll to an element yourself/.test(ins) && /resource guide:\/\/human-browser-mcp\/agent-guide/.test(ins), 'instructions');
    const list: any = await c.listResources(); assert.ok(list.resources.some((r: any) => r.uri === 'guide://human-browser-mcp/agent-guide'), JSON.stringify(list));
    const r: any = await c.readResource({ uri: 'guide://human-browser-mcp/agent-guide' }); const t = r.contents[0].text as string; assert.match(t, /Quick start/); assert.match(t, /AMBIGUOUS_TARGET/);
    // every tool the server registers is documented in the guide
    const tools = (await c.listTools()).tools.map((x: any) => x.name); const missing = tools.filter((n: string) => !t.includes('`' + n)); assert.deepEqual(missing, [], 'tools missing from AGENT_GUIDE.md: ' + missing.join(','));
    const src = (await import('node:fs')).readFileSync(new URL('../src/core/result.ts', import.meta.url), 'utf8'); const codes = [...src.slice(0, src.indexOf('export class')).matchAll(/'([A-Z_]{4,})'/g)].map((m) => m[1]); const undocumented = codes.filter((k) => !t.includes(k)); assert.deepEqual(undocumented, [], 'error codes missing from AGENT_GUIDE.md: ' + undocumented.join(','));
  } finally { await c.close(); }
});
