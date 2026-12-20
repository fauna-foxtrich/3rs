#!/bin/zsh
source ~/3rs/tools/env.sh
cd ~/3rs/wt-shadow-draws/3rs/bench/shadow-draws/wf
S=~/3rs/three-r187; A=~/3rs/wt-shadow-draws; B=~/3rs/wt-shadow-draws-before
export BENCH_PORT=8546
echo "start $(date -u) load $(uptime)"
node run.mjs $S $A out/full-after.json > out/full-after.log 2>&1
echo "full-after $(date -u)"
node run.mjs $S $B out/full-before.json > out/full-before.log 2>&1
echo "full-before $(date -u)"
for sc in static:10000:shadow moving:10000:shadow moving:50000:shadow multi:10000 mixed:10000; do
  for v in after before; do
    T=$A; [ $v = before ] && T=$B
    node run.mjs $S $T "out/fresh-$v-$sc.json" --only $sc > "out/fresh-$v-$sc.log" 2>&1
    echo "fresh $v $sc $(date -u)"
  done
done
echo done > out/go.done
