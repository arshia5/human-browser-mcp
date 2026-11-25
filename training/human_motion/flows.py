"""Conditional Real NVP over training-fitted functional coordinates."""
import copy,math,time
from pathlib import Path
import numpy as np
import torch
from torch import nn
from torch.utils.data import DataLoader,TensorDataset
from sklearn.decomposition import PCA
from sklearn.preprocessing import QuantileTransformer

class Coupling(nn.Module):
    def __init__(self,d,context,hidden,mask):
        super().__init__(); self.register_buffer('mask',mask)
        self.net=nn.Sequential(nn.Linear(d+context,hidden),nn.SiLU(),nn.Linear(hidden,hidden),nn.SiLU(),nn.Linear(hidden,2*d))
        nn.init.zeros_(self.net[-1].weight); nn.init.zeros_(self.net[-1].bias)
    def parameters_for(self,x,c):
        s,t=self.net(torch.cat([x*self.mask,c],-1)).chunk(2,-1)
        return 1.5*torch.tanh(s/1.5)*(1-self.mask),t*(1-self.mask)
    def forward(self,x,c,inverse=False):
        s,t=self.parameters_for(x,c)
        if inverse: return x*self.mask+(1-self.mask)*(x-t)*torch.exp(-s),-s.sum(-1)
        return x*self.mask+(1-self.mask)*(x*torch.exp(s)+t),s.sum(-1)

class ConditionalRealNVP(nn.Module):
    def __init__(self,dimensions,context,hidden=128,layers=8):
        super().__init__(); self.config=dict(dimensions=dimensions,context=context,hidden=hidden,layers=layers)
        self.blocks=nn.ModuleList([Coupling(dimensions,context,hidden,(torch.arange(dimensions)%2==i%2).float()) for i in range(layers)])
    def nll(self,x,c):
        ld=torch.zeros(len(x),device=x.device)
        for block in self.blocks: x,j=block(x,c); ld+=j
        return .5*(x.square()+math.log(2*math.pi)).sum(-1)-ld
    def sample(self,c,generator=None):
        x=torch.randn(len(c),self.config['dimensions'],device=c.device,generator=generator)
        for block in reversed(self.blocks): x,_=block(x,c,inverse=True)
        return x

class FunctionalFlow:
    def fit(self,X,C,validation,epochs=50,seed=42):
        from threadpoolctl import threadpool_limits
        torch.manual_seed(seed); torch.set_num_threads(4)
        self.pca=PCA(n_components=X.shape[1],whiten=False,svd_solver='full')
        with threadpool_limits(limits=4): z=self.pca.fit_transform(X)
        self.quantile=QuantileTransformer(n_quantiles=min(1000,len(X)),output_distribution='normal',subsample=None,random_state=seed)
        z=self.quantile.fit_transform(z).astype(np.float32)
        self.cm=C.mean(0); self.cs=np.maximum(C.std(0),.1)
        xv,cv=validation; zv=self.quantile.transform(self.pca.transform(xv)).astype(np.float32)
        c=((C-self.cm)/self.cs).astype(np.float32); cv=((cv-self.cm)/self.cs).astype(np.float32)
        self.net=ConditionalRealNVP(X.shape[1],C.shape[1]); opt=torch.optim.AdamW(self.net.parameters(),lr=3e-4,weight_decay=1e-5)
        loader=DataLoader(TensorDataset(torch.tensor(z),torch.tensor(c)),batch_size=256,shuffle=True,num_workers=0)
        self.history=[]; best=float('inf'); start=time.time(); stale=0
        for epoch in range(epochs):
            self.net.train(); total=0; n=0
            for a,b in loader:
                loss=self.net.nll(a,b).mean(); opt.zero_grad(); loss.backward(); nn.utils.clip_grad_norm_(self.net.parameters(),5); opt.step(); total+=float(loss.detach())*len(a); n+=len(a)
            self.net.eval()
            with torch.no_grad(): val=float(self.net.nll(torch.tensor(zv),torch.tensor(cv)).mean())
            self.history.append([total/n,val])
            if val<best: best=val; state=copy.deepcopy(self.net.state_dict()); self.best_epoch=epoch+1; stale=0
            else: stale+=1
            if epoch%5==0: print('epoch',epoch+1,'train',round(total/n,3),'val',round(val,3),f'{time.time()-start:.1f}s',flush=True)
            if stale>=12 and epoch>=20: break
        self.net.load_state_dict(state); self.net.eval(); return self
    @torch.no_grad()
    def sample(self,C,seed=42):
        C=np.atleast_2d(C); c=torch.tensor((C-self.cm)/self.cs,dtype=torch.float32)
        g=torch.Generator().manual_seed(seed); z=self.net.sample(c,generator=g).numpy()
        return self.pca.inverse_transform(self.quantile.inverse_transform(z)).astype(np.float32)
    def save(self,path):
        torch.save({'config':self.net.config,'state':self.net.state_dict(),'cm':torch.tensor(self.cm),'cs':torch.tensor(self.cs),
                    'pca_mean':torch.tensor(self.pca.mean_),'pca_components':torch.tensor(self.pca.components_),
                    'quantiles':torch.tensor(self.quantile.quantiles_),'references':torch.tensor(self.quantile.references_),
                    'history':self.history,'best_epoch':self.best_epoch},path)
    @classmethod
    def load(cls,path):
        p=torch.load(path,map_location='cpu',weights_only=True); o=cls(); o.net=ConditionalRealNVP(**p['config']); o.net.load_state_dict(p['state']); o.net.eval()
        o.cm=p['cm'].numpy(); o.cs=p['cs'].numpy(); o.pca=PCA(n_components=p['config']['dimensions']); o.pca.mean_=p['pca_mean'].numpy(); o.pca.components_=p['pca_components'].numpy(); o.pca.n_features_in_=len(o.pca.mean_)
        o.quantile=QuantileTransformer(output_distribution='normal'); o.quantile.quantiles_=p['quantiles'].numpy(); o.quantile.references_=p['references'].numpy(); o.quantile.n_quantiles_=len(o.quantile.references_); o.quantile.n_features_in_=o.pca.n_features_in_
        o.history=p['history']; o.best_epoch=p['best_epoch']; return o
