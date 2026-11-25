"""Frozen EOTT scroll model: independent participant evaluation, no selection."""
import os
os.environ.setdefault('MPLBACKEND','Agg'); os.environ.setdefault('MPLCONFIGDIR','/tmp/human-motion-mpl')
from pathlib import Path
import sys,json,hashlib
ROOT=Path(__file__).resolve().parents[1]; sys.path.insert(0,str(ROOT))
import numpy as np
from scipy.stats import ks_2samp,wasserstein_distance
from human_motion.density import ConditionalFunctionalKernel
from scripts.train_all import motion_features
OUT=ROOT/'artifacts/research_v2'; choice=json.loads((OUT/'scroll_v3_validation.json').read_text())['selected']; assert choice['gates_pass']
path=OUT/'scroll_v3_kernel.npz'; (OUT/'scroll_v3_frozen.json').write_text(json.dumps({'sha256':hashlib.sha256(path.read_bytes()).hexdigest(),'validation_choice':choice,'test_seeds':[2026,2027,2028]},indent=2))
d=np.load(OUT/'eott_scroll.npz'); X,C,g=[d[k] for k in ['X','C','groups']]; splits=json.loads((OUT/'new_corpus_subject_splits.json').read_text())['eott']; ix=np.flatnonzero(np.isin(g,splits['fresh_test'])); real=motion_features(X[ix],C[ix],'scroll'); net=ConditionalFunctionalKernel.load(path); runs=[]
for seed in [2026,2027,2028]:
 fake_x=net.sample(C[ix],seed); fake_x[:,-1]+=np.log(choice['time_scale']); fake=motion_features(fake_x,C[ix],'scroll')
 ks=[float(ks_2samp(real[:,j],fake[:,j]).statistic) for j in range(3)]; med=(abs(np.median(real,axis=0)-np.median(fake,axis=0))/np.maximum(abs(np.median(real,axis=0)),1e-8)).tolist()
 runs.append({'seed':seed,'KS':ks,'median_relative_error':med,'W1':[float(wasserstein_distance(real[:,j],fake[:,j])) for j in range(3)],'real_quantiles':np.quantile(real,[.1,.5,.9],axis=0).tolist(),'generated_quantiles':np.quantile(fake,[.1,.5,.9],axis=0).tolist(),'gates_pass':bool(max(ks)<=.15 and max(med)<=.15)})
report={'source':'Fresh EOTT participant IDs, never used for fitting or calibration','participants':sorted(set(g[ix])),'examples':len(ix),'selected':choice,'runs':runs,'gates_pass':all(r['gates_pass'] for r in runs)}
(OUT/'scroll_v3_fresh_results.json').write_text(json.dumps(report,indent=2)); print('SCROLL FRESH PASS',report['gates_pass']); print(runs)
