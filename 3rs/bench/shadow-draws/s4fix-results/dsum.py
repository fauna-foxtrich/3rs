import re,sys,collections
for f in sys.argv[1:]:
    c=collections.Counter()
    for l in open(f,errors='replace'):
        m=re.search(r'bailout \(kind: ([^,]*), reason: ([^)]*)\).*<JSFunction (\S+) .*<Code (\w+)>',l)
        if m: c[(m.group(3),m.group(4),m.group(1),m.group(2))]+=1
    print('==',f,sum(c.values()))
    for k,v in c.most_common(30): print(v,k)
