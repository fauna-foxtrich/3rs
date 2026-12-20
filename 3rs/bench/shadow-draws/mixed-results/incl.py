# incl.py FR file.cpuprofile... : inclusive & self ms/frame by function name (key: name file:line), top N by inclusive under render
import json,sys,collections
FR=float(sys.argv[1])
res=[]
for fn in sys.argv[2:]:
  p=json.load(open(fn)); nodes={n['id']:n for n in p['nodes']}; par={}
  for n in p['nodes']:
    for c in n.get('children',[]): par[c]=n['id']
  key=lambda n:'%s %s'%(n['callFrame']['functionName'] or '(anon)',n['callFrame']['url'].split('/')[-1])
  inc=collections.Counter(); slf=collections.Counter(); dt=p['timeDeltas']
  for i,s in enumerate(p['samples']):
    d=(dt[i+1] if i+1<len(dt) else 0)/1000.0
    n=nodes[s]; slf[key(n)]+=d; seen=set(); x=s
    while x is not None:
      k=key(nodes[x])
      if k not in seen: seen.add(k); inc[k]+=d
      x=par.get(x)
  res.append((inc,slf))
keys=set()
for inc,slf in res: keys|=set(k for k,v in inc.items() if v/FR>0.05)
rows=sorted(keys,key=lambda k:-res[0][0][k])
print('incl/self ms per frame:', ' | '.join(sys.argv[2:]))
for k in rows[:60]:
  print('  '.join('%6.3f/%6.3f'%(r[0][k]/FR,r[1][k]/FR) for r in res), k)
