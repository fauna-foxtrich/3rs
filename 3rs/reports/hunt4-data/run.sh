#!/bin/sh
# run.sh TEST.mjs STOCK_TREE OUR_TREE : runs one program on both trees and compares all it prints.
# A and B: the seeds. SAME counts only when both exit codes are 0.
D=$(mktemp -d); T=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
nice -n 15 node "$T" "$2" > "$D/a" 2>&1; a=$?; nice -n 15 node "$T" "$3" > "$D/b" 2>&1; b=$?
if cmp -s "$D/a" "$D/b" && [ $a = 0 ] && [ $b = 0 ]; then echo "SAME exit $a $b lines $(wc -l < "$D/a")"; else echo "DIFFERENT exit $a $b"; diff "$D/a" "$D/b" | head -10 | cut -c1-300; fi; rm -r "$D"
