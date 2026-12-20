#!/bin/sh
# Runs every Chrome job in sequence (one browser at a time). Usage: PORT=8322 sh 3rs/geom-test/all.sh <outdir> [jobs...]
# Jobs: micro cross-copy cross-arena speed-copy speed-keep speed-arena diff diff-arena diff-big
out=$1; shift
mkdir -p "$out"
[ $# -eq 0 ] && set -- micro cross-copy cross-arena speed-copy speed-keep speed-arena diff diff-arena diff-big
for job in "$@"; do
	case $job in
		micro) q="job=micro" ;;
		cross-copy) q="job=cross&mode=copy" ;;
		cross-arena) q="job=cross&mode=arena" ;;
		speed-copy) q="job=speed&mode=copy" ;;
		speed-keep) q="job=speed&mode=keep" ;;
		speed-arena) q="job=speed&mode=arena" ;;
		diff) q="job=diff&mode=copy&sizes=3,1000,70000" ;;
		diff-arena) q="job=diff&mode=arena&sizes=3,1000,70000" ;;
		diff-big) q="job=diff&mode=copy&sizes=1000000,5000000" ;;
		iso-*)
			# one fresh page per operation, so three's JS is timed with clean type feedback: iso-<speed|cross>-<mode>
			kind=$(echo $job | cut -d- -f2); mode=$(echo $job | cut -d- -f3)
			echo "== $job $(date +%H:%M:%S) load $(uptime | sed 's/.*averages*: //')" >> "$out/progress.txt"
			i=0
			while [ $i -lt 17 ]; do
				node 3rs/geom-test/run-chrome.mjs "job=$kind&mode=$mode&ops=$i" "$out/$job-$i.json" > "$out/$job-$i.log" 2>&1
				i=$((i + 1))
			done
			continue ;;
		*) q="$job" ;;
	esac
	echo "== $job $(date +%H:%M:%S) load $(uptime | sed 's/.*averages*: //')" >> "$out/progress.txt"
	node 3rs/geom-test/run-chrome.mjs "$q" "$out/$job.json" > "$out/$job.log" 2>&1
done
echo "== done $(date +%H:%M:%S)" >> "$out/progress.txt"
