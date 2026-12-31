import zipfile,csv,io,json,collections,hashlib,sys
A,B=[zipfile.ZipFile(x) for x in sys.argv[1:]]
diff=collections.Counter();same=collections.Counter()
def rows(z,f):return list(csv.DictReader(io.TextIOWrapper(z.open(f),encoding='utf-8-sig',newline='')))
def compare(a,b,k):
 if isinstance(a,dict) and isinstance(b,dict):
  for key in a:
   if key not in b:diff[k+'.'+key]+=1
   elif a[key]!=b[key]: compare(a[key],b[key],k+'.'+key)
 elif isinstance(a,list) and isinstance(b,list) and len(a)==len(b):
  for x,y in zip(a,b):compare(x,y,k)
 elif a!=b:diff[k]+=1
for f in A.namelist():
 k=f.split('/')[-1]
 if f not in B.namelist():diff['missing:'+k]+=1;continue
 x,y=A.read(f),B.read(f)
 if f.endswith('.csv'):
  a,b=rows(A,f),rows(B,f);print(k[:2],len(a),len(b))
  if len(a)!=len(b):diff[k[:2]]+=1
  for i,j in zip(a,b):compare(i,j,k[:2])
 elif f.endswith('.json'):compare(json.loads(x),json.loads(y),k)
 elif f.endswith('.jsonl'):compare(list(map(json.loads,x.splitlines())),list(map(json.loads,y.splitlines())),k)
 elif not f.startswith('analysis/') and hashlib.sha256(x).digest()!=hashlib.sha256(y).digest():diff[k]+=1
 same[f.split('.')[-1]]+=1
allowed={'timestamps.json.generatedAt','manifest.json.analysis.schemaVersion','manifest.json.exportId','manifest.json.exportedAt','variable_implementation_summary.json.checkedAt'}
assert same['csv']==11 and not (set(diff)-allowed),diff
print(same,'expected metadata only',diff)
