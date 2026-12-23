#!/bin/sh
# hearth: one Mac-locked batch per scene (both builds), results copied back after each.
OUT=${1:-full}
LOG=/home/giblfiz/hearth/3rs-wt/survey2/3rs/bench-survey/out/$OUT.log
RAW=/tmp/claude-fauna-giblfiz/claude-5001/-home-giblfiz-hearth/ccf8e2c1-9daf-5a72-82f7-dca368663deb/scratchpad/raw
mkdir -p $RAW
SCENES="skin:1 skin:50 inst:10000 bloom:1 gltf:1 static:10000 static:50000 moving:10000 moving:50000 unique:10000 unique-moving:10000 unique-moving:50000 static:10000:shadow moving:10000:shadow moving:50000:shadow unique-moving:10000:shadow multi:10000 mixed:10000 mixed:50000"
for s in $SCENES; do
  echo "$(date +%T) wait lock $s" >> $LOG
  flock /home/giblfiz/hearth/.3rs-mac.lock ssh mac "source ~/3rs/tools/env.sh; cd ~/3rs/survey2-bench && echo load \$(sysctl -n vm.loadavg) && BENCH_PORT=8712 node drive.mjs ../three-r187 ../wt-survey2 out/$OUT $s" >> $LOG 2>&1
  rsync -az mac:3rs/survey2-bench/out/$OUT $RAW/ >> $LOG 2>&1
done
echo "$(date +%T) ALL DONE" >> $LOG
touch /home/giblfiz/hearth/3rs-wt/survey2/3rs/bench-survey/out/$OUT.done
