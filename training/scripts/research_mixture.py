"""Select new motion densities on validation participants only."""
import os
os.environ.setdefault('OMP_NUM_THREADS','4'); os.environ.setdefault('OPENBLAS_NUM_THREADS','4'); os.environ.setdefault('MPLBACKEND','Agg'); os.environ.setdefault('MPLCONFIGDIR','/tmp/human-motion-mpl')
from pathlib import Path
import sys,json,time
ROOT=Path(__file__).resolve().parents[1]; sys.path.insert(0,str(ROOT))
import numpy as np
from threadpoolctl import threadpool_limits
from scipy.stats import wasserstein_distance,ks_2samp
from human_motion.data import split_groups
from human_motion.density import ConditionalTrajectoryMixture
from scripts.train_all import motion_features
OUT=ROOT/'artifacts/research_v2'; OUT.mkdir(exist_ok=True)
plan={'protocol':'Train-only fitting, original validation participants for selection. Original test remains historical, not fresh. External mouse evaluation planned separately.',
      'candidate_family':'PCA + joint full-covariance GMM with analytic conditional sampling',
      'grid':{'dimensions':[16,32,64],'components':[4,12,32],'regularization':.003},
      'selection':'mean feature W1 / real validation IQR; score averaged over three sampling seeds',
      'usability_gates':{'feature_KS_max':.15,'feature_median_relative_error_max':.15,'finite_exact_endpoint_timestamps':'all','single_generation_latency_ms_max':50},
      'gates_note':'Engineering acceptance criteria, not universal human indistinguishability. No filtering of original motion bouts for this comparison.'}
(OUT/'experiment_plan.json').write_text(json.dumps(plan,indent=2))
results={}
with threadpool_limits(limits=4):
 for kind in ['mouse','scroll']:
  data=np.load(ROOT/f'artifacts/full_training/{kind}_prepared.npz'); X,C,g=[data[k] for k in ['X','C','groups']]; tr,va,_=split_groups(g)
  real=motion_features(X[va],C[va],kind); scale=np.maximum(np.quantile(real,.75,axis=0)-np.quantile(real,.25,axis=0),1e-6)
  names=['duration_s','path_length_ratio','max_lateral_ratio','peak_speed_px_s','peak_acceleration_px_s2'] if kind=='mouse' else ['duration_s','peak_speed_px_s','peak_acceleration_px_s2']
  ledger=[]; best=float('inf')
  for dim in plan['grid']['dimensions']:
   for components in plan['grid']['components']:
    start=time.time(); net=ConditionalTrajectoryMixture(dim,components,.003).fit(X[tr],C[tr]); scores=[]; records=[]
    for seed in [13,37,71]:
     fake=motion_features(net.sample(C[va],seed=seed),C[va],kind)
     metrics={name:{'W1':float(wasserstein_distance(real[:,j],fake[:,j])),'KS':float(ks_2samp(real[:,j],fake[:,j]).statistic),
                   'real_median':float(np.median(real[:,j])),'generated_median':float(np.median(fake[:,j])),
                   'median_relative_error':float(abs(np.median(fake[:,j])-np.median(real[:,j]))/max(abs(np.median(real[:,j])),1e-8))} for j,name in enumerate(names)}
     scores.append(float(np.mean([metrics[name]['W1']/scale[j] for j,name in enumerate(names)]))); records.append(metrics)
    score=float(np.mean(scores)); entry={'dimensions':dim,'components':components,'score':score,'seed_scores':scores,'metrics_by_seed':records,'seconds':time.time()-start,'em_converged':bool(net.gmm.converged_),'em_iterations':int(net.gmm.n_iter_),'pca_variance_retained':float(net.pca.explained_variance_ratio_.sum())}
    ledger.append(entry); print(kind,dim,components,'score',round(score,4),'KS',[round(records[0][name]['KS'],3) for name in names],f'{time.time()-start:.1f}s',flush=True)
    if score<best:
     best=score; net.save(OUT/f'{kind}_mixture.npz'); entry['selected_at_time']=True
    results[kind]={'candidates':ledger,'selected':min(ledger,key=lambda a:a['score'])}
    (OUT/'mixture_validation.json').write_text(json.dumps(results,indent=2))
print('MIXTURE VALIDATION COMPLETE',flush=True)
