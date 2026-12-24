import subprocess,sys,os
# first differing step of each seed: fd.py prog stock ours A B
p,a,b,A,B=sys.argv[1:6]
e=dict(os.environ,A=A,B=B,V="9999999")
x,y=[subprocess.run(["nice","-n","15","node",p,t],env=e,capture_output=True,text=True).stdout.split("\n") for t in(a,b)]
done=set()
for l,m in zip(x,y):
    if l!=m:
        s=l.split(".")[0]
        if s in done: continue
        done.add(s); l2=l.split(" ",2); m2=m.split(" ",2); u,v=l2[2],m2[2]
        i=next((i for i in range(min(len(u),len(v))) if u[i]!=v[i]),min(len(u),len(v)))
        print(l2[0],"op",u.split(" ")[0],"at",i,"|",u[max(0,i-60):i+70],"|||",v[max(0,i-20):i+70])
