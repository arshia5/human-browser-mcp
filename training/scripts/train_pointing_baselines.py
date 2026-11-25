"""Same-corpus neural baselines, selected without fresh test access."""
import os
os.environ.setdefault('MPLBACKEND','Agg'); os.environ.setdefault('MPLCONFIGDIR','/tmp/human-motion-mpl')
from pathlib import Path
import sys,json,time
ROOT=Path(__file__).resolve().parents[1]; sys.path.insert(0,str(ROOT))
import numpy as np
import torch
from scipy.stats import ks_2samp,wasserstein_distance
from human_motion.models import fit_motion,seed_all
from human_motion.flows import FunctionalFlow
from scripts.train_all import motion_features
BASE=ROOT/'artifacts/pointing_v3'; OUT=BASE/'baselines'; OUT.mkdir(exist_ok=True); state=json.load(open(BASE/'preparation_state.json')); splits=json.load(open(ROOT/'data/raw/abcurves/subject_splits.json'))
def load(role):
 ds=[np.load(i['prepared']) for i in state['sessions'].values() if i['user'] in splits[role]]
 return np.concatenate([d['X'] for d in ds]),np.concatenate([d['C'] for d in ds])
X,C=load('train'); V,D=load('validation'); real=motion_features(V,D,'mouse'); scale=np.maximum(np.quantile(real,.75,axis=0)-np.quantile(real,.25,axis=0),1e-6)
def score(fake):
 f=motion_features(fake,D,'mouse'); ks=[float(ks_2samp(real[:,j],f[:,j]).statistic) for j in range(5)]; med=(abs(np.median(real,axis=0)-np.median(f,axis=0))/np.maximum(abs(np.median(real,axis=0)),1e-8)).tolist(); w=[float(wasserstein_distance(real[:,j],f[:,j])) for j in range(5)]
 return {'KS':ks,'median_relative_error':med,'W1':w,'score':float(np.mean(np.array(w)/scale)),'gates_pass':bool(max(ks)<=.15 and max(med)<=.15)}
report={'training_examples':len(X),'validation_examples':len(V),'fresh_test_opened':False}; seed_all(42); torch.set_num_threads(4)
print('Training same-data VAE',flush=True); start=time.time(); XX=np.concatenate([X,V]); CC=np.concatenate([C,D]); sp=[np.arange(len(X)),np.arange(len(X),len(XX)),np.array([],int)]
net,h=fit_motion(XX,CC,sp,OUT/'mouse_cvae.pt',epochs=60,dev=torch.device('cpu'))
with torch.no_grad():
 ctx=torch.tensor(D); generated=(net.net.sample((ctx-net.p['cm'])/net.p['cs'])*net.p['xs']+net.p['xm']).numpy()
report['cvae']={'validation':score(generated),'history':h.tolist(),'seconds':time.time()-start}; (OUT/'validation.json').write_text(json.dumps(report,indent=2)); print('VAE metrics',report['cvae']['validation'],flush=True)
print('Training same-data RealNVP',flush=True); start=time.time(); flow=FunctionalFlow().fit(X,C,(V,D),epochs=60); flow.save(OUT/'mouse_flow.pt'); generated=flow.sample(D,seed=2026)
report['realnvp']={'validation':score(generated),'history':flow.history,'seconds':time.time()-start}; (OUT/'validation.json').write_text(json.dumps(report,indent=2)); print('FLOW metrics',report['realnvp']['validation'],flush=True)
