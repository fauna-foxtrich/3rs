#!/bin/bash
# usage: run.sh TAG ROUNDS SCENE TREE... ; writes ~/3rs/s4fix/res/TAG-*.json, done marker res/TAG.done
source ~/3rs/tools/env.sh
cd ~/3rs/s4fix; mkdir -p res
TAG=$1; R=$2; SC=$3; shift 3
for r in $(seq 1 $R); do
 for t in "$@"; do
  echo "== round $r $SC $t $(date +%T)"
  BENCH_PORT=8580 TREES=${STOCK:+stock,}trunk node $t/3rs/bench/shadow-draws/prof.mjs ~/3rs/three-r187 $t res/$TAG-r$r-$t-${SC//:/_} $SC 2>&1 | grep -v '^ ' | grep '^==\|error\|Error'
 done
done
touch res/$TAG.done
