"""Low-dimensional timing calibration; does not change endpoint geometry."""
import numpy as np

def calibrate_mouse(X,time_scale=1.,arc_regularization=0.):
    out=np.array(X,copy=True); out[:,-1]+=np.log(time_scale)
    if arc_regularization==0: return out
    u=np.linspace(0,1,64)
    for i,x in enumerate(X):
        p=np.zeros((64,2)); p[1:-1]=x[:-1].reshape(62,2); p[:,0]+=u
        s=np.r_[0,np.cumsum(np.linalg.norm(np.diff(p,axis=0),axis=1))]; s/=max(s[-1],1e-12)
        # Blend original timing with constant arc-speed parameterization.
        # Keep substantial observed acceleration/deceleration; lambda <= .35.
        unique=np.r_[True,np.diff(s)>1e-10]
        inv=np.interp(u,s[unique],u[unique]); phase=(1-arc_regularization)*u+arc_regularization*inv
        q=np.stack([np.interp(phase,u,p[:,j]) for j in range(2)],axis=1); q[:,0]-=u
        out[i,:-1]=q[1:-1].ravel()
    return out
