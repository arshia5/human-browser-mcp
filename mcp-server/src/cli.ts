#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { BrowserObserver } from './observe/browser.js';
import { InputController } from './native/controller.js';
import { NativeProvider } from './native/nativeProvider.js';
import { SimulationProvider } from './native/simProvider.js';
import { InteractionModels } from './models/runtime.js';
import { Engine, DEFAULT_CONFIG } from './actions/engine.js';
import { createServer, VERSION } from './mcp/server.js';

const HELP = `human-browser-mcp ${VERSION}
Usage: human-browser-mcp [options]
  --authorize-input        Allow native browser interaction (also HBM_AUTHORIZE_INPUT=1). Without it only observation tools work.
  --allow-domain <host>    Restrict interaction to this domain (repeatable; also HBM_ALLOW_DOMAINS=a.com,b.com)
  --allow-address-bar         Allow navigate to type URLs into the browser address bar (default: navigate only by clicking links)
  --allow-degraded-detection  Permit interaction even when physical-input detection (Input Monitoring event tap) is unavailable (best-effort only)
  --simulate               Use the simulation input provider (no real OS input)
  --cdp <endpoint>         Attach to an already running browser (loopback only)
  --deadline-ms <n>        Default per-action deadline (default 30000)
  --max-actions <n>        Default per-action input-action limit (default 50)
  --time-scale <n>         Speed multiplier for replayed human timing (default 1; >1 only for testing)
  --seed <n>               Seed for model sampling
  --version | --help`;
function parse(argv: string[]) {
  const o = { authorize: process.env.HBM_AUTHORIZE_INPUT === '1', domains: (process.env.HBM_ALLOW_DOMAINS ?? '').split(',').filter(Boolean), simulate: false, degraded: false, addressBar: false, cdp: undefined as string | undefined, deadlineMs: 30000, maxActions: 50, timeScale: 1, seed: undefined as number | undefined };
  for (let i = 0; i < argv.length; i++) { const a = argv[i], next = () => argv[++i];
    if (a === '--authorize-input') o.authorize = true; else if (a === '--allow-domain') o.domains.push(next()); else if (a === '--simulate') o.simulate = true; else if (a === '--allow-degraded-detection') o.degraded = true; else if (a === '--allow-address-bar') o.addressBar = true; else if (a === '--cdp') o.cdp = next();
    else if (a === '--deadline-ms') o.deadlineMs = Number(next()); else if (a === '--max-actions') o.maxActions = Number(next()); else if (a === '--time-scale') o.timeScale = Number(next()); else if (a === '--seed') o.seed = Number(next());
    else if (a === '--version') { console.log(VERSION); process.exit(0); } else if (a === '--help' || a === '-h') { console.log(HELP); process.exit(0); } else { process.stderr.write(`Unknown option ${a}\n${HELP}\n`); process.exit(2); } }
  for (const [k, v] of [['deadline-ms', o.deadlineMs], ['max-actions', o.maxActions], ['time-scale', o.timeScale]] as const) if (!Number.isFinite(v) || v <= 0) { process.stderr.write(`Invalid --${k}\n`); process.exit(2); }
  return o;
}
async function main() {
  const o = parse(process.argv.slice(2)); const log = (m: string) => process.stderr.write(`[human-browser-mcp] ${m}\n`);
  if (process.platform !== 'darwin' && !o.simulate) { log(`Native input supports macOS only (platform ${process.platform}); use --simulate for observation-only/simulated operation.`); }
  const provider = o.simulate || process.platform !== 'darwin' ? new SimulationProvider() : new NativeProvider(); const controller = new InputController(provider);
  const models = await InteractionModels.load(); const observer = new BrowserObserver();
  const engine = new Engine(observer, controller, models, { ...DEFAULT_CONFIG, authorizeInput: o.authorize, allowDegradedDetection: o.degraded, allowAddressBar: o.addressBar, allowedDomains: o.domains.length ? o.domains : undefined, timeScale: o.timeScale, seed: o.seed, limits: { ...DEFAULT_CONFIG.limits, deadlineMs: o.deadlineMs, maxActions: o.maxActions } });
  const children: import('node:child_process').ChildProcess[] = [];
  try { await controller.start(); } catch (e) { log(`Native input unavailable: ${(e as Error).message}. Observation tools still work.`); }
  if (o.cdp) { try { await observer.connect(o.cdp); log(`attached to ${o.cdp}`); } catch (e) { log(`could not attach: ${(e as Error).message}`); } }
  const server = createServer({ engine, observer, controller, models, mode: provider.simulated ? 'simulation' : 'native', children });
  let closing = false; const shutdown = async (why: string) => { if (closing) return; closing = true; log(`shutting down (${why})`); try { await controller.cancelAll('shutdown'); await controller.stop(); } catch {} for (const c of children) try { c.kill('SIGTERM'); } catch {} try { await observer.disconnect(); } catch {} process.exit(0); };
  process.on('SIGINT', () => void shutdown('SIGINT')); process.on('SIGTERM', () => void shutdown('SIGTERM')); process.stdin.on('end', () => void shutdown('stdin closed'));
  process.on('uncaughtException', (e) => { log(`uncaught: ${e.message}`); void controller.cancelAll('internal_error'); }); process.on('unhandledRejection', (e) => log(`unhandled rejection: ${String(e)}`));
  await server.connect(new StdioServerTransport()); log(`ready (${provider.simulated ? 'simulation' : 'native'} input, interaction ${o.authorize ? 'AUTHORIZED' : 'not authorized'})`);
}
main().catch((e) => { process.stderr.write(`fatal: ${e?.stack ?? e}\n`); process.exit(1); });
