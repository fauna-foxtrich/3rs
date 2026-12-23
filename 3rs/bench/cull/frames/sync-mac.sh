#!/bin/sh
# hearth: this worktree's src + bench to the Mac as ~/3rs/cull2/<name> (examples and node_modules linked from three-r187)
N=${1:-wip}
R=$(cd "$(dirname "$0")/../../../.." && pwd)
ssh mac "mkdir -p ~/3rs/cull2/$N ~/3rs/cull2/out && cd ~/3rs/cull2/$N && ln -sfn ../../wt-survey2/examples examples && ln -sfn ../../three-r187/node_modules node_modules && cp ../../three-r187/package.json ."
rsync -az --delete "$R/src" mac:3rs/cull2/$N/
rsync -az --delete --exclude node_modules --exclude kernel --exclude out "$R/3rs/bench" "$R/3rs/bench-survey" mac:3rs/cull2/3rs/
