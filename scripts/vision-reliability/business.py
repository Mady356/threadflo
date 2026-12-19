"""Grouped chronological evaluation with actual frozen image vectors and synthetic outcomes."""
import hashlib, json, sys
from pathlib import Path
import numpy as np
from sklearn.linear_model import Ridge
from sklearn.preprocessing import StandardScaler

source, output = map(Path, sys.argv[1:3])
read=lambda p: json.loads(p.read_text())
products=read(source/"products.prepared.json")
rng=np.random.default_rng(1984)
# Hold out entire design families when source metadata identifies related views.
def family(p):
    title=p["title"].lower()
    for terms,family_id in [(("cleveland","indians"),"cleveland"),(("blue jays","toronto"),"toronto"),(("wisconsin","badgers"),"wisconsin"),(("yankees",),"yankees")]:
        if any(term in title for term in terms): return family_id
    return p["source_record_id"]
def cohort(key):
    return int(hashlib.sha256(key.encode()).hexdigest()[:8],16)%5==0
vectors=[]
visual=[]
attrs=read(source/"groups.normalized.json")
for p in products:
    sha=p["photos"][0]["sha256"]
    vectors.append(read(source/"specialists"/f"{sha}.json")["dino"]["embeddings"][0]["vector"])
    primary=next(r for r in attrs if r["product"]==p["id"] and r["method"]=="A" and r["photoIndex"]==0)
    visual.append(next(a["value"] for a in primary["attributes"] if a["key"]=="cap.colour.primary"))
# A hypothetical reviewed attribute fixture. No user confirmation is inferred from these inputs.
labels=sorted({a for a in visual if a is not None})
reviewed=np.array([[int(a==v) for v in labels]+[int(a is None)] for a in visual])
vec=np.array(vectors)
similarity=vec@vec.T
neighbours=[]
for i,p in enumerate(products):
    order=np.argsort(-similarity[i])
    neighbours.append({"product":p["id"],"neighbours":[{"product":products[j]["id"],"cosine":float(similarity[i,j])} for j in order if j!=i][:3],"nearestOtherGroup":max(float(similarity[i,j]) for j in order if family(products[j])!=family(p))})
clusters=[]
remaining=set(range(len(products)))
while remaining:
    root=min(remaining)
    cluster=[root]
    remaining.remove(root)
    for i in cluster:
        for j in sorted(remaining):
            if similarity[i,j]>=.72:
                remaining.remove(j)
                cluster.append(j)
    clusters.append([products[i]["id"] for i in cluster])
test=np.array([cohort(family(p)) for p in products])
assert len(set(family(p) for p,t in zip(products,test) if t)&set(family(p) for p,t in zip(products,test) if not t))==0
n=len(products)
price=rng.uniform(15,70,n); discount=rng.uniform(0,.2,n)
stock=rng.integers(12,90,n); days=rng.integers(10,31,n)
ads=rng.uniform(0,200,n); returns=rng.uniform(0,.16,n)
month=np.where(test,12,rng.integers(6,12,n))
commercial=np.column_stack([price,discount,stock,days,ads,returns,month])
noise=rng.normal(0,3,n)
base=12-.10*price+30*discount+.25*days+.04*ads-10*returns
signal=15*reviewed[:,labels.index("black")]
direction=vec[0]-vec[1]
signal=signal+30*(vec@direction)
results=[]
for name,target in [("synthetic_visual_signal",base+signal+noise),("synthetic_negative_control",base+noise)]:
    y=np.minimum(stock,np.maximum(0,target))
    for method,features in [("A",commercial),("B",np.c_[commercial,reviewed]),("C",np.c_[commercial,vec]),("D",np.c_[commercial,reviewed,vec])]:
        scaler=StandardScaler().fit(features[~test])
        model=Ridge(alpha=20).fit(scaler.transform(features[~test]),y[~test])
        preds=np.clip(model.predict(scaler.transform(features[test])),0,stock[test])
        actual=y[test]; ratio=preds/stock[test]
        results.append(dict(dataset=name,method=method,nTrain=int(sum(~test)),nTest=int(sum(test)),unitsMAE=float(np.mean(abs(preds-actual))),sellThroughMAE=float(np.mean(abs(ratio-actual/stock[test]))),slowFlags=int(sum(ratio<.25)),slowActual=int(sum(actual/stock[test]<.25)),slowFlagsCorrect=int(sum((ratio<.25)&(actual/stock[test]<.25))),predictions=[dict(product=p["id"],asOf="synthetic-month-12-start",prediction=float(pred),outcome=float(a),outcomeAuthority="synthetic",replenishmentReview=bool(pred/s>.70)) for p,pred,a,s in zip(np.array(products,dtype=object)[test],preds,actual,stock[test])]))
(output/"business.json").write_text(json.dumps(dict(authority="synthetic commerce and hypothetical reviewed-attribute fixture; frozen DINO photo vectors",predictionContract="product/as-of/forecast/outcome with separate authority; offline research receipts",results=results,clusters=clusters,neighbours=neighbours),indent=2))
