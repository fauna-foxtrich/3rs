#!/bin/bash
# one page of the whole-frame drive: every scene, both builds, fresh browser each, build order rotated
source ~/3rs/tools/env.sh
cd ~/3rs/upl-wf
export BENCH_PORT=8743
p=$1
SCENES=(multi:10000 static:10000 moving:10000 static:10000:shadow mixed:10000 unique:10000)
BUILDS=(trunk upl)
tree() { case $1 in trunk) echo ../upl-trunk;; upl) echo ../upl-tree;; esac; }
sp=$(ps -Ao %cpu,command | awk '/mdworker|\/mds|mds_stores/{m+=$1} END{print m}')
echo "$(date -u +%H:%M:%S) page $p start spotlight $sp load $(sysctl -n vm.loadavg)" >> out/drive.log
for si in "${!SCENES[@]}"; do
  sc=${SCENES[$si]}
  for k in 0 1; do
    b=${BUILDS[$(( (k + p + si) % 2 ))]}
    out="out/p${p}_${sc}_${b}.json"
    [ -s "$out" ] && continue
    echo "$(date -u +%H:%M:%S) p$p $sc $b load $(sysctl -n vm.loadavg)" >> out/drive.log
    node run.mjs $(tree $b) $(tree $b) "$out" --only "$sc" --variants stock >> out/run.log 2>&1
  done
done
sp=$(ps -Ao %cpu,command | awk '/mdworker|\/mds|mds_stores/{m+=$1} END{print m}')
echo "$(date -u +%H:%M:%S) page $p done spotlight $sp" >> out/drive.log
