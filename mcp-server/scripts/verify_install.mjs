// Usage: node scripts/verify_install.mjs <dir containing node_modules/human-browser-mcp>
// Spawns the INSTALLED package's bin over stdio and exercises initialize, tools/list and offline tools.
import { Client } from '@modelcontextprotocol/sdk/client/index.js'; import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'; import { join } from 'node:path'; import { existsSync } from 'node:fs';
const dir = process.argv[2]; if (!dir) { console.error('usage: verify_install.mjs <install dir>'); process.exit(2); }
const bin = join(dir, 'node_modules', 'human-browser-mcp', 'dist', 'cli.js'); if (!existsSync(bin)) { console.error('not installed: ' + bin); process.exit(2); }
const t = new StdioClientTransport({ command: process.execPath, args: process.env.VERIFY_NATIVE === '1' ? [bin] : [bin, '--simulate'], cwd: dir, stderr: 'pipe' }); const c = new Client({ name: 'install-verify', version: '1' }); await c.connect(t);
const J = (r) => JSON.parse(r.content[0].text); const out = { server: c.getServerVersion(), tools: (await c.listTools()).tools.length };
const m = J(await c.callTool({ name: 'model_status', arguments: {} })); const b = J(await c.callTool({ name: 'model_benchmark', arguments: { iterations: 10 } })); const h = J(await c.callTool({ name: 'health_check', arguments: {} })); const p = J(await c.callTool({ name: 'permission_diagnostics', arguments: {} }));
out.models = Object.fromEntries(Object.entries(m.data.models).map(([k, v]) => [k, v.verified])); out.benchmark = { mouseP95Ms: +b.data.mouse.p95Ms.toFixed(3), scrollP95Ms: +b.data.scroll.p95Ms.toFixed(3), typingP95Ms: +b.data.typing.p95Ms.toFixed(3), rssMiB: Math.round(b.data.rssMiB) }; out.health = { nativeHelperAlive: h.data.nativeHelperAlive, state: h.data.state }; out.provider = p.data.provider;
await c.close(); console.log(JSON.stringify(out, null, 1)); if (out.tools < 20 || !Object.values(out.models).every(Boolean)) process.exit(1);
