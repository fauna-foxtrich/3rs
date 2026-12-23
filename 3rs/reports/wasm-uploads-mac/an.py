import json,glob,re,statistics as st,math,sys
D=sys.argv[1]; rows={}
for f in glob.glob(D+'/p*_*.json'):
    m=re.match(r'.*/p(\d+)_(.+)_(trunk|upl)\.json',f); p,sc,b=m.groups()
    j=json.load(open(f));
    if not j.get('scenes') or 'error' in j['scenes'][0]: continue
    s=j['scenes'][0]; v='stock'
    rows.setdefault(sc,{}).setdefault(int(p),{})[b]=(st.median(s['cpu'][v]),st.median(s['frame'][v]),st.median(s['cpuInSync'][v]),st.median(s['sync'][v]))
def tt(xs):
    n=len(xs); 
    if n<2: return float('nan')
    m=st.mean(xs); sd=st.stdev(xs); t=m/(sd/math.sqrt(n)) if sd>0 else float('inf')
    # two-sided p from t with n-1 df (approx via scipy-free series): use normal approx when n small is crude; print t
    return t
print('| scene | pages | trunk render / frame ms | upl render / frame ms | upl/trunk render | upl/trunk frame | upl/trunk CPU after drain (cpuInSync) | t (frame) |')
print('|---|---:|---:|---:|---:|---:|---:|---:|')
order=['multi:10000','static:10000','moving:10000','static:10000:shadow','mixed:10000','unique:10000']
for sc in order:
    if sc not in rows: continue
    P=[p for p in rows[sc] if 'trunk' in rows[sc][p] and 'upl' in rows[sc][p]]
    if not P: continue
    lr=[math.log(rows[sc][p]['upl'][0]/rows[sc][p]['trunk'][0]) for p in P]
    lf=[math.log(rows[sc][p]['upl'][1]/rows[sc][p]['trunk'][1]) for p in P]
    ls=[math.log(rows[sc][p]['upl'][2]/rows[sc][p]['trunk'][2]) for p in P]
    g=lambda a: math.exp(st.mean(a)); rg=lambda a: f"[{math.exp(min(a)):.3f}–{math.exp(max(a)):.3f}]"
    med=lambda b,i: st.median([rows[sc][p][b][i] for p in P])
    print(f"| {sc.replace(':10000',' 10k').replace(':shadow',' +shadow')} | {len(P)} | {med('trunk',0):.2f} / {med('trunk',1):.2f} | {med('upl',0):.2f} / {med('upl',1):.2f} | {g(lr):.3f} {rg(lr)} | {g(lf):.3f} {rg(lf)} | {g(ls):.3f} | {tt(lf):.1f} |")
