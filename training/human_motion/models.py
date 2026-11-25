import copy, math, time
from pathlib import Path
import numpy as np
import torch
from torch import nn
from torch.nn import functional as F
from torch.utils.data import DataLoader, TensorDataset

def device():
    return torch.device('mps' if torch.backends.mps.is_available() else 'cpu')

def seed_all(seed=42):
    np.random.seed(seed); torch.manual_seed(seed)

def mlp(a,b,c):
    return nn.Sequential(nn.Linear(a,b),nn.SiLU(),nn.Linear(b,b),nn.SiLU(),nn.Linear(b,c))

class CVAE(nn.Module):
    def __init__(self,xdim,cdim,hidden=256,latent=16):
        super().__init__(); self.config=dict(xdim=xdim,cdim=cdim,hidden=hidden,latent=latent)
        self.latent=latent; self.encoder=mlp(xdim+cdim,hidden,latent*2)
        self.decoder=mlp(latent+cdim,hidden,xdim)
    def forward(self,x,c):
        mu,lv=self.encoder(torch.cat([x,c],-1)).chunk(2,-1); lv=lv.clamp(-8,8)
        z=mu+torch.exp(.5*lv)*torch.randn_like(mu)
        return self.decoder(torch.cat([z,c],-1)),mu,lv
    def sample(self,c):
        return self.decoder(torch.cat([torch.randn(len(c),self.latent,device=c.device),c],-1))

def fit_motion(X,C,splits,path,epochs=60,batch_size=128,dev=None):
    dev=dev or device(); tr,va,te=splits
    xm=X[tr].mean(0); xs=np.maximum(X[tr].std(0),.02)
    cm=C[tr].mean(0); cs=np.maximum(C[tr].std(0),.1)
    x=torch.tensor((X-xm)/xs); c=torch.tensor((C-cm)/cs)
    loaders=[DataLoader(TensorDataset(x[ix],c[ix]),batch_size=batch_size,shuffle=(j==0),num_workers=0) for j,ix in enumerate(splits[:2])]
    net=CVAE(X.shape[1],C.shape[1]).to(dev); opt=torch.optim.AdamW(net.parameters(),lr=3e-4,weight_decay=1e-4)
    best=float('inf'); history=[]; start=time.time(); stale=0
    for epoch in range(epochs):
        totals=[]
        beta=.02*min(1,(epoch+1)/15)
        for training,loader in zip((True,False),loaders):
            net.train(training); total=0.; count=0
            with torch.set_grad_enabled(training):
                for a,b in loader:
                    a,b=a.to(dev),b.to(dev); pred,mu,lv=net(a,b)
                    recon=F.mse_loss(pred,a); kl=-.5*(1+lv-mu.square()-lv.exp()).mean()
                    loss=recon+beta*kl
                    if training:
                        opt.zero_grad(); loss.backward(); nn.utils.clip_grad_norm_(net.parameters(),1); opt.step()
                    total+=float(loss.detach())*len(a); count+=len(a)
            totals.append(total/count)
        history.append(totals)
        # Fixed beta selection makes validation scores comparable across warmup epochs.
        if epoch>=min(14,epochs-1) and totals[1]<best:
            best=totals[1]; stale=0; state={k:v.detach().cpu().clone() for k,v in net.state_dict().items()}
        else: stale+=1
        if epoch%5==0 or epoch==epochs-1: print(f'epoch {epoch+1}: train={totals[0]:.4f} val={totals[1]:.4f}; {time.time()-start:.1f}s')
        if epoch>=20 and stale>=12: break
    net.load_state_dict(state); net.cpu().eval()
    package={'state':state,'config':net.config,'xm':torch.tensor(xm),'xs':torch.tensor(xs),'cm':torch.tensor(cm),'cs':torch.tensor(cs),'history':history}
    Path(path).parent.mkdir(parents=True,exist_ok=True); torch.save(package,path)
    return MotionGenerator(package),np.array(history)

class MotionGenerator:
    def __init__(self,package):
        self.p=package; self.net=CVAE(**package['config']); self.net.load_state_dict(package['state']); self.net.eval()
    @classmethod
    def load(cls,path): return cls(torch.load(path,map_location='cpu',weights_only=True))
    @torch.no_grad()
    def draw(self,c,n=1):
        c=torch.tensor(np.tile(c,(n,1)),dtype=torch.float32)
        return (self.net.sample((c-self.p['cm'])/self.p['cs'])*self.p['xs']+self.p['xm']).numpy()
    def mouse(self,start,end,n=1,points=64):
        start,end=np.asarray(start,float),np.asarray(end,float); delta=end-start; dist=np.linalg.norm(delta)
        if dist==0: return [np.array([[0.,*start]]) for _ in range(n)]
        along=delta/dist; across=np.array([-along[1],along[0]]); u=np.linspace(0,1,points)
        out=[]
        for x in self.draw([np.log(dist),*along],n):
            residual=np.zeros((points,2)); residual[1:-1]=x[:-1].reshape(points-2,2)
            local=residual+np.stack([u,u*0],1)
            xy=start+dist*(local[:,0,None]*along+local[:,1,None]*across)
            # Duration clipping is a declared guard, not a learned property.
            t=u*np.exp(np.clip(x[-1],np.log(.06),np.log(5)))
            out.append(np.column_stack([t,xy]))
        return out
    def scroll(self,amount,n=1,points=64):
        if amount==0: return [np.array([[0.,0.,0.,0.]]) for _ in range(n)]
        out=[]; u=np.linspace(0,1,points)
        for x in self.draw([np.log(abs(amount)),np.sign(amount)],n):
            w=np.exp(x[:-1]-max(x[:-1])); w/=w.sum()
            pos=np.r_[0,np.cumsum(w)]*amount; pos[-1]=amount
            t=u*np.exp(np.clip(x[-1],np.log(.06),np.log(5)))
            v=np.gradient(pos,t); a=np.gradient(v,t)
            out.append(np.column_stack([t,pos,v,a]))
        return out

class TypingMDN(nn.Module):
    """Predict log inter-key interval conditioned on text pair and prior timing."""
    def __init__(self,hidden=128,layers=2,mixtures=5):
        super().__init__(); self.config=dict(hidden=hidden,layers=layers,mixtures=mixtures); self.mixtures=mixtures
        self.embedding=nn.Embedding(96,32,padding_idx=0)
        self.gru=nn.GRU(65,hidden,layers,batch_first=True)
        self.head=nn.Linear(hidden,mixtures*3)
    def forward(self,pairs,previous,h=None):
        e=self.embedding(pairs).flatten(-2)
        y,h=self.gru(torch.cat([e,previous[...,None]],-1),h)
        logits,mu,scale=self.head(y).chunk(3,-1)
        return (F.log_softmax(logits,-1),mu,F.softplus(scale)+.05),h

def mdn_nll(params,target,mask):
    logw,mu,sd=params
    ll=logw-.5*((target[...,None]-mu)/sd).square()-sd.log()-.5*math.log(2*math.pi)
    nll=-torch.logsumexp(ll,-1)
    return nll[mask].mean()

def typing_batch(rows):
    length=max(len(r[1]) for r in rows); n=len(rows)
    pairs=torch.zeros(n,length,2,dtype=torch.long); y=torch.zeros(n,length); mask=torch.zeros(n,length,dtype=torch.bool)
    prev=torch.zeros_like(y)
    for i,(_,tokens,delays) in enumerate(rows):
        k=len(tokens); pairs[i,:k]=torch.tensor(tokens); y[i,:k]=torch.tensor(delays); mask[i,:k]=True
        # Missing previous timing uses a 150 ms initial prior; never the current target.
        prev[i,0]=math.log(.15)
        if k>1: prev[i,1:k]=y[i,:k-1]
    return pairs,prev,y,mask

def fit_typing(rows,splits,path,epochs=15,batch_size=64,dev=None):
    dev=dev or device(); net=TypingMDN().to(dev); opt=torch.optim.AdamW(net.parameters(),lr=5e-4)
    loaders=[DataLoader([rows[i] for i in ix],batch_size=batch_size,shuffle=j==0,collate_fn=typing_batch,num_workers=0) for j,ix in enumerate(splits[:2])]
    best=float('inf'); history=[]
    for epoch in range(epochs):
        scores=[]
        for train,loader in zip((True,False),loaders):
            net.train(train); total=0.; count=0
            with torch.set_grad_enabled(train):
                for batch in loader:
                    p,prev,y,mask=[b.to(dev) for b in batch]; params,_=net(p,prev)
                    loss=mdn_nll(params,y,mask)
                    if train:
                        opt.zero_grad(); loss.backward(); nn.utils.clip_grad_norm_(net.parameters(),1); opt.step()
                    k=int(mask.sum()); total+=float(loss.detach())*k; count+=k
            scores.append(total/count)
        history.append(scores); print(f'epoch {epoch+1}: train NLL={scores[0]:.4f} val NLL={scores[1]:.4f}')
        if scores[1]<best:
            best=scores[1]; state={k:v.detach().cpu().clone() for k,v in net.state_dict().items()}
    net.cpu(); net.load_state_dict(state); net.eval()
    Path(path).parent.mkdir(parents=True,exist_ok=True)
    torch.save({'state':state,'config':net.config,'history':history},path)
    return net,np.array(history)

@torch.no_grad()
def generate_typing(net,text,initial_delay=0.,initial_previous=.15):
    if any(not 32<=ord(c)<=126 for c in text): raise ValueError('Model supports printable ASCII only; train new vocabulary for other languages')
    if initial_delay<0: raise ValueError('initial_delay must be nonnegative')
    net=net.cpu().eval(); h=None; prev=math.log(initial_previous); delays=[initial_delay] if text else []
    for a,b in zip(text,text[1:]):
        p=torch.tensor([[[ord(a)-31,ord(b)-31]]]); params,h=net(p,torch.tensor([[prev]],dtype=torch.float32),h)
        logw,mu,sd=[v[0,0] for v in params]
        k=torch.multinomial(logw.exp(),1).item()
        prev=float(mu[k]+sd[k]*torch.randn(()))
        prev=float(np.clip(prev,np.log(.005),np.log(10)))
        delays.append(math.exp(prev))
    return np.array(delays)

@torch.no_grad()
def evaluate_typing(net,rows,batch_size=64):
    net=net.cpu().eval(); total=0.; count=0
    for p,prev,y,mask in DataLoader(rows,batch_size=batch_size,collate_fn=typing_batch):
        params,_=net(p,prev); n=int(mask.sum()); total+=float(mdn_nll(params,y,mask))*n; count+=n
    return total/count
