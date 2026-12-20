#!/bin/bash
# usage: run.sh TAG ROUNDS SCENE TREE... ; harness from ~/3rs/mixed/h (current); results res/TAG-*; done marker res/TAG.done
source ~/3rs/tools/env.sh
cd ~/3rs/mixed; mkdir -p res
TAG=$1; R=$2; SC=$3; shift 3
for r in $(seq 1 $R); do
 for t in "$@"; do
  echo "== round $r $SC $t $(date +%T)"
  BENCH_PORT=8590 TREES=${TREES:-stock,trunk} node h/prof.mjs ~/3rs/three-r187 $t res/$TAG-r$r-$t-${SC//:/_} $SC 2>&1 | grep '^==\|error\|Error'
 done
done
touch res/$TAG.done
