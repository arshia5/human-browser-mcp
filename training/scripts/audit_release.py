"""Audit deliverables against source arrays and actual executed outputs.

This supplements, rather than replaces, runtime tests and visual PDF review.
Mouse evidence remains internal population CV, with the failed fold retained.
"""
from pathlib import Path
import sys,json,hashlib,datetime
import numpy as np
import nbformat
from pypdf import PdfReader
from scipy.stats import ks_2samp
ROOT=Path(__file__).resolve().parents[1]; sys.path.insert(0,str(ROOT))
def read(p): return json.loads((ROOT/p).read_text())
def sha(p):
 with p.open('rb') as f: return hashlib.file_digest(f,'sha256').hexdigest()
bundle=ROOT/'artifacts/usable_models'; registry=read('artifacts/usable_models/registry.json')
assert registry['status']=='verified'
for kind in ['mouse','scroll','typing']:
 assert sha(bundle/registry[kind]['file'])==registry[kind]['sha256']
 assert (bundle/registry[kind]['evidence']).exists()
assert sha(bundle/'runtime_checks.json')==registry['runtime_checks_sha256']
assert read('artifacts/usable_models/runtime_checks.json')['checks_passed']
assert read('artifacts/usable_models/boundary_checks.json')['checks_passed']

state=read('artifacts/pointing_v3/preparation_state.json')
assert len(state['sessions'])==116 and not state['quarantined']
arrays=[np.load(row['prepared']) for row in state['sessions'].values()]
X=np.concatenate([d['X'] for d in arrays]); C=np.concatenate([d['C'] for d in arrays]); G=np.concatenate([d['groups'] for d in arrays])
assert len(X)==40832 and len(set(G))==101
deployment=np.load(bundle/'mouse_model.npz'); np.testing.assert_array_equal(X,deployment['X']); np.testing.assert_array_equal(C,deployment['C'])
cv=read('artifacts/pointing_v3/nested_rendered/results.json'); outer=cv['plan']['outer_subjects']; assert len(set(sum(outer,[])))==101
all_indices=[]; real=[]; generated=[]
users=np.unique(G); np.random.default_rng(2027).shuffle(users)
for f,held in enumerate(outer):
 remaining=np.array([u for u in users if u not in held]); np.random.default_rng(2027+f).shuffle(remaining)
 tr=np.flatnonzero(np.isin(G,remaining[15:])); va=np.flatnonzero(np.isin(G,remaining[:15]))
 foldmodel=np.load(ROOT/f'artifacts/pointing_v3/nested_rendered/fold_{f}_mouse.npz')
 np.testing.assert_array_equal(foldmodel['X'],X[tr]); assert not set(G[va])&set(held)
 data=np.load(ROOT/f'artifacts/pointing_v3/nested_rendered/fold_{f}_predictions.npz'); assert set(data['groups'])==set(held)
 np.testing.assert_array_equal(data['groups'],G[data['test_indices']]); all_indices.extend(data['test_indices']); real.append(data['real']); generated.append(data['generated'])
assert sorted(all_indices)==list(range(len(X)))
real=np.concatenate(real); generated=np.concatenate(generated,axis=1)
for j,r in enumerate(cv['population_out_of_subject']):
 ks=[float(ks_2samp(real[:,i],generated[j,:,i]).statistic) for i in range(5)]
 errors=abs(np.median(real,axis=0)-np.median(generated[j],axis=0))/abs(np.median(real,axis=0))
 np.testing.assert_allclose(ks,r['KS']); np.testing.assert_allclose(errors,r['median_relative_error']); assert max(ks)<=.15 and max(errors)<=.15
assert sum(all(t['gates_pass'] for t in f['outer_tests']) for f in cv['folds'])==4
assert not read('artifacts/pointing_v3/training/rendered_fresh_results.json')['gates_pass']

assert read('artifacts/research_v2/scroll_rendered_fresh_results.json')['gates_pass']
assert read('artifacts/research_v2/scroll_v3_fresh_results.json')['gates_pass']
splits=read('artifacts/research_v2/new_corpus_subject_splits.json')['eott']
assert not set(splits['train'])&set(splits['fresh_test']) and len(splits['fresh_test'])==8
fresh=read('data/raw/aalto_fresh/manifest.json'); old=read('artifacts/full_training/typing_download_manifest.json')
assert not {r['file'] for r in fresh}&{p.name for p in (ROOT/'data/raw/aalto').glob('*_keystrokes.txt')}
assert not {r['file'] for r in fresh}&set(read('data/raw/aalto_fresh/selection.json')['excluded_files'])
for item in fresh: assert sha(ROOT/'data/raw/aalto_fresh'/item['file'])==item['sha256']
typing=read('artifacts/research_v2/typing_fresh_results.json'); assert typing['gates_pass'] and typing['usable_participants']==267
assert typing['marginal_NLL_log_seconds']<typing['single_lognormal_NLL_log_seconds']

notebooks=[]
for name in ['01_mouse.ipynb','02_scroll.ipynb','03_typing.ipynb']:
 path=ROOT/'notebooks'/name; book=nbformat.read(path,4); nbformat.validate(book); cells=[c for c in book.cells if c.cell_type=='code']
 assert all(c.execution_count is not None for c in cells)
 assert not any(o.output_type=='error' for c in cells for o in c.outputs)
 plots=sum('image/png' in o.get('data',{}) for c in cells for o in c.outputs); assert plots>=1
 notebooks.append({'file':str(path.relative_to(ROOT)),'executed_code_cells':len(cells),'embedded_plots':plots,'sha256':sha(path)})
pdf=ROOT/'output/pdf/usable_models_report.pdf'; pages=PdfReader(pdf).pages; assert len(pages)==12
for page in pages: assert len(page.extract_text())>900
assert sha(pdf)==pdf.with_suffix('.sha256').read_text().split()[0]
assert len(list((ROOT/'tmp/pdfs').glob('usable-[0-9][0-9].png')))==12

manifest={str(p.relative_to(ROOT)):sha(p) for base in ['human_motion','scripts','tests'] for p in sorted((ROOT/base).glob('*.py'))}
manifest.update({str(ROOT.joinpath(p).relative_to(ROOT)):sha(ROOT/p) for p in ['README.md','requirements.txt','requirements-report.txt','environment-lock.txt','pyproject.toml','output/pdf/usable_models_report.pdf']})
report={'audit_utc':datetime.datetime.now(datetime.timezone.utc).isoformat(),'checks_passed':True,
 'requirements':{'researched_datasets':'Primary source links and licenses in README/report; downloaded-source integrity manifests retained',
 'three_trained_models':'Checkpoint hashes match registry; all mouse deployment centers match prepared source arrays',
 'mouse_stochastic_curves':'Operational endpoints/bounds/seed tests; recomputed 5-feature out-of-subject population CV scores',
 'scroll_amount_direction_kinetics':'Runtime exact totals, signs, derivatives and long command checks; fresh subject scores',
 'typing_delays':'Fresh participant likelihood/distribution and long-input stress tests; printable ASCII scope explicit',
 'mac_feasibility':'Measured CPU runtime latency and process memory in runtime_checks.json',
 'training_notebooks':'All actual kernel cells executed, no errors and visible embedded PNG plots',
 'detailed_pdf':'12 populated pages; SHA recorded; every page rendered and contact sheet visually inspected, with dense pages reviewed individually'},
 'limitations':['Mouse evaluation is internal CV, not fresh external confirmation; one of five folds fails median gates; earlier fixed-split failure retained',
 'Population summaries do not establish per-person or per-device fidelity',
 'Scroll source is rendered CSS page motion; horizontal transfer and long-command realism unvalidated',
 'Typing supports printable ASCII transcription, not IME, key-ups, typos or free composition'],
 'notebooks':notebooks,'files_sha256':manifest}
(bundle/'completion_audit.json').write_text(json.dumps(report,indent=2))
print('Completion audit passed; limitations retained. Notebook plots:',[n['embedded_plots'] for n in notebooks])
