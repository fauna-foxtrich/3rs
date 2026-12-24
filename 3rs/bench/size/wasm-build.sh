# wb.sh <feature> <opt> <strip:true|none|debuginfo> <out> [extra rustflags] ; builds in kern/
X=${X:?work directory}
export PATH=$HOME/.cargo/bin:$PATH CARGO_TARGET_DIR=$X/target
case $1 in core) B=;; anim) B=0x070000;; batched) B=0x0b0000;; geom) B=0x0f0000;; raycast) B=0x130000;; shape) B=0x1b0000;; esac
F="-C link-arg=--import-memory -C link-arg=--export=__heap_base -C link-arg=-zstack-size=65536 -C target-feature=+simd128"
[ -n "$B" ] && F="$F -C link-arg=--global-base=$((B))"
[ "${4#/}" = "$4" ] && set -- $1 $2 $3 $PWD/$4 "$5"
cd ${K:-$X/kern} && RUSTFLAGS="$F $5" CARGO_PROFILE_RELEASE_OPT_LEVEL=$2 CARGO_PROFILE_RELEASE_STRIP=$3 cargo build -q --release --no-default-features --features $1 2>&1 | grep -E '^error' ; cp $CARGO_TARGET_DIR/wasm32-unknown-unknown/release/kernel.wasm $4
