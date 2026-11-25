"""One-way evaluation of frozen candidates; writes results, never selects/tunes."""
import os
os.environ.setdefault('MPLBACKEND','Agg'); os.environ.setdefault('MPLCONFIGDIR','/tmp/human-motion-mpl')
from pathlib import Path
import sys,json,hashlib,time
ROOT=Path(__file__).resolve().parents[1]; sys.path.insert(0,str(ROOT))
import numpy as np
from scipy.stats import ks_2samp,wasserstein_distance
from human_motion.data import split_groups
from human_motion.density import ConditionalFunctionalKernel
from human_motion.calibration import calibrate_mouse
from scripts.train_all import motion_features
OUT=ROOT/'artifacts/research_v2'; fresh=json.loads((OUT/'new_corpus_subject_splits.json').read_text()); calibration=json.loads((OUT/'calibrated_kernel_validation.json').read_text())['shen']; selected=calibration['selected']; scroll=json.loads((OUT/'kernel_validation.json').read_text())['scroll']['selected']
freeze={'mouse':{'checkpoint':'shen_mouse_kernel.npz','sha256':hashlib.sha256((OUT/'shen_mouse_kernel.npz').read_bytes()).hexdigest(),'time_scale':selected['time_scale'],'arc_regularization':selected['arc_regularization'],'selection':'Validation participants only'},'scroll':{'checkpoint':'scroll_kernel.npz','sha256':hashlib.sha256((OUT/'scroll_kernel.npz').read_bytes()).hexdigest(),'selection':'Original validation participants only'},'seeds':[2026,2027,2028],'gates':{'KS_max':.15,'median_relative_error_max':.15}}
(OUT/'frozen_candidates.json').write_text(json.dumps(freeze,indent=2)); report={}
for kind in ['mouse','scroll']:
 if kind=='mouse':
  d=np.load(OUT/'shen_mouse.npz'); X,C,g=[d[k] for k in ['X','C','groups']]; test=np.flatnonzero(np.isin(g,fresh['shen']['fresh_test'])); net=ConditionalFunctionalKernel.load(OUT/'shen_mouse_kernel.npz'); label='New Shen participants, first evaluation'
 else:
  d=np.load(ROOT/'artifacts/full_training/scroll_prepared.npz'); X,C,g=[d[k] for k in ['X','C','groups']]; _,_,test=split_groups(g); net=ConditionalFunctionalKernel.load(OUT/'scroll_kernel.npz'); label='Historical AdSERP test: previously inspected for the failed VAE, not independent fresh evidence'
 real=motion_features(X[test],C[test],kind); runs=[]
 for seed in freeze['seeds']:
  generated=net.sample(C[test],seed=seed)
  if kind=='mouse': generated=calibrate_mouse(generated,selected['time_scale'],selected['arc_regularization'])
  fake=motion_features(generated,C[test],kind)
  ks=[float(ks_2samp(real[:,j],fake[:,j]).statistic) for j in range(real.shape[1])]
  med=(abs(np.median(real,axis=0)-np.median(fake,axis=0))/np.maximum(abs(np.median(real,axis=0)),1e-8)).tolist()
  w1=[float(wasserstein_distance(real[:,j],fake[:,j])) for j in range(real.shape[1])]
  runs.append({'seed':seed,'KS':ks,'median_relative_error':med,'W1':w1,'real_q10_q50_q90':np.quantile(real,[.1,.5,.9],axis=0).tolist(),'generated_q10_q50_q90':np.quantile(fake,[.1,.5,.9],axis=0).tolist(),'gates_pass':bool(max(ks)<=.15 and max(med)<=.15)})
 report[kind]={'evaluation_label':label,'test_examples':len(test),'participants':sorted(set(g[test])),'runs':runs,'gates_pass':all(r['gates_pass'] for r in runs)}
 print(kind,'pass',report[kind]['gates_pass'],'KS',runs[0]['KS'],'mederr',runs[0]['median_relative_error'],flush=True)
 (OUT/'frozen_evaluation.json').write_text(json.dumps(report,indent=2))
