#!/bin/bash
# run2.sh TAG ROUNDS SCENE STOCKTREE TREE... : pairs STOCKTREE (as stock) with each tree
source ~/3rs/tools/env.sh
cd ~/3rs/mixed; mkdir -p res
TAG=$1; R=$2; SC=$3; ST=$4; shift 4
for r in $(seq 1 $R); do
 for t in "$@"; do
  echo "== round $r $SC $t $(date +%T)"
  BENCH_PORT=8590 node h/prof.mjs $ST $t res/$TAG-r$r-$t-${SC//:/_} $SC 2>&1 | grep "^==\|rror"
 done
done
touch res/$TAG.done
