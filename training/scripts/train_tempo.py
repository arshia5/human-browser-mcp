import os
os.environ.setdefault('OMP_NUM_THREADS','4')
from pathlib import Path
import sys,json,copy,time
ROOT=Path(__file__).resolve().parents[1]; sys.path.insert(0,str(ROOT))
import numpy as np
import torch
from torch.utils.data import DataLoader
from human_motion.data import typing_examples,split_groups
from human_motion.tempo import *
from scipy.stats import wasserstein_distance,ks_2samp
OUT=ROOT/'artifacts/research_v2'; torch.manual_seed(42); torch.set_num_threads(4)
manifest=json.loads((ROOT/'artifacts/full_training/typing_download_manifest.json').read_text()); files=[ROOT/'data/raw/aalto'/r['file'] for r in manifest]
rows,stats=typing_examples(files); g=np.array([r[0] for r in rows]); tr,va,te=split_groups(g); training=[rows[i] for i in tr]; validation=[rows[i] for i in va]
users,styles=style_bank(training); style_map=dict(zip(users,styles)); bank=styles[np.random.default_rng(42).choice(len(styles),96,replace=False)]
loader=DataLoader(training,batch_size=128,shuffle=True,collate_fn=lambda rows:known_style_batch(rows,style_map),num_workers=0)
net=TempoMixtureAR(); opt=torch.optim.AdamW(net.parameters(),lr=.001,weight_decay=1e-4); best=float('inf'); history=[]; start=time.time()
epochs=30
if '--evaluate-only' in sys.argv:
 package=torch.load(OUT/'typing_tempo_ar.pt',map_location='cpu',weights_only=True)
 net.load_state_dict(package['state']); styles=package['styles'].numpy(); history=package['history']; best_epoch=package['best_epoch']; best=min(h[1] for h in history); state=copy.deepcopy(net.state_dict()); epochs=0
for epoch in range(epochs):
 net.train(); total=0; n=0
 for pairs,prev,y,mask,mean,scale in loader:
  loss=-net.log_prob(net(pairs),y,prev,mean,scale)[mask].mean(); opt.zero_grad(); loss.backward(); torch.nn.utils.clip_grad_norm_(net.parameters(),1); opt.step()
  count=int(mask.sum()); total+=float(loss.detach())*count; n+=count
 val=marginal_nll(net,validation,bank); history.append([total/n,val]); print(epoch+1,total/n,val,f'{time.time()-start:.1f}s',flush=True)
 if val<best: best=val; state=copy.deepcopy(net.state_dict()); best_epoch=epoch+1
net.load_state_dict(state); net.eval()
torch.save({'config':net.config,'state':state,'styles':torch.tensor(styles),'history':history,'best_epoch':best_epoch,'style_users':users},OUT/'typing_tempo_ar.pt')
# Validation free-running diagnostic; original test remains historical, not fresh.
real=[]; fake=[]
for i in np.random.default_rng(2026).choice(va,min(500,len(va)),replace=False):
 _,pairs,y=rows[i]; text=chr(pairs[0][0]+31)+''.join(chr(pair[1]+31) for pair in pairs)
 ds,style=sample_tempo(net,text,styles,seed=int(i)); real.extend(np.exp(y)); fake.extend(ds[1:])
text=('Hello, this is a longer typing test. We want steady rhythm with occasional pauses, not cumulative drift. ')*20
long=[]
for seed in [2026,2027,2028]:
 ds,style=sample_tempo(net,text,styles,seed=seed); window=[float(12*200/sum(ds[i:i+200])) for i in range(1,len(ds)-200,200)]
 long.append({'seed':seed,'style':style,'window_wpm':window,'median_interval_s':float(np.median(ds[1:])),'pause_over_1s_fraction':float(np.mean(ds[1:]>1))})
report={'best_epoch':best_epoch,'validation_marginal_NLL':best,'validation_interval_W1_s':float(wasserstein_distance(real,fake)),'validation_KS':float(ks_2samp(real,fake).statistic),'validation_real_q10_q50_q90':np.quantile(real,[.1,.5,.9]).tolist(),'validation_generated_q10_q50_q90':np.quantile(fake,[.1,.5,.9]).tolist(),'long_sequence':long,'seconds':time.time()-start,'parameters':sum(p.numel() for p in net.parameters()),'history':history}
(OUT/'typing_tempo_validation.json').write_text(json.dumps(report,indent=2)); print(json.dumps({k:v for k,v in report.items() if k!='history'},indent=2),flush=True)
