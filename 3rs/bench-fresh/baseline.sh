#!/bin/bash
# The 15 whole-frame scenes on the Mac, and two :read scenes beside their mean: pristine r187, pristine r188 and this repository, each in its own page.
#   bash 3rs/bench-fresh/baseline.sh [REF]            REF: commit or branch to measure, default trunk
#   BASES=r187 bash 3rs/bench-fresh/baseline.sh [REF]  without r188
#   PREV="REF [REF]" ...                             earlier commits of ours beside it, as the trees "prev", "prev2"
#   SMOKE=1 bash 3rs/bench-fresh/baseline.sh [REF]  one very short page per cell: does everything load? No timings.
# Run it on hearth. It archives the three trees from git, syncs them to ~/3rs/r188-baseline on the Mac, then takes the
# Mac lock for one batch of under five minutes at a time, releasing it between batches. Interrupted? The same command
# goes on where it stopped (results are keyed by the commit). At the end it writes 3rs/reports/r188-data/<commit>.jsonl
# and prints the tables, the geometric means included.
set -euo pipefail
cd "$(dirname "$0")/../.."
REF=${1:-trunk}; SHA=$(git rev-parse --short=9 "$REF^{commit}")
UP=${UPSTREAM:-/home/giblfiz/hearth/upstream-lottery/three}  # a three.js clone with the tag r188; only read
R187=7e89746                                                  # our import of pristine r187
LOCK=${LOCK:-/home/giblfiz/hearth/.3rs-mac.lock}; HOST=${MAC:-mac}; D=3rs/r188-baseline
SCENES=static:10000,static:50000,moving:10000,moving:50000,unique:10000,unique-moving:10000,unique-moving:50000,static:10000:shadow,moving:10000:shadow,moving:50000:shadow,unique-moving:10000:shadow,multi:10000,mixed:10000,mixed:50000,gltf:1
SCENES=$SCENES,static:10000:read,moving:10000:read            # beside the mean: every matrixWorld read once after frame 1,
SCENES=$SCENES,moving:10000:readall                           # or in every frame,
SCENES=$SCENES,static:10000:sort,unique:10000:sort,unique:10000:shadow+sort  # and a setOpaqueSort of the app's
BASES=${BASES:-r187 r188}; TREES=; for b in $BASES; do TREES=$TREES$b=../../$SHA/$b,; done   # BASES=r187 leaves r188 out
PREV=${PREV:-}; PT=; i=; for p in $PREV; do PT="$PT prev$i=$(git rev-parse --short=9 "$p^{commit}")"; i=$((${i:-1}+1)); done; for p in $PT; do TREES=$TREES${p%=*}=../../$SHA/${p%=*},; done
PARTS="src examples/jsm examples/models/gltf/LittlestTokyo.glb package.json"
OPTS="--pages ${PAGES:-6} --more gltf:${GLTF:-24} --cap 3000 --budget 230"; OUT=$SHA
[ -n "${SMOKE:-}" ] && { OPTS="--pages 1 --warm 12 --cpu 12 --frames 12 --cap 100 --budget 230"; OUT=smoke-$SHA; }

T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
mkdir -p "$T"/{r187,r188,trunk}
git archive $R187 $PARTS | tar x -C "$T/r187"
git -C "$UP" archive r188 $PARTS | tar x -C "$T/r188"
git archive "$SHA" $PARTS | tar x -C "$T/trunk"
PD=; for p in $PT; do mkdir "$T/${p%=*}"; git archive "${p#*=}" $PARTS | tar x -C "$T/${p%=*}"; PD="$PD $T/${p%=*}"; done
grep -q "REVISION = '187'" "$T/r187/src/constants.js"; grep -q "REVISION = '188'" "$T/r188/src/constants.js"
ssh "$HOST" "mkdir -p $D/harness $D/$SHA $D/out"
rsync -a --delete "$T/r187" "$T/r188" "$T/trunk" $PD "$HOST:$D/$SHA/"
rsync -a --delete 3rs/bench-fresh 3rs/bench-survey "$HOST:$D/harness/"

echo "measuring $SHA against $BASES$PT"
last=-1
while :; do

	rc=0
	flock $LOCK ssh "$HOST" "source ~/3rs/tools/env.sh; export PUPPETEER_FROM=\$HOME/3rs/three-r187; cd ~/$D/harness/bench-fresh; node run.mjs ~/$D/out/$OUT.jsonl --trees ${TREES}trunk=../../$SHA/trunk --scenes $SCENES $OPTS" || rc=$?
	[ $rc = 0 ] && break
	n=$(ssh "$HOST" "cat $D/out/$OUT.jsonl 2>/dev/null | wc -l")
	[ $rc = 3 ] && [ "$n" -gt "$last" ] || { echo "no progress (exit $rc, $n pages): stopped"; exit 1; }
	last=$n

done

mkdir -p 3rs/reports/r188-data
rsync -a "$HOST:$D/out/$OUT.jsonl" 3rs/reports/r188-data/
[ -n "${SMOKE:-}" ] && { node 3rs/bench-fresh/ran.mjs "3rs/reports/r188-data/$OUT.jsonl"; echo "smoke: every cell loaded and drew"; exit 0; }
node 3rs/bench-fresh/ran.mjs "3rs/reports/r188-data/$OUT.jsonl"
cd 3rs/reports/r188-data
for base in $BASES $(printf '%s\n' $PT | cut -d= -f1); do node ../../bench-fresh/table.mjs "$OUT.jsonl" $base --metric frame,cpu; done
echo; node -e 'const R=require("fs").readFileSync(process.argv[1],"utf8").trim().split("\n").map(JSON.parse);const m=k=>Math.max(...R.map(r=>r[k]));console.log(R.length+" pages, "+[...new Set(R.map(r=>r.chrome))]+", "+R[0].host+", Spotlight at most "+m("spot")+"% CPU, load at most "+m("load").toFixed(1))' "$OUT.jsonl"
