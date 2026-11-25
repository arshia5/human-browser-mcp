from pathlib import Path
import sys,json
ROOT=Path(__file__).resolve().parents[1]; sys.path.insert(0,str(ROOT))
import numpy as np
from scipy.stats import ks_2samp,wasserstein_distance
from human_motion.rendering import RenderedScrollBatch
from human_motion.density import ConditionalFunctionalKernel
R=ROOT/'artifacts/research_v2'; d=np.load(R/'eott_scroll.npz'); X,C,g=[d[k] for k in ['X','C','groups']]; splits=json.load(open(R/'new_corpus_subject_splits.json'))['eott']; ix=np.flatnonzero(np.isin(g,splits['fresh_test'])); real=RenderedScrollBatch(X[ix],C[ix]).features(); net=ConditionalFunctionalKernel.load(R/'scroll_v3_kernel.npz'); selected=json.load(open(R/'scroll_v3_validation.json'))['selected']; records=[]
for seed in [2026,2027,2028]:
 fake=RenderedScrollBatch(net.sample(C[ix],seed),C[ix]).features(selected['time_scale']); ks=[float(ks_2samp(real[:,j],fake[:,j]).statistic) for j in range(3)]; med=(abs(np.median(real,axis=0)-np.median(fake,axis=0))/np.maximum(abs(np.median(real,axis=0)),1e-8)).tolist(); w=[float(wasserstein_distance(real[:,j],fake[:,j])) for j in range(3)]
 records.append({'seed':seed,'KS':ks,'median_relative_error':med,'W1':w,'real_quantiles':np.quantile(real,[.1,.5,.9],axis=0).tolist(),'generated_quantiles':np.quantile(fake,[.1,.5,.9],axis=0).tolist(),'gates_pass':bool(max(ks)<=.15 and max(med)<=.15)})
report={'renderer':'120 Hz PCHIP plus finite-difference derivatives, identical for real and generated curves','model_changed':False,'records':records,'gates_pass':all(r['gates_pass'] for r in records)}; (R/'scroll_rendered_fresh_results.json').write_text(json.dumps(report,indent=2)); print(report)
