#!/bin/sh
# Fresh-page series (pristine three is bimodal per page: a GC-timing lottery in its uniform caches, 3rs/reports/mixed.md):
# N runs of run.mjs, each a fresh browser and page holding pristine, trunk and this tree.
#   sh 3rs/bench/submit/pages.sh <stock> <trunk> <tree> <outdir> [N=6] [scenes]
S=$1; T=$2; X=$3; O=$4; N=${5:-6}; SC=${6:-static:10000,moving:50000,unique:10000,static:10000:shadow,mixed:10000}
mkdir -p "$O"
i=1
while [ $i -le $N ]; do
	node "$(dirname "$0")/run.mjs" "$S" "$T" "$X" "$O/page$i.json" --mid --only "$SC" > "$O/page$i.log" 2>&1
	echo "page $i done $(date -u +%T)"
	i=$((i+1))
done
echo PAGESDONE
