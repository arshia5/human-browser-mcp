"""Freeze the validation-selected pointing model, then open final subject data once."""
import os
os.environ.setdefault('MPLBACKEND','Agg'); os.environ.setdefault('MPLCONFIGDIR','/tmp/human-motion-mpl')
from pathlib import Path
import sys,json,hashlib
ROOT=Path(__file__).resolve().parents[1]; sys.path.insert(0,str(ROOT))
import numpy as np
from scipy.stats import ks_2samp,wasserstein_distance
from human_motion.density import ConditionalFunctionalKernel
from scripts.train_all import motion_features
BASE=ROOT/'artifacts/pointing_v3'; OUT=BASE/'training'; selected=json.load(open(OUT/'validation.json'))['selected']; assert selected['gates_pass']
checkpoint=OUT/'mouse_kernel.npz'; frozen={'checkpoint_sha256':hashlib.sha256(checkpoint.read_bytes()).hexdigest(),'selected':selected,'seeds':[2026,2027,2028],'gates':{'all_five_KS_max':.15,'all_five_median_relative_error_max':.15},'state':'Frozen before opening final subject arrays'}
(OUT/'frozen.json').write_text(json.dumps(frozen,indent=2))
splits=json.load(open(ROOT/'data/raw/abcurves/subject_splits.json')); state=json.load(open(BASE/'preparation_state.json')); rows=[]
for sid,item in state['sessions'].items():
 if item['user'] not in splits['fresh_test']: continue
 d=np.load(item['prepared']);
 if len(d['X']): rows.append((d['X'],d['C'],d['groups']))
X,C,g=[np.concatenate([r[j] for r in rows]) for j in range(3)]; real=motion_features(X,C,'mouse'); net=ConditionalFunctionalKernel.load(checkpoint); records=[]
for seed in frozen['seeds']:
 generated=net.sample(C,seed=seed); generated[:,-1]+=np.log(selected['time_scale']); fake=motion_features(generated,C,'mouse')
 ks=[float(ks_2samp(real[:,j],fake[:,j]).statistic) for j in range(5)]; med=(abs(np.median(real,axis=0)-np.median(fake,axis=0))/np.maximum(abs(np.median(real,axis=0)),1e-8)).tolist(); w=[float(wasserstein_distance(real[:,j],fake[:,j])) for j in range(5)]
 entry={'seed':seed,'KS':ks,'median_relative_error':med,'W1':w,'real_quantiles':np.quantile(real,[.1,.5,.9],axis=0).tolist(),'generated_quantiles':np.quantile(fake,[.1,.5,.9],axis=0).tolist(),'gates_pass':bool(max(ks)<=.15 and max(med)<=.15)}; records.append(entry)
 print('MOUSE FRESH',seed,'pass',entry['gates_pass'],'KS',ks,'mederr',med,flush=True)
 if seed==2026: np.savez_compressed(OUT/'fresh_test_samples.npz',real_X=X,C=C,groups=g,generated_X=generated,real_features=real,generated_features=fake)
report={'source':'ABCurves static v2.0.0, untouched participant IDs','test_examples':len(X),'test_participants':len(set(g)),'participant_ids':sorted(set(g)),'feature_order':['duration_s','path_length_ratio','max_lateral_ratio','peak_speed_px_s','peak_acceleration_px_s2'],'runs':records,'gates_pass':all(r['gates_pass'] for r in records)}
(OUT/'fresh_results.json').write_text(json.dumps(report,indent=2)); print('MOUSE FRESH ALL GATES',report['gates_pass'],flush=True)
