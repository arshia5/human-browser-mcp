from pathlib import Path
import shutil
import nbformat as nb
ROOT=Path(__file__).resolve().parents[1]; folder=ROOT/'notebooks'; archived=folder/'baselines'; archived.mkdir(exist_ok=True)
for name in ['01_mouse.ipynb','02_scroll.ipynb','03_typing.ipynb']:
 dest=archived/name
 if not dest.exists(): shutil.copy2(folder/name,dest)
def md(s): return nb.v4.new_markdown_cell(s)
def cell(s): return nb.v4.new_code_cell(s)
def save(name,cells):
 book=nb.v4.new_notebook(cells=cells,metadata={'kernelspec':{'name':'human-motion','display_name':'Human Motion (.venv)','language':'python'},'language_info':{'name':'python','version':'3.14'}}); nb.validate(book); nb.write(book,folder/name)
setup='''from pathlib import Path
import os, sys, json, time
ROOT=next(p for p in [Path.cwd(),*Path.cwd().parents] if (p/'human_motion').is_dir())
sys.path.insert(0,str(ROOT))
os.environ.setdefault('MPLCONFIGDIR',str(ROOT/'tmp/mpl'))
import numpy as np
import pandas as pd
import matplotlib.pyplot as plt
from IPython import get_ipython
if get_ipython() is not None:
    get_ipython().run_line_magic("matplotlib", "inline")
import torch
from threadpoolctl import threadpool_limits
from human_motion.runtime import InteractionModels
from human_motion.density import ConditionalFunctionalKernel
from human_motion.notebook_utils import candidate_bundle
torch.set_num_threads(4)
BUNDLE=ROOT/'artifacts/usable_models'
registry=json.loads((BUNDLE/'registry.json').read_text())
print('Released model bundle:',registry['status'])
'''
mouse=[md('''# Train and use the mouse model

The current model is a **conditional empirical functional mixture with local interpolation**. It learns from recorded target-acquisition movements and samples complete correlated paths and durations, then retargets them to exact endpoints. The selected nonparametric model performed better than the tested CVAE and Real NVP baselines. It retains training trajectory centers and interpolates locally; it is not a transformer or LSTM.

**Source:** [ABCurves static v2.0.0](https://github.com/optima-manent/ABCurves), Optima Manent, CC BY 4.0. Published collection SHA, inner-archive hashes, consumed artifact hashes, journal CRCs, native report-block CRCs and device/clock invariants were checked. The adapter is our own documented parser, not the upstream Windows semantic validator. Only successful, technically uninterrupted acquisitions with native-to-render camera alignment were used. Initial reaction latency is excluded; within-movement pauses remain.

This notebook refits the selected deployment model on all accepted data. Its recorded performance estimate comes from **nested subject-separated cross-validation** of the training procedure, not in-sample scoring of this refit. Internal research CV is distinct from an untouched external test. One earlier fixed-split evaluation failed; those results remain in the report. Population-level similarity does not guarantee the same timing as any particular person.
'''),cell(setup),md('''## Prepare the verified cached data

The full collection is about 1.7 GB compressed; native data are read from sealed session ZIPs rather than unpacking all raw evidence. On a new machine, run these commands from the project root:

```sh
python scripts/download_abcurves_collection.py
python scripts/fetch_eott_logs.py
python scripts/prepare_final_data.py
```

The preprocessing policy and source rejection counts are saved in `artifacts/pointing_v3/`. No path-curvature or straightness filter was used to make the results easier.
'''),cell('''state=json.loads((ROOT/'artifacts/pointing_v3/preparation_state.json').read_text())
arrays=[np.load(item['prepared']) for item in state['sessions'].values()]
X=np.concatenate([d['X'] for d in arrays]); C=np.concatenate([d['C'] for d in arrays]); groups=np.concatenate([d['groups'] for d in arrays])
print('Accepted paths:',len(X),'participants:',len(set(groups)))
print('Representation:',X.shape,'conditions:',C.shape)
print('Conditions: log distance, direction cosine, direction sine')
print('Target radius is not an input; its variability is marginalized over the recorded tasks.')
'''),md('''## Fit the selected conditional generative model

Each trajectory is represented with 62 interior XY residuals plus log duration. Translation, rotation and distance normalization let the same learned shape serve new endpoints. Nearest-condition weights select a trajectory center; a continuous blend with a similar training shape creates a new sample while preserving geometry/timing correlations. A 16-dimensional PCA space is used only to find similar shapes, not to discard output detail.

Deployment settings are aggregated from inner-validation choices across the five outer subject folds. The final fit below uses all accepted trajectories. This is a CPU fit suitable for the M2 Max and 32 GB RAM.
'''),cell('''spec=registry['mouse']; output=ROOT/'artifacts/notebook_runs/mouse'; output.mkdir(parents=True,exist_ok=True)
started=time.perf_counter()
with threadpool_limits(limits=4):
    model=ConditionalFunctionalKernel(spec['neighbors'],spec['blend']).fit(X,C,duration_correction=spec['duration_correction'])
model.save(output/'mouse_model.npz')
print('Fit seconds:',time.perf_counter()-started)
print({k:spec[k] for k in ['neighbors','blend','duration_correction','time_scale']})
candidate=candidate_bundle(BUNDLE,output,'mouse',output/'mouse_model.npz')
models=InteractionModels(candidate,_allow_candidate=True)
'''),md('''## Generate paths and inspect their timing

Give start/end coordinates and, when available, the screen width/height. Output columns are time in seconds, X in pixels and Y in pixels. The 120 Hz renderer interpolates the learned phase profile; output durations and geometry remain stochastic. Screen-aware rejection and a documented safe deformation handle edge cases. Neither this notebook nor the API sends OS input.
'''),cell('''paths=[models.mouse((200,300),(900,650),screen_size=(1920,1080),seed=i) for i in range(8)]
fig,axes=plt.subplots(1,2,figsize=(12,4))
for p in paths:
    axes[0].plot(p[:,1],p[:,2],alpha=.7)
    speed=np.linalg.norm(np.gradient(p[:,1:],p[:,0],axis=0),axis=1)
    axes[1].plot(p[:,0],speed,alpha=.7)
    np.testing.assert_allclose(p[0,1:],[200,300]); np.testing.assert_allclose(p[-1,1:],[900,650])
axes[0].invert_yaxis(); axes[0].set(xlabel='X pixels',ylabel='Y pixels',title='Same endpoints, different paths')
axes[1].set(xlabel='Time (s)',ylabel='Speed (pixels/s)'); plt.tight_layout(); plt.show()
pd.DataFrame(paths[0],columns=['time_s','x_px','y_px']).to_csv(output/'mouse_example.csv',index=False)
'''),md('''## Recorded out-of-subject verification

Every outer-fold prediction excludes that person's complete data from fitting and hyperparameter selection. The table below reproduces the saved assessment of the training procedure. All five population KS statistics and median errors passed for three seeds; individual-fold results and the earlier failures are retained. The API's bounds and latency checks are separate operational tests.
'''),cell('''evaluation=json.loads((ROOT/'artifacts/pointing_v3/nested_rendered/results.json').read_text())
features=['duration','path length ratio','lateral deviation ratio','peak speed','peak acceleration']
summary=[]
for j,name in enumerate(features):
    summary.append({'feature':name,'max_KS_across_seeds':max(r['KS'][j] for r in evaluation['population_out_of_subject']),
                    'max_median_relative_error':max(r['median_relative_error'][j] for r in evaluation['population_out_of_subject'])})
display(pd.DataFrame(summary))
print('Population gates passed:',evaluation['population_gates_pass'])
print('Individual folds passing all seeds:',sum(all(r['gates_pass'] for r in fold['outer_tests']) for fold in evaluation['folds']),'of',len(evaluation['folds']))
'''),md('''## Re-run model selection or use the verified release

Set `RUN_NESTED_CV=True` to rerun the complete internal nested subject evaluation. Changing a model after looking at test results makes that test historical; obtain new evidence for subsequent claims. The final report documents the source/task limits and the retained failures.
'''),cell('''RUN_NESTED_CV=False
if RUN_NESTED_CV:
    import subprocess
    subprocess.run([sys.executable,str(ROOT/'scripts/nested_pointing_validation.py')],cwd=ROOT,check=True)
verified=InteractionModels(BUNDLE)
print(verified.mouse((100,100),(600,400),seed=42)[:3])
'''),md('See [the detailed report](../output/pdf/usable_models_report.pdf). The original CVAE notebook is preserved under `baselines/`.')]
save('01_mouse.ipynb',mouse)
scroll=[md('''# Train and use the scrolling model

The current model is a **conditional empirical functional mixture** with a train-fitted log-distance/duration correction. Given an amount and sign, it samples correlated displacement increments and duration. The 120 Hz renderer supplies position, speed and acceleration.

**Source:** [The Eye of the Typer (EOTT), ETRA 2018](https://webgazer.cs.brown.edu/data/), Brown HCI Group / Papoutsaki and colleagues. We downloaded event logs and metadata, not videos. The site has a GPLv3 footer; no separate dataset-specific license was identified. Preserve attribution and resolve redistribution terms before publishing the stored trajectory centers. This notebook uses the public research download locally.

**Important units:** these are rendered page offsets in CSS pixels. They are not raw wheel notches or trackpad hardware commands. Horizontal output rotates a vertical timing profile; horizontal realism has not been validated. The tested population is scrolling in these browser tasks.
'''),cell(setup),md('## Load participant-separated scroll bouts'),cell('''d=np.load(ROOT/'artifacts/research_v2/eott_scroll.npz'); X,C,groups=[d[k] for k in ['X','C','groups']]
splits=json.loads((ROOT/'artifacts/research_v2/new_corpus_subject_splits.json').read_text())['eott']
train=np.flatnonzero(np.isin(groups,splits['train'])); validation=np.flatnonzero(np.isin(groups,splits['validation'])); test=np.flatnonzero(np.isin(groups,splits['fresh_test']))
for a,b in [(train,validation),(train,test),(validation,test)]: assert not set(groups[a])&set(groups[b])
print('Bouts train/validation/test:',list(map(len,[train,validation,test])))
print('Each profile: 63 centered log increments + log duration; conditions: log amount and sign.')
'''),md('''## Fit

The normalized increments become positive fractions through softmax, guaranteeing monotone progress and exact total distance. The original template geometry and timing stay coupled. A training-only regression adjusts log duration when the requested amount differs from the nearby center. The selected kernel width and blend came from validation subjects; final test subjects were not used to select them.
'''),cell('''choice=json.loads((ROOT/'artifacts/research_v2/scroll_v3_validation.json').read_text())['selected']
output=ROOT/'artifacts/notebook_runs/scroll'; output.mkdir(parents=True,exist_ok=True)
with threadpool_limits(limits=4):
    model=ConditionalFunctionalKernel(choice['neighbors'],choice['blend']).fit(X[train],C[train],duration_correction=choice['duration_correction'])
model.save(output/'scroll_model.npz')
print({k:choice[k] for k in ['neighbors','blend','duration_correction','duration_slope','time_scale']})
candidate=candidate_bundle(BUNDLE,output,'scroll',output/'scroll_model.npz')
models=InteractionModels(candidate,_allow_candidate=True)
'''),md('''## Sample position, velocity and acceleration

Positive is down/right; negative is up/left. With an explicit direction, use a nonnegative amount. Large requests are composed from supported-size bouts and short observed inter-bout gaps. That composition policy is separate from the learned single-bout distribution.
'''),cell('''profiles=[models.scroll(800,direction='down',seed=i) for i in range(6)]
fig,axes=plt.subplots(1,3,figsize=(13,3.5))
for p in profiles:
    for j,ax in enumerate(axes): ax.plot(p[:,0],p[:,j+1],alpha=.7)
    np.testing.assert_allclose(p[-1,1],800); assert (np.diff(p[:,0])>0).all()
for ax,label in zip(axes,['Position (CSS px)','Velocity (CSS px/s)','Acceleration (CSS px/s²)']): ax.set(xlabel='Time (s)',ylabel=label)
plt.tight_layout(); plt.show()
pd.DataFrame(profiles[0],columns=['time_s','position_css_px','velocity_css_px_s','acceleration_css_px_s2']).to_csv(output/'scroll_example.csv',index=False)
long_profile,meta=models.scroll(12000,seed=42,return_metadata=True)
print('Long request metadata:',meta)
'''),md('''## Recorded fresh-participant results

These are the original frozen model's held-out results, not an independent test of arbitrary future notebook changes. The 461 bouts came from subjects excluded from fitting and calibration. Source data beyond the 120 Hz representation or physical OS input calibration remain outside this assessment.
'''),cell('''evaluation=json.loads((ROOT/'artifacts/research_v2/scroll_v3_fresh_results.json').read_text())
rows=[]
for j,name in enumerate(['duration','peak speed','peak acceleration']):
    rows.append({'feature':name,'max_KS':max(r['KS'][j] for r in evaluation['runs']),
                 'max_median_relative_error':max(r['median_relative_error'][j] for r in evaluation['runs'])})
display(pd.DataFrame(rows)); print('Frozen model gates:',evaluation['gates_pass'])
'''),md('See [the detailed report](../output/pdf/usable_models_report.pdf). The original scroll CVAE experiment is preserved under `baselines/`.')]
save('02_scroll.ipynb',scroll)
typing=[md('''# Train stable typing delays

The released model uses a **persistent latent tempo plus a character-conditioned five-component mixture autoregression**. A two-hidden-layer MLP (128 units per layer), 24-dimensional character embeddings and bounded autoregressive coefficients predict timing distributions. The current model has 27,668 neural parameters. It has no recurrent hidden state that can drift into a different pace during a long text.

One training-derived anonymous tempo style is sampled for the whole text. Each next delay depends on the character pair, previous delay and that persistent tempo. This preserves variation and local rhythm without repeatedly switching people.

**Source:** [136M Keystrokes, Dhakal et al., CHI 2018](https://userinterfaces.aalto.fi/136Mkeystrokes/). Research/non-commercial use with attribution. The 1,000-person training/development subset is separate from the 300 later-downloaded evaluation participants. Intervals outside 5 ms-10 s, editing/control interruptions and unsupported characters are excluded and counted.

**Supported input:** printable ASCII transcription. It produces keydown intervals, not key-up times, typos, composition pauses or IME actions. First-character delay is 0; caller response latency is separate. Unicode, newlines and tabs are rejected explicitly rather than assigned unvalidated timings.
'''),cell(setup),cell('''from human_motion.data import typing_examples,split_groups
from human_motion.tempo import TempoMixtureAR,style_bank,known_style_batch,marginal_nll,sample_tempo
from torch.utils.data import DataLoader
import copy
manifest=json.loads((ROOT/'artifacts/full_training/typing_download_manifest.json').read_text())
files=[ROOT/'data/raw/aalto'/r['file'] for r in manifest]
rows,stats=typing_examples(files); groups=np.array([r[0] for r in rows]); train,val,test=split_groups(groups)
training=[rows[i] for i in train]; validation=[rows[i] for i in val]
print(stats); print('Window counts:',len(train),len(val),len(test))
users,styles=style_bank(training); style_map=dict(zip(users,styles))
# Training users supply the entire prior. No evaluation person's style is fitted.
validation_bank=styles[np.random.default_rng(42).choice(len(styles),96,replace=False)]
'''),md('''## Train with a persistent tempo

The training loss conditions on a training person's empirical tempo. Validation integrates over 96 training-only styles. Those are different conditioning settings, so a gap between the two curves is not a standard same-objective overfitting gap. Final independent likelihood evaluation integrates over all 711 training styles.

The AR coefficient is bounded in magnitude by 0.85, limiting propagation of previous-delay disturbances. Sampling is stochastic and interval bounds are explicit.
'''),cell('''torch.manual_seed(42)
net=TempoMixtureAR(); optimizer=torch.optim.AdamW(net.parameters(),lr=.001,weight_decay=1e-4)
loader=DataLoader(training,batch_size=128,shuffle=True,num_workers=0,collate_fn=lambda r:known_style_batch(r,style_map))
EPOCHS=30
history=[]; best=float('inf'); started=time.perf_counter()
for epoch in range(EPOCHS):
    net.train(); total=0.; count=0
    for pairs,prev,y,mask,mean,scale in loader:
        loss=-net.log_prob(net(pairs),y,prev,mean,scale)[mask].mean()
        optimizer.zero_grad(); loss.backward(); torch.nn.utils.clip_grad_norm_(net.parameters(),1); optimizer.step()
        n=int(mask.sum()); total+=float(loss.detach())*n; count+=n
    score=marginal_nll(net,validation,validation_bank)
    history.append([total/count,score])
    if score<best: best=score; selected_state=copy.deepcopy(net.state_dict()); best_epoch=epoch+1
    if epoch%5==0 or epoch==EPOCHS-1: print(epoch+1,'train known-style NLL',total/count,'validation marginal NLL',score)
net.load_state_dict(selected_state); net.eval()
output=ROOT/'artifacts/notebook_runs/typing'; output.mkdir(parents=True,exist_ok=True)
torch.save({'config':net.config,'state':selected_state,'styles':torch.tensor(styles),'style_users':users,'history':history,'best_epoch':best_epoch},output/'typing_model.pt')
print('Selected epoch:',best_epoch,'elapsed seconds:',time.perf_counter()-started)
plt.plot(history); plt.legend(['Train, known style','Validation, marginalized style']); plt.xlabel('Epoch'); plt.ylabel('NLL (log seconds)'); plt.show()
'''),md('## Generate one delay per character'),cell('''text='Hello, this is a typing example.'
delays,style=sample_tempo(net,text,styles,seed=42)
schedule=pd.DataFrame({'character':list(text),'delay_s':delays,'keydown_time_s':np.cumsum(delays)})
assert len(delays)==len(text) and delays[0]==0 and (delays[1:]>0).all()
display(schedule); print('Anonymous tempo:',style)
schedule.to_csv(output/'typing_example.csv',index=False)
plt.bar(range(len(text)),delays); plt.xlabel('Character index'); plt.ylabel('Delay (s)'); plt.show()
'''),md('''## Check long-sequence stability and recorded independent results

The repeated text below holds content constant while checking for a systematic pace shift. Some variation is natural; stable tempo is not constant timing. The independent assessment used 267 usable people from 300 newly downloaded people, all excluded from the earlier cache.
'''),cell('''long_text=('Hello, this is a longer typing test. We want steady rhythm with occasional pauses, not cumulative drift. ')*20
fig,ax=plt.subplots(figsize=(9,3))
for seed in [2026,2027,2028]:
    d,_=sample_tempo(net,long_text,styles,seed=seed)
    wpm=[12*200/sum(d[i:i+200]) for i in range(1,len(d)-200,200)]
    ax.plot(wpm,label=f'Seed {seed}')
ax.set(xlabel='200-character window',ylabel='WPM proxy'); ax.legend(); plt.show()
evaluation=json.loads((ROOT/'artifacts/research_v2/typing_fresh_results.json').read_text())
print({k:evaluation[k] for k in ['usable_participants','marginal_NLL_log_seconds','single_lognormal_NLL_log_seconds','gates_pass']})
print('Recorded verification describes the released model, not a new independent test of this refit.')
'''),md('''## Use the verified API

```python
models = InteractionModels(BUNDLE)
delays = models.typing("Type this text.", seed=42)
schedule = models.typing_schedule("Type this text.", seed=42)
```

See [the detailed report](../output/pdf/usable_models_report.pdf). Earlier GRU and smoke experiments are preserved under `baselines/` and in the research artifacts.
''')]
save('03_typing.ipynb',typing)
print('Wrote the three current training notebooks; original baselines preserved')
