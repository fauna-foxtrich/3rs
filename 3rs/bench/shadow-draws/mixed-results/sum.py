import sys,re,math,collections
r=collections.defaultdict(list); cur=None; st=None
for l in open(sys.argv[1]):
  m=re.match(r'== round (\d+) \S+ (\S+)',l)
  if m: cur=m.group(2); continue
  m=re.match(r'== (\w+) \S+: render ([\d. ]+) ms',l)
  if m:
    v=[float(x) for x in m.group(2).split()]
    if m.group(1)=='stock': st=v
    else:
      ratio=math.exp(sum(math.log(a/b) for a,b in zip(st,v))/3)
      r[cur].append((sum(st)/3,sum(v)/3,ratio))
for t,xs in r.items():
  print('%-10s stock %s  tree %s  x %s'%(t,' '.join('%.2f'%x[0] for x in xs),' '.join('%.2f'%x[1] for x in xs),' '.join('%.3f'%x[2] for x in xs)))
