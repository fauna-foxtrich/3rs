# python3 an.py <dir>: grow vs trunk, paired by page index (geomean of page ratios, range, one-sample t on logs)
import json,glob,os,sys,math,statistics as st
from scipy import stats
D=sys.argv[1]
SC=['static:10000','static:10000:shadow','mixed:10000','unique:10000']
def load(sc,b):
    o={}
    for f in glob.glob(f'{D}/p*_{sc}_{b}.json'):
        try: r=json.load(open(f))
        except Exception: continue
        s=r['scenes'][0] if r.get('scenes') else None
        if not s or 'error' in s: continue
        o[os.path.basename(f).split('_')[0]]=(st.median(s['cpu']['stock']),st.median(s['frame']['stock']))
    return o
print('| scene (pages) | trunk render / frame ms | branch render / frame ms | branch/trunk render [page range] (p) | branch/trunk frame (p) |')
print('|---|---:|---:|---:|---:|')
for sc in SC:
    T,S=load(sc,'trunk'),load(sc,'grow')
    ps=sorted(set(T)&set(S))
    if not ps: continue
    m=lambda X,i: st.median([X[p][i] for p in ps])
    def cell(i):
        lr=[math.log(S[p][i]/T[p][i]) for p in ps]
        pv=stats.ttest_1samp(lr,0).pvalue if len(lr)>2 else float('nan')
        return math.exp(st.mean(lr)),math.exp(min(lr)),math.exp(max(lr)),pv
    a=cell(0); b=cell(1)
    print(f"| {sc} ({len(ps)}) | {m(T,0):.2f} / {m(T,1):.2f} | {m(S,0):.2f} / {m(S,1):.2f} | {a[0]:.3f} [{a[1]:.3f}-{a[2]:.3f}] (p={a[3]:.2f}) | {b[0]:.3f} (p={b[3]:.2f}) |")
