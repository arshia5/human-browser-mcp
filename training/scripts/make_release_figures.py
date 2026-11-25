"""Generate report figures from measured results and the public inference API."""
import os
os.environ.setdefault('MPLBACKEND','Agg'); os.environ.setdefault('MPLCONFIGDIR','/tmp/human-motion-mpl')
from pathlib import Path
import sys,json
ROOT=Path(__file__).resolve().parents[1]; sys.path.insert(0,str(ROOT))
import numpy as np
import matplotlib.pyplot as plt
from matplotlib.ticker import MaxNLocator
from human_motion.runtime import InteractionModels
from human_motion.rendering import RenderedScrollBatch
from human_motion.data import typing_examples
from human_motion.tempo import sample_tempo
OUT=ROOT/'output/report_figures'; OUT.mkdir(parents=True,exist_ok=True); models=InteractionModels(ROOT/'artifacts/usable_models')
plt.rcParams.update({'font.size':10,'axes.spines.top':False,'axes.spines.right':False,'figure.facecolor':'white'})
def save(fig,name):
 for ax in fig.axes:
  if max(abs(v) for v in ax.get_xlim())>=10000:
   ax.ticklabel_format(axis='x',style='sci',scilimits=(0,0))
   ax.xaxis.set_major_locator(MaxNLocator(nbins=4))
 fig.tight_layout(); fig.savefig(OUT/name,dpi=190,bbox_inches='tight'); plt.close(fig)
# Actual release schedules.
fig,axes=plt.subplots(1,2,figsize=(10,3.8))
for seed in range(10):
 p=models.mouse((200,300),(900,650),screen_size=(1920,1080),seed=seed)
 axes[0].plot(p[:,1],p[:,2],alpha=.75,lw=1.3); v=np.linalg.norm(np.gradient(p[:,1:],p[:,0],axis=0),axis=1); axes[1].plot(p[:,0],v,alpha=.6,lw=1.1)
axes[0].scatter([200,900],[300,650],c='black',s=16,zorder=10); axes[0].invert_yaxis(); axes[0].set(xlabel='X (pixels)',ylabel='Y (pixels)',title='10 draws, same endpoints'); axes[1].set(xlabel='Time (s)',ylabel='Speed (pixels/s)',title='Learned timing, 120 Hz schedules'); save(fig,'mouse_examples.png')
# Out-of-person CV distributions: every point was generated without its person's data.
CV=ROOT/'artifacts/pointing_v3/nested_rendered'; cv=json.load(open(CV/'results.json')); real=np.concatenate([np.load(CV/f'fold_{i}_predictions.npz')['real'] for i in range(5)]); fake=np.concatenate([np.load(CV/f'fold_{i}_predictions.npz')['generated'][0] for i in range(5)])
labels=['Duration (s)','Path length / distance','Lateral deviation / distance','Peak speed (px/s)','Peak acceleration (px/s²)']
fig,axes=plt.subplots(2,3,figsize=(10,5.5))
for j,ax in enumerate(axes.flat):
 if j==5: ax.axis('off'); ax.text(.05,.65,'All reference participants are\nexcluded from their prediction model.\n\nPanels stop at the larger 99th percentile;\nreported metrics use all values.',va='top',fontsize=10); continue
 upper=max(np.quantile(real[:,j],.99),np.quantile(fake[:,j],.99)); bins=np.linspace(0,upper,45)
 ax.hist(real[:,j],bins=bins,density=True,alpha=.55,label='Held-out human'); ax.hist(fake[:,j],bins=bins,density=True,alpha=.55,label='Generated'); ax.set_title(labels[j],fontsize=10); ax.tick_params(labelsize=8)
 if j==0: ax.legend(fontsize=8)
save(fig,'mouse_cv_distributions.png')
fig,ax=plt.subplots(figsize=(9,3)); x=np.arange(5); ks=[max(max(r['KS']) for r in f['outer_tests']) for f in cv['folds']]; med=[max(max(r['median_relative_error']) for r in f['outer_tests']) for f in cv['folds']]
ax.bar(x-.18,ks,.36,label='Largest KS'); ax.bar(x+.18,med,.36,label='Largest median error'); ax.axhline(.15,c='#a73535',ls='--',label='0.15 threshold'); ax.set(xticks=x,xticklabels=[f'Fold {i+1}' for i in x],ylabel='Fraction',title='Individual-fold variation is retained'); ax.legend(ncol=3,fontsize=8); save(fig,'mouse_fold_checks.png')
fig,ax=plt.subplots(figsize=(9,3))
for i in range(5):
 ledger=json.load(open(CV/f'fold_{i}_selection.json')); scales=sorted({r['time_scale'] for r in ledger}); score=[min(r['score'] for r in ledger if r['time_scale']==s) for s in scales]; ax.plot(scales,score,marker='o',ms=3,label=f'Fold {i+1}')
ax.set(xlabel='Timing factor',ylabel='Validation normalized W1',title='Renderer-aware inner validation'); ax.legend(ncol=5,fontsize=8); save(fig,'mouse_selection.png')
# Fresh scroll evaluation and generated schedules.
R=ROOT/'artifacts/research_v2'; d=np.load(R/'eott_scroll.npz'); X,C,G=[d[k] for k in ['X','C','groups']]; splits=json.load(open(R/'new_corpus_subject_splits.json'))['eott']; ix=np.flatnonzero(np.isin(G,splits['fresh_test'])); real=RenderedScrollBatch(X[ix],C[ix]).features(); fake=RenderedScrollBatch(models.scroll_model.sample(C[ix],seed=2026),C[ix]).features(models.registry['scroll']['time_scale'])
fig,axes=plt.subplots(1,3,figsize=(10,3.2))
for j,(ax,label) in enumerate(zip(axes,['Duration (s)','Peak speed (CSS px/s)','Peak acceleration (CSS px/s²)'])):
 upper=max(np.quantile(real[:,j],.99),np.quantile(fake[:,j],.99)); bins=np.linspace(0,upper,35); ax.hist(real[:,j],bins=bins,density=True,alpha=.55,label='Fresh human'); ax.hist(fake[:,j],bins=bins,density=True,alpha=.55,label='Generated'); ax.set_title(label,fontsize=9); ax.tick_params(labelsize=8)
axes[0].legend(fontsize=8); save(fig,'scroll_fresh_distributions.png')
fig,axes=plt.subplots(1,3,figsize=(10,3.2))
for seed in range(6):
 p=models.scroll(800,direction='down',seed=seed)
 for j,ax in enumerate(axes): ax.plot(p[:,0],p[:,j+1],alpha=.7,lw=1.1)
for ax,label in zip(axes,['Position (CSS px)','Speed (CSS px/s)','Acceleration (CSS px/s²)']): ax.set(xlabel='Time (s)',ylabel=label); ax.tick_params(labelsize=8)
save(fig,'scroll_examples.png')
fig,ax=plt.subplots(figsize=(9,2.8)); p,meta=models.scroll(12000,seed=42,return_metadata=True); ax.plot(p[:,0],p[:,1]); ax.set(xlabel='Time (s)',ylabel='Position (CSS px)',title=f'12,000 px composed from {meta["bout_count"]} learned bouts and observed gaps'); save(fig,'scroll_composition.png')
# Independent typing test samples, deterministic reproduction of seed 2026.
manifest=json.load(open(ROOT/'data/raw/aalto_fresh/manifest.json')); rows,_=typing_examples([ROOT/'data/raw/aalto_fresh'/r['file'] for r in manifest]); chosen=np.random.default_rng(2026).choice(len(rows),min(1000,len(rows)),replace=False); real=[]; fake=[]
for j,i in enumerate(chosen):
 _,pairs,y=rows[i]; text=chr(pairs[0][0]+31)+''.join(chr(pair[1]+31) for pair in pairs); ds=models.typing(text,seed=2026+j*9973); real.extend(np.exp(y)); fake.extend(ds[1:])
fig,ax=plt.subplots(figsize=(8,3)); bins=np.geomspace(.005,10,75); ax.hist(real,bins=bins,density=True,alpha=.55,label='Fresh human'); ax.hist(fake,bins=bins,density=True,alpha=.55,label='Generated'); ax.set(xscale='log',xlabel='Inter-key interval (s)',ylabel='Density'); ax.legend(); save(fig,'typing_fresh_distribution.png')
new=json.load(open(R/'typing_tempo_validation.json')); fig,axes=plt.subplots(1,2,figsize=(10,3)); h=np.array(new['history']); axes[0].plot(np.arange(1,len(h)+1),h[:,0],label='Train, known style'); axes[0].plot(np.arange(1,len(h)+1),h[:,1],label='Validation, marginal style'); axes[0].set(xlabel='Epoch',ylabel='NLL (log seconds)',title='Different conditioning settings'); axes[0].legend(fontsize=8)
for rec in new['long_sequence']:
 w=np.array(rec['window_wpm']); axes[1].plot(np.arange(1,len(w)+1),w/w[0],label=f'Seed {rec["seed"]}')
axes[1].axhline(1,c='gray',ls='--',lw=.8); axes[1].set(xlabel='200-character window',ylabel='WPM / first-window WPM',title='Persistent tempo over long input'); axes[1].legend(fontsize=8); save(fig,'typing_training_and_stability.png')
old=json.load(open(R/'typing_long_sequence_checks.json')); fig,axes=plt.subplots(1,2,figsize=(10,3))
for rec in old:
 w=np.array(rec['WPM_windows']); axes[0].plot(np.arange(1,len(w)+1),w/w[0],label=f'Seed {rec["seed"]}')
for rec in new['long_sequence']:
 w=np.array(rec['window_wpm']); axes[1].plot(np.arange(1,len(w)+1),w/w[0],label=f'Seed {rec["seed"]}')
for ax,title in zip(axes,['Original GRU','Persistent-tempo mixture AR']): ax.set(xlabel='200-character window',ylabel='WPM / first-window WPM',title=title); ax.axhline(1,c='gray',ls='--',lw=.8); ax.legend(fontsize=8)
save(fig,'typing_drift_comparison.png')
text='Hello, this is a typing example.'; d=models.typing(text,seed=42); fig,ax=plt.subplots(figsize=(9,2.6)); ax.bar(np.arange(len(d)),d); ax.set(xlabel='Character index',ylabel='Delay (s)',title=text); save(fig,'typing_example.png')
print('Saved report figures',OUT)
