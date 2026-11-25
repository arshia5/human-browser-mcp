import os
os.environ.setdefault('OMP_NUM_THREADS','4'); os.environ.setdefault('MPLBACKEND','Agg'); os.environ.setdefault('MPLCONFIGDIR','/tmp/human-motion-mpl')
from pathlib import Path
import sys,json,time
ROOT=Path(__file__).resolve().parents[1]; sys.path.insert(0,str(ROOT))
import numpy as np
from threadpoolctl import threadpool_limits
from scipy.stats import wasserstein_distance,ks_2samp
from human_motion.density import ConditionalFunctionalKernel
from human_motion.flows import FunctionalFlow
from scripts.train_all import motion_features
OUT=ROOT/'artifacts/research_v2'; splits=json.loads((OUT/'new_corpus_subject_splits.json').read_text()); results={}

def metrics(X,C,fake):
 real=motion_features(X,C,'mouse'); synth=motion_features(fake,C,'mouse'); scale=np.maximum(np.quantile(real,.75,axis=0)-np.quantile(real,.25,axis=0),1e-6)
 ks=[float(ks_2samp(real[:,j],synth[:,j]).statistic) for j in range(5)]
 med=(abs(np.median(real,axis=0)-np.median(synth,axis=0))/np.maximum(abs(np.median(real,axis=0)),1e-8)).tolist()
 w1=[float(wasserstein_distance(real[:,j],synth[:,j])) for j in range(5)]
 return {'KS':ks,'median_relative_error':med,'W1':w1,'score':float(np.mean(np.array(w1)/scale)),'gates_pass':bool(max(ks)<=.15 and max(med)<=.15)}

with threadpool_limits(limits=4):
 for source in ['shen','eott']:
  d=np.load(OUT/f'{source}_mouse.npz'); X,C,g=[d[k] for k in ['X','C','groups']]
  tr=np.flatnonzero(np.isin(g,splits[source]['train'])); va=np.flatnonzero(np.isin(g,splits[source]['validation']))
  # Cap participants equally before fitting: avoids domination by long sessions.
  rng=np.random.default_rng(42); tr=np.concatenate([rng.choice(ix,min(1500,len(ix)),replace=False) for user in np.unique(g[tr]) for ix in [np.flatnonzero(g==user)]])
  ledger=[]; best=float('inf'); print(source,'train',len(tr),'validation',len(va),flush=True)
  for neighbors in [30,100,300,1000]:
   net=ConditionalFunctionalKernel(neighbors,.03).fit(X[tr],C[tr])
   for blend in [.03,.08]:
    net.config['blend']=blend
    scores=[metrics(X[va],C[va],net.sample(C[va],seed=seed)) for seed in [13,37,71]]
    entry={'family':'functional_kernel','neighbors':neighbors,'blend':blend,'results':scores,'score':float(np.mean([r['score'] for r in scores])),'gates_pass':all(r['gates_pass'] for r in scores)}; ledger.append(entry)
    adjusted=entry['score']+(0 if entry['gates_pass'] else 100)
    if adjusted<best: best=adjusted; net.save(OUT/f'{source}_mouse_kernel.npz')
    print(source,neighbors,blend,'score',round(entry['score'],3),'KS',[round(v,3) for v in scores[0]['KS']],'med',[round(v,3) for v in scores[0]['median_relative_error']],entry['gates_pass'],flush=True)
  print('Training neural conditional flow',source,flush=True)
  flow=FunctionalFlow().fit(X[tr],C[tr],(X[va],C[va]),epochs=60); flow.save(OUT/f'{source}_mouse_flow.pt')
  scores=[metrics(X[va],C[va],flow.sample(C[va],seed=seed)) for seed in [13,37,71]]
  ledger.append({'family':'functional_realnvp','best_epoch':flow.best_epoch,'results':scores,'score':float(np.mean([r['score'] for r in scores])),'gates_pass':all(r['gates_pass'] for r in scores)})
  print(source,'FLOW','KS',scores[0]['KS'],'med',scores[0]['median_relative_error'],flush=True)
  results[source]={'train_examples':len(tr),'validation_examples':len(va),'candidates':ledger,'selected':min(ledger,key=lambda a:a['score']+(0 if a['gates_pass'] else 100))}
  (OUT/'new_mouse_validation.json').write_text(json.dumps(results,indent=2))
print('NEW MOUSE VALIDATION COMPLETE',flush=True)
