import os
os.environ.setdefault('OMP_NUM_THREADS','4'); os.environ.setdefault('MPLBACKEND','Agg'); os.environ.setdefault('MPLCONFIGDIR','/tmp/human-motion-mpl')
from pathlib import Path
import sys,json
ROOT=Path(__file__).resolve().parents[1]; sys.path.insert(0,str(ROOT))
import numpy as np
from scipy.stats import wasserstein_distance,ks_2samp
from threadpoolctl import threadpool_limits
from human_motion.density import ConditionalTrajectoryMixture
from human_motion.codecs import mouse_encode,mouse_decode
from human_motion.data import split_groups
from scripts.train_all import motion_features
out=ROOT/'artifacts/research_v2'; data=np.load(ROOT/'artifacts/full_training/mouse_prepared.npz'); X,C,g=[data[k] for k in ['X','C','groups']]; tr,va,_=split_groups(g)
Y=mouse_encode(X); real=motion_features(X[va],C[va],'mouse'); scale=np.maximum(np.quantile(real,.75,axis=0)-np.quantile(real,.25,axis=0),1e-6)
results=[]; best=float('inf')
with threadpool_limits(limits=4):
 for dim in [16,32,64,127]:
  for k in [4,12,32]:
   net=ConditionalTrajectoryMixture(dim,k,.003).fit(Y[tr],C[tr]); records=[]; scores=[]
   for seed in [13,37,71]:
    generated=mouse_decode(net.sample(C[va],seed=seed)); fake=motion_features(generated,C[va],'mouse')
    ks=[float(ks_2samp(real[:,j],fake[:,j]).statistic) for j in range(real.shape[1])]
    med=(abs(np.median(real,axis=0)-np.median(fake,axis=0))/np.maximum(abs(np.median(real,axis=0)),1e-8)).tolist()
    w1=[float(wasserstein_distance(real[:,j],fake[:,j])) for j in range(real.shape[1])]
    scores.append(float(np.mean(np.array(w1)/scale))); records.append({'KS':ks,'W1':w1,'median_relative_error':med})
   score=float(np.mean(scores)); entry={'dimensions':dim,'components':k,'score':score,'metrics':records}; results.append(entry)
   print(dim,k,'score',round(score,3),'KS',[round(x,3) for x in records[0]['KS']],'mederr',[round(x,3) for x in records[0]['median_relative_error']],flush=True)
   if score<best: best=score; net.save(out/'mouse_scaled_mixture.npz')
   (out/'scaled_mixture_validation.json').write_text(json.dumps({'candidates':results,'selected':min(results,key=lambda a:a['score'])},indent=2))
