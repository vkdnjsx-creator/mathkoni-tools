# Offline training recipe. Requires numpy, scipy, pillow, scikit-learn.
# python train-handwriting.py /path/to/mnist/package/src/digits model.json
import os,json,base64,time,sys
os.environ['OPENBLAS_NUM_THREADS']='2'
os.environ['OMP_NUM_THREADS']='2'
import numpy as np
from scipy import ndimage as ndi
from PIL import Image, ImageDraw
from sklearn.model_selection import train_test_split
from sklearn.neural_network import MLPClassifier
from sklearn.metrics import accuracy_score
from pathlib import Path
rng=np.random.default_rng(426)
X=[];Y=[]
dataset=Path(sys.argv[1])
for k in range(10):
 a=np.asarray(json.load(open(dataset / f'{k}.json'))['data'],dtype=np.float32).reshape(-1,28,28)
 X.extend(a);Y.extend([k]*len(a))
X=np.asarray(X);Y=np.array(Y)
tr,te=train_test_split(np.arange(len(Y)),test_size=.16,stratify=Y,random_state=42)
def norm(a):
 a=np.clip(a,0,1);ys,xs=np.nonzero(a>.19)
 if not len(xs):return np.zeros(24*24,np.float32)
 a=a[ys.min():ys.max()+1,xs.min():xs.max()+1];h,w=a.shape;scale=20/max(h,w)
 nw=max(1,round(w*scale));nh=max(1,round(h*scale));im=Image.fromarray(np.uint8(a*255)).resize((nw,nh),Image.Resampling.BILINEAR)
 o=np.zeros((24,24),np.float32);y=(24-nh)//2;x=(24-nw)//2;o[y:y+nh,x:x+nw]=np.asarray(im)/255
 return o.ravel()
def aug(a):
 a=np.pad(a,6);mode=rng.integers(0,5)
 if mode==1:a=.32*a+.68*ndi.grey_erosion(a,size=(2,2))
 elif mode==2:a=.2*a+.8*ndi.grey_erosion(a,size=(1,2))
 elif mode==3:a=.85*ndi.grey_dilation(a,size=(2,2))+.15*a
 sh=rng.uniform(-.33,.33);sx=rng.uniform(.76,1.24);sy=rng.uniform(.90,1.13);theta=rng.uniform(-.21,.21)
 mat=np.array([[sy,0],[sh,sx]])@np.array([[np.cos(theta),-np.sin(theta)],[np.sin(theta),np.cos(theta)]])
 center=(np.array(a.shape)-1)/2
 a=ndi.affine_transform(a,mat,offset=center-mat@center,order=1,cval=0);a=(a>rng.uniform(.23,.48)).astype(np.float32)
 return norm(a)
print("dataset",len(X),len(tr),len(te),flush=True)
train=np.array([norm(X[i]) for i in tr]+[norm((X[i]>.33).astype(np.float32)) for i in tr]+[aug(X[i]) for _ in range(4) for i in tr],dtype=np.float32);y=np.tile(Y[tr],6)
# Synthetic numeral variants supplement the public MNIST corpus; no uploaded photographs used.
def synth5():
 im=Image.new('L',(64,64));d=ImageDraw.Draw(im)
 x,y=rng.uniform(-2,2,2); 
 # Common handwritten angular/open forms as well as conventional rounded forms.
 t=rng.integers(0,6)
 top=[(rng.uniform(20,26),rng.uniform(7,11)),(rng.uniform(41,49),rng.uniform(8,16))]
 stem=[top[0],(rng.uniform(15,23),rng.uniform(28,36))]
 if t in (0,1,2,5):
  body=[stem[-1],(rng.uniform(35,44),rng.uniform(27,35)),(rng.uniform(32,43),rng.uniform(37,43)),(rng.uniform(22,32),rng.uniform(48,55))]
  if t==1:body.append((rng.uniform(12,21),rng.uniform(48,54)))
  if t in (2,5):
   k=rng.uniform(13,29);top=[(rng.uniform(14,25),k),(rng.uniform(36,49),k+rng.uniform(-5,5))];stem[0]=(rng.uniform(18,29),rng.uniform(3,10))
 else:
  body=[stem[-1],(rng.uniform(31,39),rng.uniform(24,31)),(rng.uniform(39,45),rng.uniform(31,39)),(rng.uniform(34,43),rng.uniform(43,50)),(rng.uniform(21,33),rng.uniform(48,54)),(rng.uniform(11,21),rng.uniform(44,52))]
 width=int(rng.integers(2,7))
 if rng.random()<.5:top=top[::-1]
 d.line([tuple(v) for v in top],fill=255,width=width)
 d.line([tuple(v) for v in stem+body[1:]],fill=255,width=width,joint='curve')
 a=np.asarray(im,dtype=np.float32)/255
 return aug(a)
syn=np.array([synth5() for _ in range(6500)],dtype=np.float32)
train=np.concatenate([train,syn]);y=np.concatenate([y,np.full(len(syn),5)])
test=np.array([norm((X[i]>.33).astype(np.float32)) for i in te]);print("prepared",train.shape,flush=True)
model=MLPClassifier(hidden_layer_sizes=(128,64),activation='relu',solver='adam',alpha=.0004,batch_size=128,learning_rate_init=.001,max_iter=33,early_stopping=True,n_iter_no_change=6,validation_fraction=.1,random_state=426,verbose=True)
model.fit(train,y);print('heldout accuracy',accuracy_score(Y[te],model.predict(test)),flush=True)
def encode(a): return base64.b64encode(np.ascontiguousarray(a,dtype='<f4').tobytes()).decode('ascii')
params=[{'w':encode(a),'b':encode(b),'input':int(a.shape[0]),'output':int(a.shape[1])} for a,b in zip(model.coefs_,model.intercepts_)]
Path(sys.argv[2] if len(sys.argv)>2 else 'hwr-model.json').write_text(json.dumps({'params':params,'classes':model.classes_.tolist()},separators=(',',':')))
