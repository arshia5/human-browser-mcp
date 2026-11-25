"""Functional kernel selection on validation only; no unseen test peeking."""
import os
os.environ.setdefault('OMP_NUM_THREADS','4'); os.environ.setdefault('MPLBACKEND','Agg'); os.environ.setdefault('MPLCONFIGDIR','/tmp/human-motion-mpl')
from pathlib import Path
import sys,json,time
ROOT=Path(__file__).resolve().parents[1]; sys.path.insert(0,str(ROOT))
import numpy as np
from threadpoolctl import threadpool_limits
from scipy.stats import wasserstein_distance,ks_2samp
from human_motion.data import split_groups
from human_motion.density import ConditionalFunctionalKernel
from scripts.train_all import motion_features
OUT=ROOT/'artifacts/research_v2'
results={}
with threadpool_limits(limits=4):
 for kind in ['mouse','scroll']:
  data=np.load(ROOT/f'artifacts/full_training/{kind}_prepared.npz'); X,C,g=[data[k] for k in ['X','C','groups']]; tr,va,_=split_groups(g)
  real=motion_features(X[va],C[va],kind); scale=np.maximum(np.quantile(real,.75,axis=0)-np.quantile(real,.25,axis=0),1e-6)
  names=['duration_s','path_length_ratio','max_lateral_ratio','peak_speed_px_s','peak_acceleration_px_s2'] if kind=='mouse' else ['duration_s','peak_speed_px_s','peak_acceleration_px_s2']
  ledger=[]; best=float('inf')
  for neighbors in [10,30,100,300]:
   net=ConditionalFunctionalKernel(neighbors,.08).fit(X[tr],C[tr])
   for blend in [.03,.08,.2]:
    net.config['blend']=blend; scores=[]; records=[]
    for seed in [13,37,71]:
     fake=motion_features(net.sample(C[va],seed=seed),C[va],kind)
     metrics={name:{'W1':float(wasserstein_distance(real[:,j],fake[:,j])),'KS':float(ks_2samp(real[:,j],fake[:,j]).statistic),
                   'real_median':float(np.median(real[:,j])),'generated_median':float(np.median(fake[:,j])),
                   'median_relative_error':float(abs(np.median(fake[:,j])-np.median(real[:,j]))/max(abs(np.median(real[:,j])),1e-8))} for j,name in enumerate(names)}
     scores.append(float(np.mean([metrics[name]['W1']/scale[j] for j,name in enumerate(names)]))); records.append(metrics)
    score=float(np.mean(scores)); worstKS=max(v['KS'] for record in records for v in record.values()); worstMedian=max(v['median_relative_error'] for record in records for v in record.values())
    entry={'neighbors':neighbors,'blend':blend,'score':score,'seed_scores':scores,'metrics_by_seed':records,'max_KS':worstKS,'max_median_error':worstMedian,'gates_pass':bool(worstKS<=.15 and worstMedian<=.15)}; ledger.append(entry)
    print(kind,neighbors,blend,'score',round(score,4),'worstKS',round(worstKS,3),'worstMedian',round(worstMedian,3),'pass',entry['gates_pass'],flush=True)
    # Select quality-gate pass before scoring candidates.
    adjusted=score+(0 if entry['gates_pass'] else 100)
    if adjusted<best:
     best=adjusted; net.save(OUT/f'{kind}_kernel.npz')
    results[kind]={'candidates':ledger,'selected':min(ledger,key=lambda a:a['score']+(0 if a['gates_pass'] else 100))}
    (OUT/'kernel_validation.json').write_text(json.dumps(results,indent=2))
print('KERNEL VALIDATION COMPLETE',flush=True)
