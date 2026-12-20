# Lab notes: organ/shadow

2026-12-19. Edit on hearth (`/home/giblfiz/hearth/3rs-wt/shadow`, cut from organ/cull 793453e), test on the Mac
(`~/3rs/wt-shadow`, Chrome 159, ANGLE Metal, M1 Max).

## Rerun

    # hearth
    PATH=$HOME/.cargo/bin:$PATH sh 3rs/build.sh
    rsync -az --delete --exclude target --exclude node_modules --exclude .git /home/giblfiz/hearth/3rs-wt/shadow/ mac:3rs/wt-shadow/
    # Mac (source ~/3rs/tools/env.sh; cd ~/3rs/wt-shadow)
    PORT=8331 npm run test-unit
    BASE=~/3rs/three-r187 PORT=8332 node 3rs/bench/shadow/diff.mjs [quick]     # GL trace: pristine r187 / off:true / organ
    PORT=8332 node 3rs/bench/shadow/speed.mjs <rounds> [10000,50000]            # real draws (5 rounds at 10k, 3 at 50k)
    NODRAW=1 PORT=8332 node 3rs/bench/shadow/speed.mjs 5                        # renderBufferDirect stubbed

The rsync deletes result files written on the Mac: copy `3rs/bench/shadow/results-*.json` back first.

## Trail

- 17:20 read SEAM.md, cull report, cull.js, cull.rs, stock WebGLShadowMap. Decisions:
  - Run only when cull ran in the same render (`cullTake()` hands over cull's scene cache once). That gives the
    order arena, objs/posGeometry/posMaterial, and geometry spheres already synced at `c.stamp`; no second sync.
  - `info.render.frame ++` sits before projectObject in r187, so objects.update in the shadow pass is a no-op for
    a geometry the main pass already updated. Reusing cull's GSEEN mark with cull's stamp is therefore exact.
  - User hooks: no pre-scan. The JS loop checks each emitted caster; at the first hooked one it reads the path to
    it from the arena (child index = hops over sibling subtrees), then lets stock's recursive renderObject finish
    the traversal from there. Whatever the hook mutates is seen exactly as stock sees it. The rest of that render's
    shadow pass is stock (spheres may have changed under the kernel).
- 17:35 first run on the Mac: unit 1978/4/1; quick trace identical. Stock itself throws on a `null` slot in a
  material array when the shadow type changes (its `scene.traverse` sets needsUpdate on every slot): the scenes use
  a null slot only for PCF without a type flip.
- 17:40 escapes looked high (37%). Counted by reason: all `stale sphere` and all in frame 0, when no geometry has a
  bounding sphere yet and stock computes them lazily. Steady state: skinned / instanced / multi-material / sprites /
  lights only.
- 17:50 full trace: 62 scenarios, 5.83 M GL calls per variant, 0 differences.
- 18:00 speed, real draws. The Mac was busy (load average 15 to 27, other agents' Chrome runs). The shadow pass is
  1.6 µs per caster and nearly all of it is the per-draw submit; the walk is a few percent. Added NODRAW mode to
  measure the part the organ owns.
- 18:35 NODRAW table: 2.1 to 2.8x on the pass when casters are culled or fit in cache; parity at 50k when every
  caster passes. Stock is 220 ns per caster at both sizes, the organ 110 ns at 10k and 205 ns at 50k: my reading
  (not verified) is that at 50k the JS loop is bound by cache misses on each object's modelViewMatrix / matrixWorld,
  which both paths touch.
- 18:45 real draws rerun in two parts (10k: 5 rounds of 24 frames; 50k: 3 rounds of 8). Logs: speed-*.log in the
  bench directory. A 50k / 4 spot run with 5 rounds was killed after 20 minutes (250k draws a frame and gl.finish
  on a busy GPU).
- An rsync --delete from hearth removed the first results-diff.json on the Mac; the full trace was run again
  (same totals) for the file that is committed.
- Mac left muted (checked), no process of mine running, .puppeteer_profile removed from ~/3rs/wt-shadow.
- 21:04 finishing round: merge of cull 5c731fe concluded (97a6575); trunk 8a7f8c0 merged (056c939): lib.rs shadow under feature core, Object3D shadowRegister via _organStock in _bindOrgans; kernel rebuilt
- 21:39 hearth bench (load avg 10-14): NODRAW 10k dir rust 4.64 vs stock 3.88 (0.84x), the one case below stock; profile: worldOf 13% + multiplyMatrices 23%. Kernel now writes modelViewMatrix (mul4, op for op) into an output block; JS copies 16 numbers. Params/output blocks and the column are made on first use (nothing on import).
- 23:31 merged trunk f2254a6 (cull round two + mv): world_sphere_of, geometryAt/materialAt, mv's renderCasters as fallback, mvEpoch resume inside the walk; first a cull-resume decline (too broad: every LOD scene, gate scenario said 'kernel not exercised'), replaced by an mvEpoch decline. Gate --quick PASS at d0b7a3c. Bench chain started (stock/seam/cull/rust/trunk).
- 00:20 seam experiment: seam (slab+matrix only) already loses in the shadow pass (4.88 vs 2.53 ms, 10k dir, no draws); profile: worldOf 21%; probe: fast properties kept, no deopts. Real draws: per-round spread 32-57 ms, 10% unresolvable. Merged trunk 6bfbbd6 (gate2): coverage counter added; bundle FAIL +3,218 B WebGLRenderer app -> declared in 3rs/BUNDLE-CHANGES.md. Report: Finishing round + State.
