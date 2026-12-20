#!/bin/bash
# deopt.sh TAG N TREE : N trunk-only pages of mixed:10000 with --trace-deopt; logs res/TAG-i.log
source ~/3rs/tools/env.sh
cd ~/3rs/mixed
for i in $(seq 1 $2); do
 JSFLAGS="${JSF:---trace-deopt}" BENCH_PORT=8591 TREES=trunk node h/prof.mjs ~/3rs/three-r187 $3 res/$1-$i mixed:10000 > res/$1-$i.log 2>&1
done
touch res/$1.done
