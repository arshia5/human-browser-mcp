"""Train real models, persist reproducible splits, metrics, plots, and checkpoints."""
import os
os.environ.setdefault('MPLBACKEND','Agg')
os.environ.setdefault('MPLCONFIGDIR','/tmp/human-motion-mpl')
from pathlib import Path
import sys,json,time,datetime,hashlib,threading,struct,zlib,concurrent.futures
ROOT=Path(__file__).resolve().parents[1]; sys.path.insert(0,str(ROOT))
import numpy as np
import pandas as pd
import torch
import matplotlib.pyplot as plt
from scipy.stats import wasserstein_distance,ks_2samp
from human_motion.data import *
from human_motion.models import *
RUN=ROOT/'artifacts/full_training'; RUN.mkdir(parents=True,exist_ok=True)
seed_all(42); torch.set_num_threads(4)
summary={'started_utc':datetime.datetime.now(datetime.timezone.utc).isoformat(),'seed':42,'device':str(device()),'torch':torch.__version__,'threads':4,'models':{}}
if '--resume' in sys.argv and (RUN/'results.json').exists():
    summary=json.loads((RUN/'results.json').read_text())
    summary.pop('error',None); summary['status']='running'

def dump():
    temp=RUN/'results.part'; temp.write_text(json.dumps(summary,indent=2)); temp.replace(RUN/'results.json')

def get_typing(users=1000):
    import requests
    from remotezip import RemoteZip
    from requests.adapters import HTTPAdapter
    from urllib3.util.retry import Retry
    folder=ROOT/'data/raw/aalto'; folder.mkdir(parents=True,exist_ok=True)
    manifest_path=RUN/'typing_download_manifest.json'
    if manifest_path.exists():
        entries=json.loads(manifest_path.read_text())
        if len(entries)==users:
            paths=[folder/e['file'] for e in entries]
            if all(p.exists() and hashlib.sha256(p.read_bytes()).hexdigest()==e['sha256'] for p,e in zip(paths,entries)):
                print(f'Reusing {users} verified Aalto participants',flush=True)
                return paths
    print('Fetching Aalto archive directory...',flush=True)
    with RemoteZip(AALTO_URL,timeout=90) as z:
        names=sorted(n for n in z.namelist() if n.endswith('_keystrokes.txt') and '__MACOSX' not in n)
        np.random.default_rng(42).shuffle(names); infos=[z.getinfo(n) for n in names[:users]]
        for n in z.namelist():
            if Path(n).name.lower().startswith('readme'):
                (folder/'source_readme.txt').write_bytes(z.read(n)); break
    local=threading.local()
    def fetch(info):
        p=folder/Path(info.filename).name
        if p.exists() and p.stat().st_size==info.file_size and zlib.crc32(p.read_bytes())==info.CRC: return p
        if not hasattr(local,'session'):
            s=requests.Session(); s.mount('https://',HTTPAdapter(max_retries=Retry(total=4,backoff_factor=.5,status_forcelist=[429,500,502,503,504])))
            local.session=s
        off=info.header_offset; end=off+30+len(info.filename.encode())+4096+info.compress_size
        r=local.session.get(AALTO_URL,headers={'Range':f'bytes={off}-{end}'},timeout=60); r.raise_for_status()
        if r.status_code!=206 or not r.headers.get('Content-Range','').startswith(f'bytes {off}-'): raise ValueError('Server did not honor ZIP range request')
        data=r.content
        fields=struct.unpack_from('<4s5H3I2H',data)
        if fields[0]!=b'PK\x03\x04': raise ValueError('Invalid local ZIP header')
        start=30+fields[-2]+fields[-1]
        raw=data[start:start+info.compress_size]
        decoded=zlib.decompress(raw,-15) if info.compress_type==8 else raw
        if len(decoded)!=info.file_size or zlib.crc32(decoded)!=info.CRC: raise ValueError('ZIP checksum mismatch')
        tmp=p.with_suffix('.part'); tmp.write_bytes(decoded); tmp.replace(p); return p
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        futures=[pool.submit(fetch,info) for info in infos]
        for i,f in enumerate(concurrent.futures.as_completed(futures),1):
            f.result()
            if i%50==0: print(f'Aalto participants cached: {i}/{users}',flush=True)
    paths=[folder/Path(info.filename).name for info in infos]
    (RUN/'typing_download_manifest.json').write_text(json.dumps([{'file':p.name,'sha256':hashlib.sha256(p.read_bytes()).hexdigest()} for p in paths],indent=2))
    return paths

def plots_history(history,kind):
    fig,ax=plt.subplots(figsize=(8,3)); ax.plot(np.arange(1,len(history)+1),history[:,0],label='Training'); ax.plot(np.arange(1,len(history)+1),history[:,1],label='Validation')
    ax.set(xlabel='Epoch',ylabel='Log-delay NLL' if kind=='typing' else 'Reconstruction + weighted KL',title=f'{kind.capitalize()} training'); ax.legend(); fig.tight_layout(); fig.savefig(RUN/f'{kind}_training.png',dpi=160); plt.close(fig)

def compare(real,fake,baseline,names):
    out={}
    for j,name in enumerate(names):
        out[name]={'real_q10_q50_q90':np.quantile(real[:,j],[.1,.5,.9]).tolist(),'generated_q10_q50_q90':np.quantile(fake[:,j],[.1,.5,.9]).tolist(),
                   'wasserstein':float(wasserstein_distance(real[:,j],fake[:,j])),'bootstrap_wasserstein':float(wasserstein_distance(real[:,j],baseline[:,j])),
                   'KS_statistic':float(ks_2samp(real[:,j],fake[:,j]).statistic)}
    return out

def motion_features(X,C,kind):
    u=np.linspace(0,1,64); feats=[]
    for x,c in zip(X,C):
        T=np.exp(np.clip(x[-1],np.log(.06),np.log(5))); distance=np.exp(c[0]); dt=T/63
        if kind=='mouse':
            p=np.zeros((64,2)); p[1:-1]=x[:-1].reshape(62,2); p[:,0]+=u; p*=distance
            vel=np.diff(p,axis=0)/dt; speed=np.linalg.norm(vel,axis=1); acc=np.linalg.norm(np.diff(vel,axis=0)/dt,axis=1)
            feats.append([T,np.linalg.norm(np.diff(p,axis=0),axis=1).sum()/distance,np.abs(p[:,1]).max()/distance,speed.max(),acc.max()])
        else:
            w=np.exp(x[:-1]-max(x[:-1])); w/=w.sum(); vel=w*distance/dt; acc=np.diff(vel)/dt
            feats.append([T,float(vel.max()),float(np.abs(acc).max())])
    return np.array(feats)

def train_motion(kind):
    print(f'Preparing {kind}...',flush=True); started=time.time()
    X,C,g,stats=motion_examples(ROOT/'data/raw/adserp-mouse.zip',kind); splits=split_groups(g)
    np.savez_compressed(RUN/f'{kind}_prepared.npz',X=X,C=C,groups=g)
    (RUN/f'{kind}_split.json').write_text(json.dumps({k:sorted(set(g[ix])) for k,ix in zip(['train','validation','test'],splits)},indent=2))
    tr,va,te=splits; print(kind,stats,'split samples',[len(s) for s in splits],flush=True)
    net,h=fit_motion(X,C,splits,RUN/f'{kind}_cvae.pt',epochs=60,dev=device()); plots_history(h,kind)
    np.savetxt(RUN/f'{kind}_history.csv',h,delimiter=',',header='train_loss,validation_loss',comments='')
    # One prior sample per held-out condition; bootstrap picks from train only.
    rng=np.random.default_rng(2026); cs=np.maximum(C[tr].std(0),.1)
    with torch.no_grad():
        c=torch.tensor(C[te]); generated=(net.net.sample((c-net.p['cm'])/net.p['cs'])*net.p['xs']+net.p['xm']).numpy()
    bootstrap=[]
    for i in te:
        d=np.square((C[tr]-C[i])/cs).sum(1); candidates=np.argpartition(d,min(19,len(d)-1))[:20]
        bootstrap.append(X[tr[rng.choice(candidates)]])
    baseline=np.array(bootstrap)
    names=['duration_s','path_length_ratio','max_lateral_ratio','peak_speed_px_s','peak_acceleration_px_s2'] if kind=='mouse' else ['duration_s','peak_speed_px_s','peak_acceleration_px_s2']
    real=motion_features(X[te],C[te],kind); fake=motion_features(generated,C[te],kind); base=motion_features(baseline,C[te],kind)
    metrics=compare(real,fake,base,names)
    fig,axes=plt.subplots(1,len(names),figsize=(15,3))
    for j,ax in enumerate(axes):
        upper=max(np.quantile(real[:,j],.99),np.quantile(fake[:,j],.99)); bins=np.linspace(0,upper,45)
        ax.hist(real[:,j],bins=bins,density=True,alpha=.5,label='Held-out real'); ax.hist(fake[:,j],bins=bins,density=True,alpha=.5,label='Generated'); ax.set_title(names[j].replace('_',' '),fontsize=9)
    axes[0].legend(fontsize=7); fig.tight_layout(); fig.savefig(RUN/f'{kind}_distributions.png',dpi=180); plt.close(fig)
    if kind=='mouse':
        paths=net.mouse((200,300),(900,650),n=12); fig,ax=plt.subplots(figsize=(7,4))
        for p in paths: ax.plot(p[:,1],p[:,2],alpha=.65)
        ax.scatter([200,900],[300,650],c='black'); ax.invert_yaxis(); ax.set(xlabel='X (pixels)',ylabel='Y (pixels)',title='12 independent paths, same endpoints'); fig.tight_layout(); fig.savefig(RUN/'mouse_samples.png',dpi=160); plt.close(fig)
        invariant=all(np.allclose(p[0,1:],[200,300]) and np.allclose(p[-1,1:],[900,650]) and np.isfinite(p).all() and (np.diff(p[:,0])>0).all() for p in paths)
        for i,p in enumerate(paths): np.savetxt(RUN/f'mouse_sample_{i:02}.csv',p,delimiter=',',header='time_s,x_px,y_px',comments='')
    else:
        profiles=net.scroll(800,n=12); fig,axes=plt.subplots(1,3,figsize=(12,3))
        for p in profiles:
            for j,ax in enumerate(axes): ax.plot(p[:,0],p[:,j+1],alpha=.6)
        for ax,label in zip(axes,['Position (px)','Velocity (px/s)','Acceleration (px/s^2)']): ax.set(xlabel='Time (s)',ylabel=label)
        fig.tight_layout(); fig.savefig(RUN/'scroll_samples.png',dpi=160); plt.close(fig)
        invariant=all(abs(p[-1,1]-800)<1e-6 and (np.diff(p[:,1])>=0).all() and (np.diff(p[:,0])>0).all() and np.isfinite(p).all() for p in profiles)
        for i,p in enumerate(profiles): np.savetxt(RUN/f'scroll_sample_{i:02}.csv',p,delimiter=',',header='time_s,position_px,velocity_px_s,acceleration_px_s2',comments='')
    np.savez_compressed(RUN/f'{kind}_test_features.npz',real=real,generated=fake,bootstrap=base)
    summary['models'][kind]={'data_stats':stats,'participants':len(set(g)),'split_samples':[len(s) for s in splits],
        'split_participants':[len(set(g[s])) for s in splits],'epochs_completed':len(h),'best_epoch':int(np.argmin(h[14:,1])+15),'best_validation_loss':float(h[14:,1].min()),
        'parameters':sum(p.numel() for p in net.net.parameters()),'seconds':time.time()-started,'metrics':metrics,'invariants_passed':bool(invariant),'checkpoint':str(RUN/f'{kind}_cvae.pt')}
    dump(); print(f'{kind} finished in {time.time()-started:.1f}s',flush=True)

def train_typing(files):
    started=time.time(); print('Preparing typing...',flush=True)
    rows,stats=typing_examples(files); groups=np.array([r[0] for r in rows]); splits=split_groups(groups); tr,va,te=splits
    (RUN/'typing_split.json').write_text(json.dumps({k:sorted(set(groups[ix])) for k,ix in zip(['train','validation','test'],splits)},indent=2))
    print('Typing',stats,'split samples',[len(s) for s in splits],flush=True)
    net,h=fit_typing(rows,splits,RUN/'typing_mdn.pt',epochs=15,dev=device()); plots_history(h,'typing')
    np.savetxt(RUN/'typing_history.csv',h,delimiter=',',header='train_nll,validation_nll',comments='')
    train_y=np.concatenate([rows[i][2] for i in tr]); test_y=np.concatenate([rows[i][2] for i in te]); mu,sd=train_y.mean(),max(train_y.std(),.05)
    baseline=float(np.mean(.5*((test_y-mu)/sd)**2+np.log(sd)+.5*np.log(2*np.pi)))
    nll=evaluate_typing(net,[rows[i] for i in te]); real=[]; fake=[]; lag_real=[]; lag_fake=[]; sentence_real=[]; sentence_fake=[]
    chosen=np.random.default_rng(2026).choice(te,min(500,len(te)),replace=False)
    for i in chosen:
        _,pairs,y=rows[i]; text=chr(pairs[0][0]+31)+''.join(chr(pair[1]+31) for pair in pairs)
        f=generate_typing(net,text)[1:]; r=np.exp(y); real.extend(r); fake.extend(f)
        lag_real.extend(zip(r[:-1],r[1:])); lag_fake.extend(zip(f[:-1],f[1:])); sentence_real.append(12*len(r)/sum(r)); sentence_fake.append(12*len(f)/sum(f))
    def corr(p): return float(np.corrcoef(np.array(p).T)[0,1])
    rng=np.random.default_rng(2026); base=np.exp(rng.normal(mu,sd,len(real)))
    metrics=compare(np.asarray(real)[:,None],np.asarray(fake)[:,None],base[:,None],['interval_s'])
    metrics['likelihood']={'test_NLL_log_seconds':nll,'single_lognormal_baseline_NLL':baseline,'test_intervals':len(test_y),'mean_log_interval':float(test_y.mean())}
    metrics['free_running']={'sampled_test_windows':len(chosen),'intervals':len(real),'lag1_real':corr(lag_real),'lag1_generated':corr(lag_fake),'pause_over_1s_real':float(np.mean(np.array(real)>1)),'pause_over_1s_generated':float(np.mean(np.array(fake)>1)),
        'WPM_q10_q50_q90_real':np.quantile(sentence_real,[.1,.5,.9]).tolist(),'WPM_q10_q50_q90_generated':np.quantile(sentence_fake,[.1,.5,.9]).tolist()}
    fig,axes=plt.subplots(1,2,figsize=(11,3.5)); bins=np.geomspace(.005,10,65)
    for values,label in [(real,'Held-out real'),(fake,'Generated')]: axes[0].hist(values,bins=bins,density=True,alpha=.5,label=label)
    axes[0].set(xscale='log',xlabel='Inter-key interval (s)',ylabel='Density'); axes[0].legend()
    axes[1].hist(sentence_real,bins=40,alpha=.5,label='Held-out real'); axes[1].hist(sentence_fake,bins=40,alpha=.5,label='Generated'); axes[1].set(xlabel='WPM proxy (5 characters per word)',ylabel='Windows'); axes[1].legend()
    fig.tight_layout(); fig.savefig(RUN/'typing_distributions.png',dpi=160); plt.close(fig)
    text='Hello, this is a typing example.'; ds=generate_typing(net,text)
    pd.DataFrame({'character':list(text),'delay_s':ds,'keydown_time_s':np.cumsum(ds)}).to_csv(RUN/'typing_sample.csv',index=False)
    fig,ax=plt.subplots(figsize=(10,3)); ax.bar(np.arange(len(ds)),ds); ax.set(xlabel='Character index',ylabel='Delay (s)',title=text); fig.tight_layout(); fig.savefig(RUN/'typing_samples.png',dpi=160); plt.close(fig)
    summary['models']['typing']={'data_stats':stats,'participants':len(set(groups)),'downloaded_participants':len(files),'split_samples':[len(s) for s in splits],
        'split_participants':[len(set(groups[s])) for s in splits],'epochs_completed':len(h),'best_epoch':int(h[:,1].argmin()+1),'best_validation_loss':float(h[:,1].min()),
        'parameters':sum(p.numel() for p in net.parameters()),'seconds':time.time()-started,'metrics':metrics,'invariants_passed':bool(len(ds)==len(text) and ds[0]==0 and (ds[1:]>0).all() and np.isfinite(ds).all()),'checkpoint':str(RUN/'typing_mdn.pt')}
    dump(); print('Typing complete',flush=True)

if __name__=='__main__':
    dump()
    try:
        # Download independent typing input while training motion models.
        with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
            download_future=pool.submit(get_typing,1000)
            for kind in ['mouse','scroll']:
                if kind not in summary['models']: train_motion(kind)
                else: print(f'Reusing completed {kind} checkpoint',flush=True)
            files=download_future.result()
        train_typing(files)
        summary['finished_utc']=datetime.datetime.now(datetime.timezone.utc).isoformat(); summary['status']='completed'; dump()
        print('ALL TRAINING COMPLETED',flush=True)
    except BaseException as e:
        summary['status']='failed'; summary['error']=repr(e); dump(); raise
