"""Conditional trajectory densities: no variational latent-prior approximation.

PCA is fitted to training geometry only. Analytic conditioning of a joint
Gaussian mixture models correlated complete paths, durations and conditions.
"""
from pathlib import Path
import math
import numpy as np
from scipy.special import logsumexp
from sklearn.decomposition import PCA
from sklearn.mixture import GaussianMixture

class ConditionalTrajectoryMixture:
    def __init__(self,dimensions=24,components=12,regularization=.003,seed=42):
        self.config=dict(dimensions=dimensions,components=components,regularization=regularization,seed=seed)
    def fit(self,X,C):
        self.xmean=X.mean(0); self.xscale=np.maximum(X.std(0),.02)
        self.cmean=C.mean(0); self.cscale=np.maximum(C.std(0),.1)
        self.pca=PCA(n_components=min(self.config['dimensions'],len(X)-1,X.shape[1]),whiten=True,svd_solver='full')
        Z=self.pca.fit_transform((X-self.xmean)/self.xscale)
        joint=np.column_stack([(C-self.cmean)/self.cscale,Z])
        self.gmm=GaussianMixture(n_components=self.config['components'],covariance_type='full',reg_covar=self.config['regularization'],n_init=1,max_iter=200,tol=1e-3,random_state=self.config['seed']).fit(joint)
        self.k=C.shape[1]; self._prepare(); return self
    def _prepare(self):
        k=self.k; m=self.gmm.means_; v=self.gmm.covariances_
        self.cm=m[:,:k]; self.zm=m[:,k:]; self.cc=v[:,:k,:k]
        self.icc=np.linalg.inv(self.cc); self.ldc=np.linalg.slogdet(self.cc)[1]
        self.A=v[:,k:,:k]@self.icc
        cov=v[:,k:,k:]-self.A@v[:,:k,k:]
        cov=(cov+cov.transpose(0,2,1))*.5
        self.chol=np.linalg.cholesky(cov+np.eye(cov.shape[-1])*1e-7)
    def _conditional(self,C):
        c=(np.atleast_2d(C)-self.cmean)/self.cscale
        delta=c[:,None,:]-self.cm[None]
        lp=np.log(self.gmm.weights_)[None]-.5*(self.k*np.log(2*np.pi)+self.ldc[None]+np.einsum('nki,kij,nkj->nk',delta,self.icc,delta))
        weights=np.exp(lp-logsumexp(lp,axis=1,keepdims=True))
        mu=self.zm[None]+np.einsum('kij,nkj->nki',self.A,delta)
        return weights,mu
    def sample(self,C,seed=None,temperature=1.):
        rng=np.random.default_rng(seed); C=np.atleast_2d(C)
        w,mu=self._conditional(C); comp=(rng.random(len(C))[:,None]>np.cumsum(w,axis=1)).sum(1); comp=np.minimum(comp,w.shape[1]-1)
        z=mu[np.arange(len(C)),comp]+temperature*np.einsum('nij,nj->ni',self.chol[comp],rng.normal(size=(len(C),self.zm.shape[1])))
        return (self.pca.inverse_transform(z)*self.xscale+self.xmean).astype(np.float32)
    def nll(self,X,C):
        z=self.pca.transform((X-self.xmean)/self.xscale); c=(C-self.cmean)/self.cscale
        # Conditional projected-space density. Not a full 125-dimensional likelihood.
        joint=np.column_stack([c,z]); delta=c[:,None,:]-self.cm[None]
        logc=logsumexp(np.log(self.gmm.weights_)[None]-.5*(self.k*np.log(2*np.pi)+self.ldc[None]+np.einsum('nki,kij,nkj->nk',delta,self.icc,delta)),axis=1)
        return float(np.mean(-self.gmm.score_samples(joint)+logc))
    def save(self,path):
        # Numeric-only archive avoids loading executable pickle objects.
        np.savez_compressed(path,config=np.array(list(self.config.values())),xmean=self.xmean,xscale=self.xscale,cmean=self.cmean,cscale=self.cscale,
                            pca_mean=self.pca.mean_,pca_components=self.pca.components_,pca_var=self.pca.explained_variance_,pca_ratio=self.pca.explained_variance_ratio_,
                            weights=self.gmm.weights_,means=self.gmm.means_,covariances=self.gmm.covariances_)
    @classmethod
    def load(cls,path):
        d=np.load(path,allow_pickle=False); cfg=d['config']; obj=cls(int(cfg[0]),int(cfg[1]),float(cfg[2]),int(cfg[3]))
        for name in ['xmean','xscale','cmean','cscale']: setattr(obj,name,d[name])
        obj.pca=PCA(n_components=len(d['pca_var']),whiten=True)
        obj.pca.mean_=d['pca_mean']; obj.pca.components_=d['pca_components']; obj.pca.explained_variance_=d['pca_var']; obj.pca.explained_variance_ratio_=d['pca_ratio']; obj.pca.n_features_in_=len(d['xmean'])
        obj.gmm=GaussianMixture(n_components=len(d['weights']),covariance_type='full')
        obj.gmm.weights_=d['weights']; obj.gmm.means_=d['means']; obj.gmm.covariances_=d['covariances']
        obj.k=len(obj.cmean); obj._prepare(); return obj

class ConditionalFunctionalKernel:
    """Train a conditional density directly over complete observed functions.

A condition kernel selects an observed trajectory; a local functional kernel
uses a continuous blend with a similar training shape. Geometry and duration
remain coupled. New samples are not exact replays, and the conditional centers
are training data (an intentional statistical, rather than neural, model).
"""
    def __init__(self,neighbors=40,blend=.08,shape_neighbors=12,seed=42):
        self.config=dict(neighbors=neighbors,blend=blend,shape_neighbors=shape_neighbors,seed=seed)
    def fit(self,X,C,duration_correction=False,condition_weights=None):
        from sklearn.neighbors import NearestNeighbors
        if len(X)<2 or len(X)!=len(C): raise ValueError('At least two matching trajectory/condition rows are required')
        self.X=np.asarray(X,np.float32); self.C=np.asarray(C,np.float32)
        self.duration_slope=float(np.linalg.lstsq(np.column_stack([np.ones(len(C)),C[:,0]]),X[:,-1],rcond=None)[0][1]) if duration_correction else 0.
        self.cm=C.mean(0); self.cs=np.maximum(C.std(0),.1)
        if condition_weights is not None:
            weights=np.asarray(condition_weights,float)
            if weights.shape!=self.cs.shape or (weights<0).any(): raise ValueError('Invalid condition weights')
            self.cs=self.cs/np.maximum(weights,1e-6)
        self.pca=PCA(n_components=min(16,X.shape[1]),whiten=False,svd_solver='full')
        # Robust geometry scale prevents a few large browsing loops dominating neighbors.
        self.xm=np.median(X,axis=0); self.xs=np.maximum(np.quantile(X,.75,axis=0)-np.quantile(X,.25,axis=0),.02)
        z=self.pca.fit_transform((X-self.xm)/self.xs)
        zs=np.maximum(z.std(0),.1); self.shape_scale=zs
        self.cneighbors=NearestNeighbors(n_neighbors=min(self.config['neighbors'],len(X))).fit((C-self.cm)/self.cs)
        nn=NearestNeighbors(n_neighbors=min(self.config['shape_neighbors']+1,len(X)-1)).fit(np.column_stack([z/zs,(C-self.cm)/self.cs]))
        self.shape_indices=nn.kneighbors(return_distance=False)[:,:self.config['shape_neighbors']]
        return self
    def sample(self,C,seed=None):
        rng=np.random.default_rng(seed); C=np.atleast_2d(C)
        dist,inds=self.cneighbors.kneighbors((C-self.cm)/self.cs)
        bandwidth=np.maximum(dist[:,-1],.05)
        w=np.exp(-.5*(dist/bandwidth[:,None])**2); w/=w.sum(1,keepdims=True)
        chosen=(rng.random(len(C))[:,None]>np.cumsum(w,axis=1)).sum(1); chosen=np.minimum(chosen,w.shape[1]-1)
        i=inds[np.arange(len(C)),chosen]
        j=self.shape_indices[i,rng.integers(0,self.shape_indices.shape[1],len(C))]
        alpha=rng.uniform(.01,self.config['blend'],len(C))
        out=((1-alpha[:,None])*self.X[i]+alpha[:,None]*self.X[j]).astype(np.float32)
        out[:,-1]+=self.duration_slope*(C[:,0]-((1-alpha)*self.C[i,0]+alpha*self.C[j,0]))
        return out
    def save(self,path):
        np.savez_compressed(path,kind='conditional_functional_kernel',config=np.array(list(self.config.values())),X=self.X,C=self.C,cm=self.cm,cs=self.cs,shape_indices=self.shape_indices,duration_slope=self.duration_slope)
    @classmethod
    def load(cls,path):
        from sklearn.neighbors import NearestNeighbors
        d=np.load(path,allow_pickle=False); c=d['config']; obj=cls(int(c[0]),float(c[1]),int(c[2]),int(c[3]))
        for k in ['X','C','cm','cs','shape_indices']: setattr(obj,k,d[k])
        obj.duration_slope=float(d['duration_slope']) if 'duration_slope' in d else 0.
        obj.cneighbors=NearestNeighbors(n_neighbors=min(obj.config['neighbors'],len(obj.X))).fit((obj.C-obj.cm)/obj.cs)
        return obj
