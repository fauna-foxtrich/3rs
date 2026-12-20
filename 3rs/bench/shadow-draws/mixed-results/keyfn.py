import json,sys,collections
FNS=['renderScene','renderObjects','renderObject','renderBufferDirect','setProgram','setValue','copyArray','setValueM4','cullProject','sort','getNormalMatrix','update','set visible','intersectsSprite','worldOfDraw','mvSync','mvBoth']
print('%-34s'%'file'+' '.join('%8s'%f[-8:] for f in ['total']+FNS))
for fn in sys.argv[1:]:
  p=json.load(open(fn)); nodes={n['id']:n for n in p['nodes']}; par={}
  for n in p['nodes']:
    for c in n.get('children',[]): par[c]=n['id']
  inc=collections.Counter(); dt=p['timeDeltas']; tot=0
  for i,s in enumerate(p['samples']):
    d=(dt[i+1] if i+1<len(dt) else 0)/1000.0; seen=set(); x=s
    nm=nodes[s]['callFrame']['functionName']
    if nm in ('(idle)','(program)','(garbage collector)'): continue
    tot+=d
    while x is not None:
      k=nodes[x]['callFrame']['functionName'].split('.')[-1]
      if k not in seen: seen.add(k); inc[k]+=d
      x=par.get(x)
  print('%-34s'%fn[:34]+' '.join('%8.3f'%(v/120) for v in [tot]+[inc[f] for f in FNS]))
