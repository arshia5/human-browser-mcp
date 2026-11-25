"""Dev-time only: convert the release bundle to ONNX and validate parity against the ORIGINAL PyTorch/sklearn code.
Never modifies originals. Writes models/*.onnx, fixtures/*.json, models/manifest.json.
Run from the repo root: .venv/bin/python mcp-server/scripts/export_models.py   (needs training/artifacts/usable_models; see training/README.md)
"""
import sys, json, hashlib, time, resource, platform
from pathlib import Path
ROOT = Path(__file__).resolve().parents[2]            # repository root
TRAIN = ROOT / 'training'                              # stage 1: Python training code + trained bundle
sys.path.insert(0, str(TRAIN))
import numpy as np, torch, onnx, onnxruntime as ort
from torch import nn
from human_motion.runtime import InteractionModels
from human_motion.density import ConditionalFunctionalKernel
from human_motion.tempo import TempoMixtureAR

BUNDLE = TRAIN / 'artifacts/usable_models'
OUT = ROOT / 'mcp-server/models'; FIX = ROOT / 'mcp-server/fixtures'
OUT.mkdir(exist_ok=True); FIX.mkdir(exist_ok=True)
sha = lambda p: hashlib.sha256(Path(p).read_bytes()).hexdigest()

class KernelSampler(nn.Module):
    """Tensor re-expression of ConditionalFunctionalKernel.sample with the three random draws as explicit inputs."""
    def __init__(self, d, neighbors):
        super().__init__()
        self.K = min(neighbors, len(d['X']))
        for n in ['X', 'C', 'cm', 'cs']: self.register_buffer(n, torch.tensor(d[n], dtype=torch.float32))
        self.register_buffer('Cn', (self.C - self.cm) / self.cs)
        self.register_buffer('shape_indices', torch.tensor(d['shape_indices'], dtype=torch.int64))
        self.slope = float(d['duration_slope'])
    def forward(self, cond, u_choice, j_pick, alpha):
        c = (cond - self.cm) / self.cs
        dist2 = ((c[:, None, :] - self.Cn[None]) ** 2).sum(-1)
        d2, inds = torch.topk(dist2, self.K, dim=1, largest=False, sorted=True)
        dist = torch.sqrt(d2)
        bw = torch.clamp(dist[:, -1], min=0.05)
        w = torch.exp(-0.5 * (dist / bw[:, None]) ** 2); w = w / w.sum(1, keepdim=True)
        chosen = torch.clamp((u_choice[:, None] > torch.cumsum(w, 1)).sum(1), max=self.K - 1)
        i = torch.gather(inds, 1, chosen[:, None])[:, 0]
        ncols = self.shape_indices.shape[1]
        j = torch.index_select(self.shape_indices.reshape(-1), 0, i * ncols + j_pick)
        a = alpha[:, None]
        out = (1 - a) * torch.index_select(self.X, 0, i) + a * torch.index_select(self.X, 0, j)
        ci = torch.index_select(self.C[:, 0], 0, i); cj = torch.index_select(self.C[:, 0], 0, j)
        adj = self.slope * (cond[:, 0] - ((1 - alpha) * ci + alpha * cj))
        return torch.cat([out[:, :-1], (out[:, -1] + adj)[:, None]], 1)

def draws(rng, n, shape_k, blend):
    return (rng.random(n).astype(np.float32), rng.integers(0, shape_k, n).astype(np.int64),
            rng.uniform(.01, blend, n).astype(np.float32))

def export(module, args, path, names, outs, dyn):
    torch.onnx.export(module, args, str(path), input_names=names, output_names=outs, dynamic_axes=dyn, opset_version=17, dynamo=False)
    onnx.checker.check_model(onnx.load(str(path)))

def main():
    models = InteractionModels(BUNDLE)
    manifest = {'schema': 'ghi.model_manifest.v1', 'manifest_version': '1.0.0', 'source_bundle': 'training/artifacts/usable_models', 'models': {}, 'not_converted': []}
    report = {}
    for kind in ['mouse', 'scroll']:
        d = np.load(BUNDLE / f'{kind}_model.npz', allow_pickle=False)
        orig: ConditionalFunctionalKernel = getattr(models, f'{kind}_model')
        cfg = orig.config
        mod = KernelSampler(d, cfg['neighbors']).eval()
        k = d['C'].shape[1]
        sample_cond = torch.tensor(d['C'][:2]); dr = [torch.tensor(x) for x in draws(np.random.default_rng(0), 2, cfg['shape_neighbors'], cfg['blend'])]
        path = OUT / f'{kind}_sampler.onnx'
        export(mod, (sample_cond, *dr), path, ['cond', 'u_choice', 'j_pick', 'alpha'], ['trajectory'],
               {'cond': {0: 'n'}, 'u_choice': {0: 'n'}, 'j_pick': {0: 'n'}, 'alpha': {0: 'n'}, 'trajectory': {0: 'n'}})
        sess = ort.InferenceSession(str(path), providers=['CPUExecutionProvider'])
        rng = np.random.default_rng(7); worst = 0.; cases = []; n_tied = 0; n_rows = 0
        lo, hi = d['C'].min(0), d['C'].max(0)
        for t in range(40):
            n = int(rng.integers(1, 6)); cond = rng.uniform(lo, hi, (n, k)).astype(np.float32)
            seed = int(rng.integers(0, 2**31))
            # Reference: ORIGINAL sample() with seed; reproduce its draw order to feed ONNX identically.
            ref = orig.sample(cond, seed=seed)
            u, jp, al = draws(np.random.default_rng(seed), n, cfg['shape_neighbors'], cfg['blend'])
            # original uses rng.integers(0, shape_indices.shape[1]) -> same as shape_k when shape_neighbors==12
            got = sess.run(None, {'cond': cond, 'u_choice': u, 'j_pick': jp, 'alpha': al})[0]
            dist, _ = orig.cneighbors.kneighbors((cond - orig.cm) / orig.cs)
            tied = (np.diff(dist, axis=1) < 1e-6).any(1)  # equal-distance neighbours: order is arbitrary in sklearn and ORT alike
            n_tied += int(tied.sum()); n_rows += n
            assert np.isfinite(got).all()
            if (~tied).any(): worst = max(worst, float(np.abs(ref - got)[~tied].max()))
            if t < 6: cases.append({'cond': cond.tolist(), 'u': u.tolist(), 'j': jp.tolist(), 'alpha': al.tolist(), 'expected': ref.tolist()})
        assert worst < 1e-4, f'{kind} parity failed: {worst}'
        # benchmark
        cond = d['C'][:1].astype(np.float32); u, jp, al = draws(np.random.default_rng(1), 1, cfg['shape_neighbors'], cfg['blend'])
        ts = []
        for _ in range(30):
            t0 = time.perf_counter(); sess.run(None, {'cond': cond, 'u_choice': u, 'j_pick': jp, 'alpha': al}); ts.append((time.perf_counter() - t0) * 1000)
        report[kind] = {'max_abs_diff_untied_rows': worst, 'rows_compared': n_rows, 'rows_with_tied_neighbour_distances_checked_for_validity_only': n_tied, 'trials': 40, 'latency_ms_p50': float(np.percentile(ts, 50)), 'latency_ms_p95': float(np.percentile(ts, 95))}
        (FIX / f'{kind}_parity.json').write_text(json.dumps(cases))
        manifest['models'][kind] = {'version': f'{kind}-sampler-1.0.0', 'file': path.name, 'source': f'{kind}_model.npz', 'source_sha256': sha(BUNDLE / f'{kind}_model.npz'), 'sha256': sha(path),
            'bytes': path.stat().st_size, 'format': 'onnx opset 17', 'inputs': ['cond[n,%d]' % k, 'u_choice[n]', 'j_pick[n]', 'alpha[n]'], 'outputs': ['trajectory[n,%d]' % d['X'].shape[1]],
            'config': {kk: float(v) for kk, v in zip(['neighbors', 'blend', 'shape_neighbors', 'seed'], d['config'])},
            'note': 'kNN sampler re-expressed as tensor ops; random draws are explicit inputs. Original is non-neural.', 'parity': report[kind]}
    # typing
    p = torch.load(BUNDLE / 'typing_model.pt', map_location='cpu', weights_only=True)
    net = TempoMixtureAR(**p['config']); net.load_state_dict(p['state']); net.eval()
    path = OUT / 'typing_tempo.onnx'
    export(net, (torch.randint(1, 96, (1, 5, 2)),), path, ['pairs'], ['logw', 'mu', 'sd', 'phi'],
           {'pairs': {0: 'b', 1: 'len'}, 'logw': {0: 'b', 1: 'len'}, 'mu': {0: 'b', 1: 'len'}, 'sd': {0: 'b', 1: 'len'}, 'phi': {0: 'b', 1: 'len'}})
    sess = ort.InferenceSession(str(path), providers=['CPUExecutionProvider'])
    allp = torch.tensor([[[a, b] for a in range(1, 96) for b in range(1, 96)]])  # ord-31 for 32..126 => 1..95
    with torch.no_grad(): ref = [v.numpy() for v in net(allp)]
    got = sess.run(None, {'pairs': allp.numpy()})
    worst = max(float(np.abs(r - g).max()) for r, g in zip(ref, got)); assert worst < 1e-4, worst
    # variable lengths
    for L in [1, 2, 17, 300]:
        pr = torch.randint(1, 96, (2, L, 2))
        with torch.no_grad(): r2 = [v.numpy() for v in net(pr)]
        g2 = sess.run(None, {'pairs': pr.numpy()}); worst = max(worst, max(float(np.abs(a - b).max()) for a, b in zip(r2, g2)))
    assert worst < 1e-4, worst
    ts = []
    pr = allp[:, :200].numpy()
    for _ in range(30):
        t0 = time.perf_counter(); sess.run(None, {'pairs': pr}); ts.append((time.perf_counter() - t0) * 1000)
    styles = p['styles'].numpy()
    (OUT / 'typing_styles.json').write_text(json.dumps({'columns': ['log_mean', 'log_scale', 'count'], 'styles': styles.tolist()}))
    # AR sampling fixture: record draws (component uniform + normal) and expected output from original sample_tempo logic
    text = 'Hello, World! 123'; idx = 3; rng = np.random.default_rng(99)
    pairs = torch.tensor([[[ord(a) - 31, ord(b) - 31] for a, b in zip(text, text[1:])]])
    with torch.no_grad(): logw, mu, sd, phi = [v[0].numpy() for v in net(pairs)]
    mean, scale = map(float, styles[idx, :2]); previous = mean; out = [0.]; recs = []
    for i in range(len(text) - 1):
        wts = np.exp(logw[i].astype(np.float64)); wts /= wts.sum(); u = float(rng.random()); k = int(np.searchsorted(np.cumsum(wts), u, side='right')); k = min(k, len(wts) - 1)
        z = float(rng.normal()); recs.append([u, z])
        current = mean + scale * mu[i, k] + phi[i, k] * (previous - mean) + scale * sd[i, k] * z
        previous = float(np.clip(current, np.log(.005), np.log(10))); out.append(float(np.exp(previous)))
    (FIX / 'typing_ar.json').write_text(json.dumps({'text': text, 'style_index': idx, 'draws': recs, 'expected_delays': out}))
    manifest['models']['typing'] = {'version': 'typing-tempo-1.0.0', 'file': path.name, 'source': 'typing_model.pt', 'source_sha256': sha(BUNDLE / 'typing_model.pt'), 'sha256': sha(path), 'bytes': path.stat().st_size,
        'format': 'onnx opset 17', 'inputs': ['pairs[b,len,2] int64 (ord-31)'], 'outputs': ['logw', 'mu', 'sd', 'phi'], 'styles_file': 'typing_styles.json', 'styles_sha256': sha(OUT / 'typing_styles.json'),
        'scope': 'printable ASCII only', 'note': 'AR sampling loop is implemented in TypeScript.',
        'parity': {'max_abs_diff': worst, 'all_ascii_pairs': 95 * 95, 'latency_ms_p50': float(np.percentile(ts, 50)), 'latency_ms_p95': float(np.percentile(ts, 95))}}
    # PCHIP fixtures
    from scipy.interpolate import PchipInterpolator
    r = np.random.default_rng(5); fx = []
    for n in [3, 4, 8, 64]:
        x = np.cumsum(r.uniform(.05, 1, n)); y = np.cumsum(r.normal(size=n)); q = np.linspace(x[0], x[-1], 50)
        fx.append({'x': x.tolist(), 'y': y.tolist(), 'q': q.tolist(), 'expected': PchipInterpolator(x, y)(q).tolist()})
    x = np.linspace(0, 1, 64); y = np.cumsum(r.normal(size=(64, 2)), 0); q = np.linspace(0, 1, 200)
    fx.append({'x': x.tolist(), 'y': y[:, 0].tolist(), 'q': q.tolist(), 'expected': PchipInterpolator(x, y[:, 0])(q).tolist()})
    (FIX / 'pchip.json').write_text(json.dumps(fx))
    # registry copy (runtime parameters only)
    reg = json.loads((BUNDLE / 'registry.json').read_text())
    (OUT / 'registry.json').write_text(json.dumps({k: reg[k] for k in ['mouse', 'scroll', 'typing']}, indent=1))
    manifest['registry_sha256'] = sha(OUT / 'registry.json')
    manifest['not_converted'] = [
        {'file': str(p.relative_to(ROOT)), 'reason': 'superseded baseline (CVAE/flow/MDN/smoke); not a release default'}
        for p in sorted(TRAIN.glob('artifacts/**/*.pt')) if p.name != 'typing_model.pt' and 'usable_models' not in str(p)]
    manifest['environment'] = {'torch': torch.__version__, 'onnx': onnx.__version__, 'onnxruntime': ort.__version__, 'platform': platform.platform()}
    manifest['licensing'] = {'mouse': 'ABCurves CC BY 4.0 (derived trajectories)', 'scroll': 'EOTT-derived centers; redistribution terms unclear (see LICENSING.md)',
                             'typing': '136M Keystrokes: research/non-commercial with attribution'}
    (OUT / 'manifest.json').write_text(json.dumps(manifest, indent=1))
    print(json.dumps({k: v.get('parity') for k, v in manifest['models'].items()}, indent=1))
main()
