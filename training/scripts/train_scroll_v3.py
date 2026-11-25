"""Fresh scroll validation using EOTT subjects; final subjects remain sealed."""
import os
os.environ.setdefault('OMP_NUM_THREADS','4'); os.environ.setdefault('MPLBACKEND','Agg'); os.environ.setdefault('MPLCONFIGDIR','/tmp/human-motion-mpl')
from pathlib import Path
import sys,json
ROOT=Path(__file__).resolve().parents[1]; sys.path.insert(0,str(ROOT))
import numpy as np
from threadpoolctl import threadpool_limits
from scipy.stats import wasserstein_distance,ks_2samp
from human_motion.density import ConditionalFunctionalKernel
from scripts.train_all import motion_features
OUT=ROOT/'artifacts/research_v2'; d=np.load(OUT/'eott_scroll.npz'); X,C,g=[d[k] for k in ['X','C','groups']]; splits=json.loads((OUT/'new_corpus_subject_splits.json').read_text())['eott']
tr=np.flatnonzero(np.isin(g,splits['train'])); va=np.flatnonzero(np.isin(g,splits['validation'])); real=motion_features(X[va],C[va],'scroll'); scale=np.maximum(np.quantile(real,.75,axis=0)-np.quantile(real,.25,axis=0),1e-6)
plan={'data':'EOTT rendered scrolling','selection':'New EOTT train and validation subjects only','grid':{'neighbors':[10,30,100,300],'blend':[.03,.08],'duration_correction':[False,True],'time_scale':[.8,.9,1.,1.1,1.2]},'seeds':[13,37,71],'gates':{'KS_max':.15,'median_relative_error_max':.15}}
(OUT/'scroll_v3_plan.json').write_text(json.dumps(plan,indent=2)); ledger=[]; best=float('inf')
with threadpool_limits(limits=4):
 for correction in [False,True]:
  for neighbors in plan['grid']['neighbors']:
   net=ConditionalFunctionalKernel(neighbors,.03).fit(X[tr],C[tr],duration_correction=correction)
   for blend in plan['grid']['blend']:
    net.config['blend']=blend; bases=[net.sample(C[va],seed=seed) for seed in plan['seeds']]
    for ts in plan['grid']['time_scale']:
     records=[]
     for raw in bases:
      raw=raw.copy(); raw[:,-1]+=np.log(ts); fake=motion_features(raw,C[va],'scroll')
      ks=[float(ks_2samp(real[:,j],fake[:,j]).statistic) for j in range(3)]; med=(abs(np.median(real,axis=0)-np.median(fake,axis=0))/np.maximum(abs(np.median(real,axis=0)),1e-8)).tolist(); w1=[float(wasserstein_distance(real[:,j],fake[:,j])) for j in range(3)]
      records.append({'KS':ks,'median_relative_error':med,'W1':w1,'score':float(np.mean(np.array(w1)/scale))})
     entry={'neighbors':neighbors,'blend':blend,'duration_correction':correction,'duration_slope':net.duration_slope,'time_scale':ts,'records':records,'score':float(np.mean([r['score'] for r in records])),'gates_pass':all(max(r['KS'])<=.15 and max(r['median_relative_error'])<=.15 for r in records)}; ledger.append(entry)
     adjusted=entry['score']+(0 if entry['gates_pass'] else 100)
     if adjusted<best: best=adjusted; net.save(OUT/'scroll_v3_kernel.npz')
     if entry['gates_pass']: print('PASS',correction,neighbors,blend,ts,entry['score'],flush=True)
     report={'train_examples':len(tr),'validation_examples':len(va),'selected':min(ledger,key=lambda a:a['score']+(0 if a['gates_pass'] else 100)),'candidates':ledger}
     (OUT/'scroll_v3_validation.json').write_text(json.dumps(report,indent=2))
print('SCROLL VALIDATION DONE',report['selected']['gates_pass'],flush=True)
