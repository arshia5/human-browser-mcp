"""Fit the CV-selected deployment procedure and package verified statistical models."""
from pathlib import Path
import sys,json,hashlib,shutil,datetime
from collections import Counter,defaultdict
ROOT=Path(__file__).resolve().parents[1]; sys.path.insert(0,str(ROOT))
import numpy as np
from threadpoolctl import threadpool_limits
from human_motion.density import ConditionalFunctionalKernel
BASE=ROOT/'artifacts/pointing_v3'; R=ROOT/'artifacts/research_v2'; OUT=ROOT/'artifacts/usable_models'; OUT.mkdir(parents=True,exist_ok=True)
mouse=json.load(open(BASE/'nested_rendered/results.json')); scroll=json.load(open(R/'scroll_v3_fresh_results.json')); typing=json.load(open(R/'typing_fresh_results.json'))
assert mouse['population_gates_pass'] and scroll['gates_pass'] and typing['gates_pass']
choices=[f['selected'] for f in mouse['folds']]
# Aggregate only inner-validation-selected settings; outer test scores do not choose settings.
params={k:Counter(c[k] for c in choices).most_common(1)[0][0] for k in ['neighbors','blend','duration_correction']}
time_scale=float(np.median([c['time_scale'] for c in choices]))
state=json.load(open(BASE/'preparation_state.json')); arrays=[np.load(r['prepared']) for r in state['sessions'].values()]; X=np.concatenate([d['X'] for d in arrays]); C=np.concatenate([d['C'] for d in arrays]); groups=np.concatenate([d['groups'] for d in arrays])
with threadpool_limits(limits=4): model=ConditionalFunctionalKernel(params['neighbors'],params['blend']).fit(X,C,duration_correction=params['duration_correction'])
model.save(OUT/'mouse_model.npz')
shutil.copy2(R/'scroll_v3_kernel.npz',OUT/'scroll_model.npz'); shutil.copy2(R/'typing_tempo_ar.pt',OUT/'typing_model.pt')
# Learn same-direction, short inter-bout gaps from scroll training subjects only.
splits=json.load(open(R/'new_corpus_subject_splits.json'))['eott']; train={u.removeprefix('eott_') for u in splits['train']}; gaps=[]
for file in (ROOT/'data/raw/eott').glob('1*.json'):
 if file.stem not in train: continue
 sessions=defaultdict(list)
 for row in json.loads(file.read_text()):
  if row.get('type')=='scrollEvent' and 'scrollY' in row: sessions[row.get('sessionId','unknown')].append((float(row['time'])/1000,float(row['scrollY'])))
 for seq in sessions.values():
  a=np.asarray(seq)
  if len(a)<3: continue
  dt=np.diff(a[:,0]); delta=np.diff(a[:,1]); sign=np.sign(delta)
  for i in range(1,len(dt)):
   if .25<dt[i]<=1 and sign[i]!=0 and sign[i]==sign[i-1]: gaps.append(float(dt[i]))
if not gaps: raise ValueError('No observed same-direction inter-bout gap bank; do not invent timings')
if len(gaps)>512: gaps=list(np.random.default_rng(42).choice(gaps,512,replace=False))
scroll_model=ConditionalFunctionalKernel.load(OUT/'scroll_model.npz')
registry={'schema':'human_motion.model_bundle.v1','status':'candidate','created_utc':datetime.datetime.now(datetime.timezone.utc).isoformat(),
'mouse':{'file':'mouse_model.npz','family':'Conditional empirical functional mixture with local interpolation','neighbors':params['neighbors'],'blend':params['blend'],'duration_correction':params['duration_correction'],'time_scale':time_scale,'training_examples':len(X),'training_participants':len(set(groups)),
 'validation':'Internal nested 5-fold subject CV, population-level rendered-schedule gates passed for 3 seeds. 4/5 individual folds pass; not a fresh external study. Earlier fixed-split failures retained.','evidence':'../pointing_v3/nested_rendered/results.json','supported_training_distance_px':[float(np.exp(C[:,0]).min()),float(np.exp(C[:,0]).max())]},
'scroll':{'file':'scroll_model.npz','family':'Conditional empirical functional mixture with local interpolation and train-fitted duration regression','time_scale':scroll['selected']['time_scale'],'max_bout_px':float(np.exp(scroll_model.C[:,0]).max()),'inter_bout_gaps_s':gaps,'training_examples':len(scroll_model.X),'validation':'Fresh EOTT participants, all 3 seeds passed','evidence':'../research_v2/scroll_v3_fresh_results.json','units':'Rendered page displacement in CSS pixels; raw wheel/trackpad inputs are not modeled','horizontal_transfer':'The vertical kinetic profile can be rotated onto a horizontal axis, but horizontal realism is unvalidated'},
'typing':{'file':'typing_model.pt','family':'Persistent latent tempo + character-conditioned 5-component stable mixture autoregression','parameters':27668,'scope':'Printable ASCII transcription; keydown intervals only, first delay zero','validation':'267 usable previously unseen participants from 300 downloaded, with stable long-sequence checks','evidence':'../research_v2/typing_fresh_results.json'},
'sources':[{'name':'ABCurves static v2.0.0','authors':'Optima Manent','url':'https://github.com/optima-manent/ABCurves','license':'CC BY 4.0','use':'Mouse function centers; independently transformed and modeled'},
 {'name':'The Eye of the Typer, ETRA 2018','authors':'Brown HCI Group / Papoutsaki et al.','url':'https://webgazer.cs.brown.edu/data/','license_note':'Public research download; website footer GPLv3, no separate dataset-specific license identified. Preserve original attribution and check redistribution terms before publishing the stored trajectory centers.','use':'Rendered scroll profiles'},
 {'name':'136M Keystrokes, CHI 2018','authors':'Dhakal, Feit, Kristensson and Oulasvirta','url':'https://userinterfaces.aalto.fi/136Mkeystrokes/','license':'Research and non-commercial use with attribution','use':'Typing weights and anonymous aggregate tempo styles'}]}
for kind in ['mouse','scroll','typing']: registry[kind]['sha256']=hashlib.sha256((OUT/registry[kind]['file']).read_bytes()).hexdigest()
(OUT/'registry.json').write_text(json.dumps(registry,indent=2)); (OUT/'DATA_ATTRIBUTION.txt').write_text('\n\n'.join(s['name']+'\n'+s['authors']+'\n'+s['url']+'\n'+s.get('license',s.get('license_note',''))+'\n'+s['use'] for s in registry['sources']))
print('MODEL BUNDLE CANDIDATE',OUT,params,'time_scale',time_scale,'gaps',len(gaps),flush=True)
