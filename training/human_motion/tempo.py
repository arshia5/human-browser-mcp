"""A persistent latent tempo with a stable character-conditioned mixture AR model."""
import math
import numpy as np
import torch
from torch import nn
from torch.nn import functional as F
from human_motion.models import typing_batch

class TempoMixtureAR(nn.Module):
    def __init__(self,hidden=128,mixtures=5):
        super().__init__(); self.config=dict(hidden=hidden,mixtures=mixtures)
        self.embedding=nn.Embedding(96,24,padding_idx=0)
        self.net=nn.Sequential(nn.Linear(48,hidden),nn.SiLU(),nn.Linear(hidden,hidden),nn.SiLU(),nn.Linear(hidden,mixtures*4))
    def forward(self,pairs):
        a,mu,sd,phi=self.net(self.embedding(pairs).flatten(-2)).chunk(4,-1)
        return F.log_softmax(a,-1),.5*torch.tanh(mu/.5),F.softplus(sd)+.05,.85*torch.tanh(phi)
    def log_prob(self,params,y,prev,mean,scale):
        logw,mu,sd,phi=params
        loc=mean[...,None]+scale[...,None]*mu+phi*(prev[...,None]-mean[...,None])
        sigma=scale[...,None]*sd
        return torch.logsumexp(logw-.5*((y[...,None]-loc)/sigma).square()-sigma.log()-.5*math.log(2*math.pi),-1)

def style_bank(rows):
    from collections import defaultdict
    by_user=defaultdict(list)
    for user,pairs,y in rows: by_user[user].extend(y)
    users=sorted(by_user); styles=[]
    for user in users:
        y=np.array(by_user[user]); styles.append([float(y.mean()),float(np.clip(y.std(),.15,1.5)),len(y)])
    return users,np.array(styles,np.float32)

def known_style_batch(rows,style_map):
    pairs,prev,y,mask=typing_batch(rows)
    styles=torch.tensor([style_map[r[0]][:2] for r in rows],dtype=torch.float32)
    mu=styles[:,0,None].expand_as(y); sd=styles[:,1,None].expand_as(y)
    prev[:,0]=styles[:,0]
    return pairs,prev,y,mask,mu,sd

@torch.no_grad()
def marginal_nll(net,rows,styles,batch_size=32):
    from torch.utils.data import DataLoader
    net.eval(); total=0.; count=0
    mean=torch.tensor(styles[:,0],dtype=torch.float32)[None,None,:]
    scale=torch.tensor(styles[:,1],dtype=torch.float32)[None,None,:]
    for p,prev,y,mask in DataLoader(rows,batch_size=batch_size,collate_fn=typing_batch):
        params=tuple(v[:,:,None,:] for v in net(p))
        previous=prev[:,:,None].expand(-1,-1,len(styles)).clone(); previous[:,0,:]=mean[0,0]
        ll=net.log_prob(params,y[:,:,None],previous,mean,scale)
        # A single persistent latent style per window, integrated out exactly over bank.
        ll=(ll*mask[:,:,None]).sum(1)
        seq_ll=torch.logsumexp(ll,dim=1)-math.log(len(styles))
        total-=float(seq_ll.sum()); count+=int(mask.sum())
    return total/count

@torch.no_grad()
def sample_tempo(net,text,styles,seed=42,style_index=None):
    if any(not 32<=ord(c)<=126 for c in text): raise ValueError('Printable ASCII only; unsupported text is not silently substituted')
    if not text: return np.array([]),{}
    rng=np.random.default_rng(seed); idx=int(rng.integers(len(styles))) if style_index is None else int(style_index)
    mean,scale=map(float,styles[idx,:2]); net=net.cpu().eval()
    if len(text)==1: return np.array([0.]),{'style_index':idx,'log_mean':mean,'log_scale':scale}
    pairs=torch.tensor([[[ord(a)-31,ord(b)-31] for a,b in zip(text,text[1:])]])
    logw,mu,sd,phi=[v[0].numpy() for v in net(pairs)]; previous=mean; out=[0.]
    for i in range(len(text)-1):
        weights=np.exp(logw[i].astype(np.float64)); weights/=weights.sum()
        k=rng.choice(mu.shape[1],p=weights)
        current=mean+scale*mu[i,k]+phi[i,k]*(previous-mean)+scale*sd[i,k]*rng.normal()
        previous=float(np.clip(current,np.log(.005),np.log(10)))
        out.append(float(np.exp(previous)))
    return np.array(out),{'style_index':idx,'log_mean':mean,'log_scale':scale}
