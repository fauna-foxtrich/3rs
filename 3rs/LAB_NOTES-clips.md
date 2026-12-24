# Lab notes: organ clips (branch port/clips, off trunk cce2c49)

- 16:15 read the brief, SEAM, anim organ. Trunk covers Skeleton.update, skinned bounds, the mixer. Everything in scope is stock JS.
- 16:20 profiled stock in Node on hearth; wrote clips.rs (in the anim module) and clips.js.
- 16:23 first A/B (hearth, `--min`): trim, sortedArray, calculateInverses slower in Rust at every size (1.35 to 4 times). Taken out.
- 16:26 mixer bookkeeping: 157 ns per action; only moving its fields into and out of wasm memory: 187 ns. Declined.
- 16:29 differential: found multiplyQuaternionsFlat( values, .., reference, .., values ) has the reference on the LEFT; fixed.
- 16:31 `object.position` redefined + updateMatrix differs on trunk already (anim-patch.md): scenario looks before any matrix pass.
- 16:32 stock's optimize and interpolants never return on a fractional value size: scenario skips those calls.
- 16:33 16 seeds bit-exact in Node.
