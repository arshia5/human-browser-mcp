"""Invertible amplitude normalization for endpoint-residual mouse curves."""
import numpy as np

def mouse_encode(X):
    residual=X[:,:-1].reshape(-1,62,2)
    amp=np.maximum(np.max(np.abs(residual),axis=1),1e-5)
    # Keep geometry and its positive scale separate to model heteroscedastic paths.
    return np.column_stack([(residual/amp[:,None,:]).reshape(len(X),-1),np.log(amp),X[:,-1]]).astype(np.float32)

def mouse_decode(Y):
    residual=Y[:,:124].reshape(-1,62,2)
    amp=np.exp(np.clip(Y[:,124:126],np.log(1e-5),np.log(100)))
    return np.column_stack([(residual*amp[:,None,:]).reshape(len(Y),-1),Y[:,-1]]).astype(np.float32)
