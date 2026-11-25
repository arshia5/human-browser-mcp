"""Versioned public inference API. Generates schedules, never sends OS input."""
from pathlib import Path
import json,math,hashlib
import numpy as np
import torch
from scipy.interpolate import PchipInterpolator
from .density import ConditionalFunctionalKernel
from .tempo import TempoMixtureAR,sample_tempo

class InteractionModels:
    def __init__(self,bundle,*,_allow_candidate=False):
        self.root=Path(bundle); self.registry=json.loads((self.root/'registry.json').read_text())
        if self.registry.get('status')!='verified' and not _allow_candidate: raise ValueError('Bundle is not a verified release')
        for kind in ['mouse','scroll','typing']:
            spec=self.registry[kind]; path=self.root/spec['file']
            if spec.get('sha256'):
                with path.open('rb') as f: digest=hashlib.file_digest(f,'sha256').hexdigest()
                if digest!=spec['sha256']: raise ValueError(f'{kind} checkpoint checksum mismatch')
        self.mouse_model=ConditionalFunctionalKernel.load(self.root/self.registry['mouse']['file'])
        self.scroll_model=ConditionalFunctionalKernel.load(self.root/self.registry['scroll']['file'])
        p=torch.load(self.root/self.registry['typing']['file'],map_location='cpu',weights_only=True)
        self.typing_model=TempoMixtureAR(**p['config']); self.typing_model.load_state_dict(p['state']); self.typing_model.eval(); self.typing_styles=p['styles'].numpy()
    @staticmethod
    def _points(start,end):
        start,end=np.asarray(start,dtype=float),np.asarray(end,dtype=float)
        if start.shape!=(2,) or end.shape!=(2,) or not np.isfinite([start,end]).all(): raise ValueError('start/end must each be two finite coordinates')
        return start,end
    @staticmethod
    def _times(duration,rate):
        if not np.isfinite(rate) or not 20<=rate<=1000: raise ValueError('sample_rate_hz must be between 20 and 1000')
        return np.linspace(0,duration,max(3,int(np.ceil(duration*rate))+1))
    @staticmethod
    def _inside(points,bounds):
        return bool((points>=0).all() and (points[:,0]<=bounds[0]-1).all() and (points[:,1]<=bounds[1]-1).all())
    def mouse(self,start,end,*,seed=None,screen_size=None,sample_rate_hz=120,return_metadata=False):
        start,end=self._points(start,end); delta=end-start; distance=float(np.linalg.norm(delta))
        bounds=None if screen_size is None else np.asarray(screen_size,float)
        if bounds is not None:
            if bounds.shape!=(2,) or not np.isfinite(bounds).all() or (bounds<2).any(): raise ValueError('screen_size must be finite width/height >=2')
            if not self._inside(np.stack([start,end]),bounds): raise ValueError('Endpoints lie outside the requested screen')
        metadata={'units':'pixels','sample_rate_hz':sample_rate_hz,'bounds_constrained':False,'zero_movement':distance==0,'extrapolated_distance':False}
        if distance==0:
            result=np.array([[0.,*start]])
            return (result,metadata) if return_metadata else result
        along=delta/distance; across=np.array([-along[1],along[0]]); c=np.array([np.log(distance),*along])
        support=np.exp(self.mouse_model.C[:,0]); metadata['extrapolated_distance']=bool(distance<support.min() or distance>support.max())
        # Rejection conditions generated curves on known screen geometry. One batch
        # keeps edge/corner requests bounded in inference time.
        count=16 if bounds is not None else 1
        draws=self.mouse_model.sample(np.tile(c,(count,1)),seed=seed); selected=None
        for x in draws:
            T=float(np.exp(np.clip(x[-1]+np.log(self.registry['mouse']['time_scale']),np.log(.06),np.log(5))))
            u=np.linspace(0,1,64); local=np.zeros((64,2)); local[1:-1]=x[:-1].reshape(62,2); local[:,0]+=u
            xy=start+distance*(local[:,0,None]*along+local[:,1,None]*across)
            t=self._times(T,sample_rate_hz); p=PchipInterpolator(u*T,xy,axis=0)(t); p[0]=start; p[-1]=end
            selected=(t,p)
            if bounds is None or self._inside(p,bounds): break
        t,p=selected
        if bounds is not None and not self._inside(p,bounds):
            # A global deformation, rather than pointwise clipping, avoids wall
            # sticking and preserves continuity. Minimum-jerk bridge is the safe base.
            phase=t/t[-1]; progress=np.clip(10*phase**3-15*phase**4+6*phase**5,0,1)
            bridge=start+progress[:,None]*delta; residual=p-bridge; factors=[1.]
            for j in range(2):
                pos=residual[:,j]>1e-10; neg=residual[:,j]<-1e-10
                if pos.any(): factors.append(float(np.min((bounds[j]-1-bridge[pos,j])/residual[pos,j])))
                if neg.any(): factors.append(float(np.min(-bridge[neg,j]/residual[neg,j])))
            factor=max(0,min(factors)); factor*=.999 if factor<1 else 1
            p=bridge+factor*residual; p[0]=start; p[-1]=end; metadata['bounds_constrained']=True; metadata['residual_scale']=factor
        result=np.column_stack([t,p]); metadata['duration_s']=float(t[-1])
        return (result,metadata) if return_metadata else result
    def scroll(self,amount,*,direction=None,seed=None,sample_rate_hz=120,return_metadata=False):
        amount=float(amount)
        if not np.isfinite(amount): raise ValueError('amount must be finite')
        axis='vertical'
        if direction is not None:
            if direction not in ['up','down','left','right']: raise ValueError('direction must be up/down/left/right')
            if amount<0: raise ValueError('Use a nonnegative amount when passing direction')
            axis='horizontal' if direction in ['left','right'] else 'vertical'; amount*=(-1 if direction in ['up','left'] else 1)
        metadata={'units':'CSS pixels','axis':axis,'trained_axis':'vertical','horizontal_transfer_unvalidated':axis=='horizontal','bout_count':0}
        if amount==0:
            result=np.zeros((1,4)); return (result,metadata) if return_metadata else result
        max_bout=float(self.registry['scroll']['max_bout_px']); count=max(1,int(np.ceil(abs(amount)/max_bout)))
        if count>10000: raise ValueError('Request exceeds 10000 modeled scroll bouts; split it into separate commands')
        pieces=np.full(count,amount/count); pieces[-1]=amount-pieces[:-1].sum()
        c=np.column_stack([np.log(abs(pieces)),np.sign(pieces)]); draws=self.scroll_model.sample(c,seed=seed); rng=np.random.default_rng(seed)
        rows=[]; offset_t=0.; offset_p=0.; gaps=np.asarray(self.registry['scroll']['inter_bout_gaps_s'],float)
        for i,(x,delta) in enumerate(zip(draws,pieces)):
            T=float(np.exp(np.clip(x[-1]+np.log(self.registry['scroll']['time_scale']),np.log(.06),np.log(5))))
            logits=x[:-1].astype(np.float64); w=np.exp(logits-np.max(logits)); w/=w.sum(); cumulative=np.r_[0,np.cumsum(w)]*delta; cumulative[-1]=delta
            t=self._times(T,sample_rate_hz); p=PchipInterpolator(np.linspace(0,T,64),cumulative)(t)
            rows.append(np.column_stack([t+offset_t,p+offset_p]) if i==0 else np.column_stack([t[1:]+offset_t,p[1:]+offset_p]))
            offset_t+=T; offset_p+=delta
            if i<count-1:
                gap=float(rng.choice(gaps)); rest=np.arange(1,max(2,int(np.ceil(gap*sample_rate_hz))+1))*gap/max(1,int(np.ceil(gap*sample_rate_hz)))
                rows.append(np.column_stack([offset_t+rest,np.full(len(rest),offset_p)])); offset_t+=gap
        result=np.concatenate(rows); result[-1,1]=amount
        velocity=np.gradient(result[:,1],result[:,0]); acceleration=np.gradient(velocity,result[:,0])
        result=np.column_stack([result,velocity,acceleration]); metadata['bout_count']=count; metadata['duration_s']=float(result[-1,0])
        return (result,metadata) if return_metadata else result
    def typing(self,text,*,seed=None,style_index=None,return_metadata=False):
        if not isinstance(text,str): raise TypeError('text must be a string')
        delays,style=sample_tempo(self.typing_model,text,self.typing_styles,seed=seed,style_index=style_index)
        style['units']='seconds'; style['first_delay_s']=0.
        return (delays,style) if return_metadata else delays
    def typing_schedule(self,text,**kwargs):
        import pandas as pd
        kwargs.pop('return_metadata',None); delays=self.typing(text,**kwargs)
        return pd.DataFrame({'character':list(text),'delay_s':delays,'keydown_time_s':np.cumsum(delays)})
