"""Evaluate the already-specified 120 Hz inference renderer, without refitting.

This does NOT relabel the canonical 64-node evaluation as a pass. It measures
what a caller receives from the 120 Hz PCHIP schedule interface, with the same
renderer applied to held-out human reference curves.
"""
from pathlib import Path
import sys,json,hashlib
ROOT=Path(__file__).resolve().parents[1]; sys.path.insert(0,str(ROOT))
import numpy as np
from scipy.interpolate import PchipInterpolator
from scipy.stats import ks_2samp,wasserstein_distance
from human_motion.density import ConditionalFunctionalKernel
OUT=ROOT/'artifacts/pointing_v3/training'; raw=np.load(OUT/'fresh_test_samples.npz'); X,C=raw['real_X'],raw['C']; freeze=json.loads((OUT/'frozen.json').read_text()); net=ConditionalFunctionalKernel.load(OUT/'mouse_kernel.npz')
assert hashlib.sha256((OUT/'mouse_kernel.npz').read_bytes()).hexdigest()==freeze['checkpoint_sha256']

def features(X,C):
 out=[]; u=np.linspace(0,1,64)
 for x,c in zip(X,C):
  T=np.exp(np.clip(x[-1],np.log(.06),np.log(5))); distance=np.exp(c[0]); local=np.zeros((64,2)); local[1:-1]=x[:-1].reshape(62,2); local[:,0]+=u; local*=distance
  t=np.linspace(0,T,max(3,int(np.ceil(T*120))+1)); p=PchipInterpolator(u*T,local,axis=0)(t)
  v=np.gradient(p,t,axis=0); a=np.gradient(v,t,axis=0)
  out.append([T,np.linalg.norm(np.diff(p,axis=0),axis=1).sum()/distance,np.abs(p[:,1]).max()/distance,np.linalg.norm(v,axis=1).max(),np.linalg.norm(a,axis=1).max()])
 return np.asarray(out)

real=features(X,C); records=[]
for seed in [2026,2027,2028]:
 generated=net.sample(C,seed=seed); generated[:,-1]+=np.log(freeze['selected']['time_scale']); fake=features(generated,C)
 ks=[float(ks_2samp(real[:,j],fake[:,j]).statistic) for j in range(5)]; med=(abs(np.median(real,axis=0)-np.median(fake,axis=0))/np.maximum(abs(np.median(real,axis=0)),1e-8)).tolist()
 records.append({'seed':seed,'KS':ks,'median_relative_error':med,'W1':[float(wasserstein_distance(real[:,j],fake[:,j])) for j in range(5)],'real_quantiles':np.quantile(real,[.1,.5,.9],axis=0).tolist(),'generated_quantiles':np.quantile(fake,[.1,.5,.9],axis=0).tolist(),'gates_pass':bool(max(ks)<=.15 and max(med)<=.15)})
 print(seed,records[-1],flush=True)
report={'renderer':'PCHIP at 120 Hz; np.gradient position and velocity, same rendering for reference and generated curves','model_frozen_unchanged':True,'fit_or_selection_performed':False,'canonical_64_node_result':'FAILED acceleration median gate, retained in fresh_results.json','records':records,'gates_pass':all(r['gates_pass'] for r in records)}
(OUT/'rendered_fresh_results.json').write_text(json.dumps(report,indent=2)); print('RENDERED GATES',report['gates_pass'],flush=True)
