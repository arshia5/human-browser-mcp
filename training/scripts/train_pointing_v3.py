"""Target-acquisition model selection; only train/validation source files are opened."""
import os
os.environ.setdefault('OMP_NUM_THREADS','4'); os.environ.setdefault('MPLBACKEND','Agg'); os.environ.setdefault('MPLCONFIGDIR','/tmp/human-motion-mpl')
from pathlib import Path
import sys,json,time,copy
ROOT=Path(__file__).resolve().parents[1]; sys.path.insert(0,str(ROOT))
import numpy as np
from scipy.stats import wasserstein_distance,ks_2samp
from threadpoolctl import threadpool_limits
from human_motion.density import ConditionalFunctionalKernel
from scripts.train_all import motion_features
BASE=ROOT/'artifacts/pointing_v3'; OUT=BASE/('pilot' if '--pilot' in sys.argv else 'training'); OUT.mkdir(parents=True,exist_ok=True)
splits=json.loads((ROOT/'data/raw/abcurves/subject_splits.json').read_text()); state=json.loads((BASE/'preparation_state.json').read_text())
if '--pilot' not in sys.argv: assert len(state['sessions'])+len(state['quarantined'])==116,'Wait for all capture sessions to finish integrity/preparation checks'

def collect(role):
 rows=[]
 for sid,item in state['sessions'].items():
  if item['user'] not in splits[role]: continue
  data=np.load(item['prepared'],allow_pickle=False)
  if len(data['X']): rows.append((data['X'],data['C'],data['groups']))
 if not rows: raise ValueError('No data for '+role)
 return tuple(np.concatenate([r[j] for r in rows]) for j in range(3))
X,C,g=collect('train'); V,D,vg=collect('validation')
plan={'source':'ABCurves static v2.0.0, CC BY 4.0, Optima Manent','training_examples':len(X),'validation_examples':len(V),'training_people':len(set(g)),'validation_people':len(set(vg)),
 'grid':{'direction_weight':[0.,.5,1.],'neighbors':[30,100,300],'blend':[.03,.15],'duration_correction':[False,True],'time_scale':[.8,.9,1.,1.1,1.2,1.3]},'seeds':[13,37,71],
 'gates':{'all_five_features_KS_max':.15,'all_five_features_median_relative_error_max':.15},'selection':'Gates first, then mean W1 normalized by real validation IQR across three fixed seeds','fresh_test_opened':False,'pilot':('--pilot' in sys.argv)}
(OUT/'plan.json').write_text(json.dumps(plan,indent=2)); print('PLAN',plan,flush=True)
real=motion_features(V,D,'mouse'); scale=np.maximum(np.quantile(real,.75,axis=0)-np.quantile(real,.25,axis=0),1e-6); ledger=[]; best=float('inf'); started=time.time()
with threadpool_limits(limits=4):
 for angle_weight in plan['grid']['direction_weight']:
  net=ConditionalFunctionalKernel(300,.03).fit(X,C,duration_correction=True,condition_weights=[1,angle_weight,angle_weight]); slope=net.duration_slope
  for neighbors in plan['grid']['neighbors']:
   net.config['neighbors']=neighbors; net.cneighbors.set_params(n_neighbors=min(neighbors,len(X)))
   for blend in plan['grid']['blend']:
    net.config['blend']=blend
    for correction in [False,True]:
     net.duration_slope=slope if correction else 0.; bases=[]
     for seed in plan['seeds']:
      raw=net.sample(D,seed=seed); bases.append((motion_features(raw,D,'mouse'),raw[:,-1]))
     for time_scale in plan['grid']['time_scale']:
      records=[]
      for base,logtime in bases:
       fake=base.copy(); duration=np.exp(np.clip(logtime+np.log(time_scale),np.log(.06),np.log(5)))
       ratio=base[:,0]/duration; fake[:,0]=duration; fake[:,3]*=ratio; fake[:,4]*=ratio**2
       ks=[float(ks_2samp(real[:,j],fake[:,j]).statistic) for j in range(5)]; med=(abs(np.median(real,axis=0)-np.median(fake,axis=0))/np.maximum(abs(np.median(real,axis=0)),1e-8)).tolist(); w1=[float(wasserstein_distance(real[:,j],fake[:,j])) for j in range(5)]
       records.append({'KS':ks,'median_relative_error':med,'W1':w1,'score':float(np.mean(np.array(w1)/scale))})
      entry={'direction_weight':angle_weight,'neighbors':neighbors,'blend':blend,'duration_correction':correction,'duration_slope':net.duration_slope,'time_scale':time_scale,'records':records,'score':float(np.mean([r['score'] for r in records])),'gates_pass':all(max(r['KS'])<=.15 and max(r['median_relative_error'])<=.15 for r in records)}; ledger.append(entry)
      adjusted=entry['score']+(0 if entry['gates_pass'] else 100)
      if adjusted<best: best=adjusted; net.save(OUT/'mouse_kernel.npz')
      if entry['gates_pass']: print('PASS',angle_weight,neighbors,blend,correction,time_scale,'score',round(entry['score'],3),flush=True)
      report={'plan':plan,'selected':min(ledger,key=lambda a:a['score']+(0 if a['gates_pass'] else 100)),'candidates':ledger,'seconds':time.time()-started}
      (OUT/'validation.json').write_text(json.dumps(report,indent=2))
print('POINTING VALIDATION DONE',report['selected']['gates_pass'],flush=True)
