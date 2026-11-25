import os
os.environ.setdefault('OMP_NUM_THREADS','4'); os.environ.setdefault('MPLBACKEND','Agg'); os.environ.setdefault('MPLCONFIGDIR','/tmp/human-motion-mpl')
from pathlib import Path
import sys,json
ROOT=Path(__file__).resolve().parents[1]; sys.path.insert(0,str(ROOT))
import numpy as np
from scipy.stats import wasserstein_distance,ks_2samp
from human_motion.density import ConditionalFunctionalKernel
from human_motion.calibration import calibrate_mouse
from human_motion.data import split_groups
from scripts.train_all import motion_features
OUT=ROOT/'artifacts/research_v2'; subjects=json.loads((OUT/'new_corpus_subject_splits.json').read_text())
plan={'training':'Reuse train-fitted functional kernels, fit two timing parameters using validation only. Fresh tests remain untouched.',
      'time_scales':[.7,.8,.9,1.,1.1,1.2], 'arc_regularization':[0.,.1,.2,.35], 'seeds':[13,37,71],
      'acceptance':'All 5 feature KS <= .15 and all median errors <= .15 on every seed. Select pass first, then normalized W1 score.'}
(OUT/'calibration_plan.json').write_text(json.dumps(plan,indent=2)); results={}
for source in ['adserp','shen','eott']:
 if source=='adserp':
  d=np.load(ROOT/'artifacts/full_training/mouse_prepared.npz'); X,C,g=[d[k] for k in ['X','C','groups']]; _,va,_=split_groups(g); path=OUT/'mouse_kernel.npz'
 else:
  d=np.load(OUT/f'{source}_mouse.npz'); X,C,g=[d[k] for k in ['X','C','groups']]; va=np.flatnonzero(np.isin(g,subjects[source]['validation'])); path=OUT/f'{source}_mouse_kernel.npz'
 net=ConditionalFunctionalKernel.load(path); real=motion_features(X[va],C[va],'mouse'); scale=np.maximum(np.quantile(real,.75,axis=0)-np.quantile(real,.25,axis=0),1e-6)
 base=[net.sample(C[va],seed=seed) for seed in plan['seeds']]; ledger=[]
 for ts in plan['time_scales']:
  for arc in plan['arc_regularization']:
   records=[]
   for raw in base:
    fake=motion_features(calibrate_mouse(raw,ts,arc),C[va],'mouse'); ks=[float(ks_2samp(real[:,j],fake[:,j]).statistic) for j in range(5)]
    med=(abs(np.median(real,axis=0)-np.median(fake,axis=0))/np.maximum(abs(np.median(real,axis=0)),1e-8)).tolist()
    w1=[float(wasserstein_distance(real[:,j],fake[:,j])) for j in range(5)]
    records.append({'KS':ks,'median_relative_error':med,'W1':w1,'score':float(np.mean(np.array(w1)/scale))})
   entry={'time_scale':ts,'arc_regularization':arc,'results':records,'score':float(np.mean([v['score'] for v in records])),'gates_pass':all(max(v['KS'])<=.15 and max(v['median_relative_error'])<=.15 for v in records)}; ledger.append(entry)
   print(source,ts,arc,'score',round(entry['score'],3),'KS',round(max(max(v['KS']) for v in records),3),'mederr',round(max(max(v['median_relative_error']) for v in records),3),entry['gates_pass'],flush=True)
 results[source]={'kernel_path':str(path),'selected':min(ledger,key=lambda a:a['score']+(0 if a['gates_pass'] else 100)),'candidates':ledger}
 (OUT/'calibrated_kernel_validation.json').write_text(json.dumps(results,indent=2))
