#!/bin/sh
# hearth: quiet-Mac rerun of the ranking rows. Waits for Spotlight < 20% CPU before each batch; logs the figure.
OUT=$1; shift
LOG=/home/giblfiz/hearth/3rs-wt/survey2/3rs/bench-survey/out/$OUT.log
RAW=/tmp/claude-fauna-giblfiz/claude-5001/-home-giblfiz-hearth/ccf8e2c1-9daf-5a72-82f7-dca368663deb/scratchpad/raw
SP="ps -Ao %cpu,command | awk '/mdworker|\\/mds|mds_stores/{m+=\$1} END{print m+0}'"
for s in "$@"; do
  while :; do v=$(ssh mac "$SP"); [ "${v%.*}" -lt 20 ] && break; echo "$(date +%T) spotlight $v, waiting" >> $LOG; sleep 60; done
  flock /home/giblfiz/hearth/.3rs-mac.lock ssh mac "source ~/3rs/tools/env.sh; cd ~/3rs/survey2-bench && echo spotlight \$($SP) load \$(sysctl -n vm.loadavg) && BENCH_PORT=8712 node drive.mjs ../three-r187 ../wt-survey2 out/$OUT $s && echo spotlight-after \$($SP)" >> $LOG 2>&1
  rsync -az mac:3rs/survey2-bench/out/$OUT $RAW/ >> $LOG 2>&1
  sleep 5
done
echo "$(date +%T) ALL DONE" >> $LOG
