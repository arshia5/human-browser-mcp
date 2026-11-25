"""Measure the same rendered schedules exposed by the public mouse API."""
import numpy as np
from scipy.interpolate import PchipInterpolator,PPoly

class RenderedCurveBatch:
    def __init__(self,X,C,sample_rate_hz=120):
        X=np.asarray(X); C=np.asarray(C); self.X=X; self.C=C; self.rate=sample_rate_hz
        self.distance=np.exp(C[:,0].astype(float)); self.u=np.linspace(0,1,64)
        local=np.zeros((len(X),64,2)); local[:,1:-1]=X[:,:-1].reshape(-1,62,2); local[:,:,0]+=self.u
        world=np.empty_like(local)
        world[:,:,0]=self.distance[:,None]*(local[:,:,0]*C[:,1,None]-local[:,:,1]*C[:,2,None])
        world[:,:,1]=self.distance[:,None]*(local[:,:,0]*C[:,2,None]+local[:,:,1]*C[:,1,None])
        self.spline=PchipInterpolator(self.u,world,axis=1)
    def features(self,time_scale=1.):
        duration=np.exp(np.clip(self.X[:,-1].astype(float)+np.log(time_scale),np.log(.06),np.log(5)))
        count=np.maximum(3,np.ceil(duration*self.rate).astype(int)+1); out=np.empty((len(duration),5))
        for n in np.unique(count):
            ix=np.flatnonzero(count==n); spline=PPoly.construct_fast(self.spline.c[:,:,ix,:],self.u,extrapolate=False,axis=1)
            phase=np.linspace(0,1,n); p=spline(phase); dt=duration[ix,None,None]/(n-1)
            velocity=np.gradient(p,axis=1)/dt; acceleration=np.gradient(velocity,axis=1)/dt
            along_x=self.C[ix,1,None]; along_y=self.C[ix,2,None]
            lateral=np.abs(-p[:,:,0]*along_y+p[:,:,1]*along_x).max(1)/self.distance[ix]
            out[ix]=np.column_stack([duration[ix],np.linalg.norm(np.diff(p,axis=1),axis=2).sum(1)/self.distance[ix],lateral,
                                    np.linalg.norm(velocity,axis=2).max(1),np.linalg.norm(acceleration,axis=2).max(1)])
        return out

class RenderedScrollBatch:
    def __init__(self,X,C,sample_rate_hz=120):
        self.X=np.asarray(X); self.C=np.asarray(C); self.rate=sample_rate_hz; self.u=np.linspace(0,1,64)
        logits=self.X[:,:-1].astype(float); w=np.exp(logits-logits.max(1,keepdims=True)); w/=w.sum(1,keepdims=True)
        amount=np.exp(self.C[:,0].astype(float))*self.C[:,1]
        p=np.column_stack([np.zeros(len(X)),np.cumsum(w,axis=1)])*amount[:,None]; p[:,-1]=amount
        self.spline=PchipInterpolator(self.u,p,axis=1)
    def features(self,time_scale=1.):
        duration=np.exp(np.clip(self.X[:,-1].astype(float)+np.log(time_scale),np.log(.06),np.log(5))); count=np.maximum(3,np.ceil(duration*self.rate).astype(int)+1); out=np.empty((len(duration),3))
        for n in np.unique(count):
            ix=np.flatnonzero(count==n); spline=PPoly.construct_fast(self.spline.c[:,:,ix],self.u,extrapolate=False,axis=1); p=spline(np.linspace(0,1,n)); dt=duration[ix,None]/(n-1)
            v=np.gradient(p,axis=1)/dt; a=np.gradient(v,axis=1)/dt
            out[ix]=np.column_stack([duration[ix],np.abs(v).max(1),np.abs(a).max(1)])
        return out
