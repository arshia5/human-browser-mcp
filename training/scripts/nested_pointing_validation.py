"""Internal nested subject CV of the rendered-schedule training procedure.

Not described as an untouched external test: this corpus has been used in
research already. Every outer prediction excludes that person's complete data
from both fitting and parameter selection. All folds and failures are retained.
"""
import os
os.environ.setdefault('OMP_NUM_THREADS','4'); os.environ.setdefault('MPLBACKEND','Agg'); os.environ.setdefault('MPLCONFIGDIR','/tmp/human-motion-mpl')
from pathlib import Path
import sys,json,time
ROOT=Path(__file__).resolve().parents[1]; sys.path.insert(0,str(ROOT))
import numpy as np
from scipy.stats import ks_2samp,wasserstein_distance
from threadpoolctl import threadpool_limits
from human_motion.density import ConditionalFunctionalKernel
from human_motion.rendering import RenderedCurveBatch
BASE=ROOT/'artifacts/pointing_v3'; OUT=BASE/'nested_rendered'; OUT.mkdir(parents=True,exist_ok=True)
state=json.load(open(BASE/'preparation_state.json')); arrays=[np.load(r['prepared']) for r in state['sessions'].values()]; X=np.concatenate([d['X'] for d in arrays]); C=np.concatenate([d['C'] for d in arrays]); G=np.concatenate([d['groups'] for d in arrays]); users=np.unique(G); np.random.default_rng(2027).shuffle(users); folds=np.array_split(users,5)
plan={'evaluation':'Internal nested 5-fold subject CV; not a fresh external study','renderer':'World-coordinate PCHIP at 120 Hz, gradients match public API','outer_subjects':[list(f) for f in folds],
 'inner_validation_people':15,'grid':{'neighbors':[30,100,300],'blend':[.03,.15],'duration_correction':[False,True],'time_scale':[.8,.9,1.,1.1,1.2,1.3]},
 'direction_weight':1.,'selection_seeds':[13,37,71],'outer_generation_seeds':[2026,2027,2028],
 'acceptance':'Population out-of-subject predictions: all 5 KS <= .15 and all median relative errors <= .15 for every outer generation seed. Per-fold metrics also reported without omissions.'}
(OUT/'plan.json').write_text(json.dumps(plan,indent=2)); report={'plan':plan,'folds':[]}; start=time.time()

def metric(real,fake):
 ks=[float(ks_2samp(real[:,j],fake[:,j]).statistic) for j in range(5)]; med=(abs(np.median(real,axis=0)-np.median(fake,axis=0))/np.maximum(abs(np.median(real,axis=0)),1e-8)).tolist(); w=[float(wasserstein_distance(real[:,j],fake[:,j])) for j in range(5)]
 return {'KS':ks,'median_relative_error':med,'W1':w,'gates_pass':bool(max(ks)<=.15 and max(med)<=.15)}

with threadpool_limits(limits=4):
 for fold,held in enumerate(folds):
  remaining=np.array([u for u in users if u not in held]); np.random.default_rng(2027+fold).shuffle(remaining); validation_users=remaining[:15]; training_users=remaining[15:]
  tr=np.flatnonzero(np.isin(G,training_users)); va=np.flatnonzero(np.isin(G,validation_users)); te=np.flatnonzero(np.isin(G,held)); assert not set(G[tr])&set(G[te]); assert not set(G[va])&set(G[te])
  print('FOLD',fold,'sizes',len(tr),len(va),len(te),flush=True)
  real=RenderedCurveBatch(X[va],C[va]).features(); scale=np.maximum(np.quantile(real,.75,axis=0)-np.quantile(real,.25,axis=0),1e-6)
  net=ConditionalFunctionalKernel(300,.03).fit(X[tr],C[tr],duration_correction=True); beta=net.duration_slope; best=float('inf'); ledger=[]; selected=None
  for neighbors in plan['grid']['neighbors']:
   net.config['neighbors']=neighbors; net.cneighbors.set_params(n_neighbors=min(neighbors,len(tr)))
   for blend in plan['grid']['blend']:
    net.config['blend']=blend
    for correction in [False,True]:
     net.duration_slope=beta if correction else 0.
     generated=[RenderedCurveBatch(net.sample(C[va],seed=seed),C[va]) for seed in plan['selection_seeds']]
     for ts in plan['grid']['time_scale']:
      records=[metric(real,b.features(ts)) for b in generated]; score=float(np.mean([np.mean(np.array(r['W1'])/scale) for r in records])); passed=all(r['gates_pass'] for r in records)
      entry={'neighbors':neighbors,'blend':blend,'duration_correction':correction,'duration_slope':net.duration_slope,'time_scale':ts,'score':score,'gates_pass':passed}; ledger.append(entry)
      value=score+(0 if passed else 100)
      if value<best: best=value; selected=entry.copy(); net.save(OUT/f'fold_{fold}_mouse.npz')
  chosen=ConditionalFunctionalKernel.load(OUT/f'fold_{fold}_mouse.npz'); real_test=RenderedCurveBatch(X[te],C[te]).features(); tests=[]
  generated_features=[]
  for seed in plan['outer_generation_seeds']:
   raw=chosen.sample(C[te],seed=seed); fake=RenderedCurveBatch(raw,C[te]).features(selected['time_scale']); generated_features.append(fake); tests.append({'seed':seed,**metric(real_test,fake)})
  np.savez_compressed(OUT/f'fold_{fold}_predictions.npz',test_indices=te,groups=G[te],real=real_test,generated=np.stack(generated_features))
  report['folds'].append({'fold':fold,'training_people':len(training_users),'validation_people':len(validation_users),'test_people':len(held),'training_examples':len(tr),'validation_examples':len(va),'test_examples':len(te),'selected':selected,'outer_tests':tests,'candidate_count':len(ledger)})
  (OUT/f'fold_{fold}_selection.json').write_text(json.dumps(ledger,indent=2)); (OUT/'results.json').write_text(json.dumps(report,indent=2)); print('FOLD DONE',fold,selected,tests,flush=True)
 real=np.concatenate([np.load(OUT/f'fold_{i}_predictions.npz')['real'] for i in range(5)]); all_records=[]
 for j,seed in enumerate(plan['outer_generation_seeds']):
  fake=np.concatenate([np.load(OUT/f'fold_{i}_predictions.npz')['generated'][j] for i in range(5)]); all_records.append({'seed':seed,**metric(real,fake),'real_quantiles':np.quantile(real,[.1,.5,.9],axis=0).tolist(),'generated_quantiles':np.quantile(fake,[.1,.5,.9],axis=0).tolist()})
 report['population_out_of_subject']=all_records; report['population_gates_pass']=all(r['gates_pass'] for r in all_records); report['seconds']=time.time()-start
 (OUT/'results.json').write_text(json.dumps(report,indent=2)); print('NESTED POPULATION PASS',report['population_gates_pass'],all_records,flush=True)
