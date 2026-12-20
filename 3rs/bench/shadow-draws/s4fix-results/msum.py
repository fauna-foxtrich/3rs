import re,sys,collections,statistics as st
# parse run.sh log: "== round r SC TREE time" then "== stock SC: render a b c ms, shadow x y z" then "== trunk ..."
d=collections.defaultdict(lambda: collections.defaultdict(list))
cur=None
for l in open(sys.argv[1]):
    m=re.match(r'== round (\d+) (\S+) (\S+)',l)
    if m: cur=(m.group(2),m.group(3)); continue
    m=re.match(r'== (stock|trunk) \S+: render ([\d. ]+) ms, shadow ([\d. ]+) ms',l)
    if m and cur:
        r=st.median(map(float,m.group(2).split())); s=st.median(map(float,m.group(3).split()))
        d[cur][m.group(1)].append((r,s))
scenes=[]; [scenes.append(k[0]) for k in d if k[0] not in scenes]
print('| scene | tree | render ms | shadow ms | pristine render | x pristine (render) |')
print('|---|---|---|---|---|---|')
for sc in scenes:
    for t in ['t1bc','t1e7','tFix2']:
        v=d.get((sc,t))
        if not v: continue
        tr=v['trunk']; sk=v['stock']
        rr=[a[0] for a in tr]; ss=[a[1] for a in tr]; kr=[a[0] for a in sk]
        ratio=[k/r for (k,_),(r,_) in zip(sk,tr)]
        print('| %s | %s | %s | %s | %s | %s |'%(sc,t,'/'.join('%.2f'%x for x in rr),'/'.join('%.2f'%x for x in ss),'/'.join('%.2f'%x for x in kr),'/'.join('%.3f'%x for x in ratio)))
