"""Independent typing evaluation. Fresh files are never fitted or calibrated."""
from pathlib import Path
import sys,json,hashlib,time
ROOT=Path(__file__).resolve().parents[1]; sys.path.insert(0,str(ROOT))
import numpy as np
import torch
from scipy.stats import ks_2samp,wasserstein_distance
from human_motion.data import typing_examples
from human_motion.tempo import TempoMixtureAR,marginal_nll,sample_tempo
OUT=ROOT/'artifacts/research_v2'; torch.set_num_threads(4); path=OUT/'typing_tempo_ar.pt'
p=torch.load(path,map_location='cpu',weights_only=True); net=TempoMixtureAR(**p['config']); net.load_state_dict(p['state']); net.eval(); styles=p['styles'].numpy()
plan={'checkpoint_sha256':hashlib.sha256(path.read_bytes()).hexdigest(),'scope':'Printable ASCII transcription, keydown-to-keydown delays, first delay 0',
      'gates':{'marginal_NLL_better_than_single_lognormal':True,'interval_W1_s_max':.03,'interval_KS_max':.10,'median_relative_error_max':.15,'long_first_last_window_relative_difference_max':.25},
      'seeds':[2026,2027,2028],'data':'300 newly fetched Aalto participants excluding all earlier caches','selection':'No changes after inspecting these results'}
(OUT/'typing_fresh_plan.json').write_text(json.dumps(plan,indent=2))
manifest=json.loads((ROOT/'data/raw/aalto_fresh/manifest.json').read_text()); files=[ROOT/'data/raw/aalto_fresh'/r['file'] for r in manifest]
assert not set(p['style_users'])&{f.stem for f in files}
for file,item in zip(files,manifest): assert hashlib.sha256(file.read_bytes()).hexdigest()==item['sha256']
rows,stats=typing_examples(files); print('Fresh typing preparation',stats,flush=True)
start=time.time(); nll=marginal_nll(net,rows,styles,batch_size=8); print('Marginal NLL',nll,'seconds',time.time()-start,flush=True)
old=json.loads((ROOT/'artifacts/full_training/typing_download_manifest.json').read_text()); training_files=[ROOT/'data/raw/aalto'/r['file'] for r in old]
original_rows,_=typing_examples(training_files); training=[r for r in original_rows if r[0] in p['style_users']]; train_y=np.concatenate([r[2] for r in training]); mu,sd=train_y.mean(),train_y.std()
y=np.concatenate([r[2] for r in rows]); baseline=float(np.mean(.5*((y-mu)/sd)**2+np.log(sd)+.5*np.log(2*np.pi)))
chosen=np.random.default_rng(2026).choice(len(rows),min(1000,len(rows)),replace=False); runs=[]
for seed in plan['seeds']:
 real=[]; fake=[]
 for j,i in enumerate(chosen):
  _,pairs,yy=rows[i]; text=chr(pairs[0][0]+31)+''.join(chr(pair[1]+31) for pair in pairs)
  ds,_=sample_tempo(net,text,styles,seed=seed+j*9973); real.extend(np.exp(yy)); fake.extend(ds[1:])
 real,fake=np.asarray(real),np.asarray(fake); ks=float(ks_2samp(real,fake).statistic); w1=float(wasserstein_distance(real,fake)); med=float(abs(np.median(real)-np.median(fake))/np.median(real))
 runs.append({'seed':seed,'intervals':len(real),'KS':ks,'W1_s':w1,'median_relative_error':med,'real_quantiles':np.quantile(real,[.1,.5,.9,.99]).tolist(),'generated_quantiles':np.quantile(fake,[.1,.5,.9,.99]).tolist(),'real_pause_fraction_over1s':float((real>1).mean()),'generated_pause_fraction_over1s':float((fake>1).mean()),'gates_pass':bool(ks<=.1 and w1<=.03 and med<=.15)})
long=json.loads((OUT/'typing_tempo_validation.json').read_text())['long_sequence']; drift=[abs(r['window_wpm'][-1]/r['window_wpm'][0]-1) for r in long]
report={'downloaded_participants':len(files),'usable_participants':len({r[0] for r in rows}),'stats':stats,'test_intervals':len(y),'marginal_NLL_log_seconds':nll,'single_lognormal_NLL_log_seconds':baseline,'runs':runs,'long_first_last_relative_drift':drift,
'gates_pass':bool(nll<baseline and all(r['gates_pass'] for r in runs) and max(drift)<=.25),'evaluation_seconds':time.time()-start}
(OUT/'typing_fresh_results.json').write_text(json.dumps(report,indent=2)); print(json.dumps(report,indent=2),flush=True)
