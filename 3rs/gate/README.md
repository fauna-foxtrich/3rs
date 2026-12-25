# The gate

One command decides whether a change to 3rs may merge.

    node 3rs/gate/run.mjs [--quick|--full] [--base <git-ref>]

It writes `3rs/gate/out/scoreboard.json` and `scoreboard.md`, and exits 0 (passes), 1 (must not merge) or
2 (cannot be decided in this mode: see "Changes to the draw stream").

## The merge rule

A change merges when the maintainer's `--full` run, on a machine with a real GPU and using trunk's copy of
the gate, exits 0. That means: no test that passed on base fails, the oracle and the differential scenarios
agree with stock three, the GL call stream is identical to base (or, for a declared draw-stream change, the
pixels are), no file under `test/` changed without a ledger entry, and no tracked scene is slower than base
beyond the noise margin. Nothing else is weighed: not style, not size, not who or what wrote it.

## Running it

You need the repository's dev dependencies (`npm ci`) and Chrome. Nothing in the gate needs a secret or a
network service, apart from the QUnit script three's own test pages load from a CDN.

    node 3rs/gate/run.mjs --quick                  # against the merge-base with trunk; about 2 minutes, no GPU
    node 3rs/gate/run.mjs --quick --base 7e89746   # against any commit (7e89746 is stock r187)
    node 3rs/gate/run.mjs --full                   # adds pixels and speed; needs a real GPU
    node 3rs/gate/run.mjs --help

- The gate grades the working tree, uncommitted changes included, and says so on the scoreboard.
- Base results are cached per commit in `3rs/gate/.cache/` (`--no-cache` to ignore). When the base is needed
  on disk it is checked out as a temporary git worktree there and removed afterwards.
- It uses ten ports starting at `GATE_PORT` (default 8310). Where those ten are not free in a row, give them
  explicitly: `GATE_PORTS=8470,8471,8472,8473,8475,8476,8478,8478,8478,8478` (ports 6 to 9 are used one at a time
  after the trace, so they may repeat).
- `--organ-base <ref>` is what the bundle and coverage checks compare against (default: the merge-base with trunk,
  else `--base`). See "The organ reference" below.
- Chrome: `GATE_CHROME=/path/to/chrome`, else `PUPPETEER_EXECUTABLE_PATH`, else the one puppeteer downloaded,
  else a system Chrome.
- A release step (the base follows another stock release than the head's 3rs/stock.mjs; a base without that file follows r187):
  the test files under `test/`, the unit tests and the GL call streams are compared with the head's stock release (`STOCK_REF`),
  not with the base, since upstream changed all three. The maintainer-only check and every other component still use the base.
- `--only unit,trace` runs a subset. A subset can fail a change; it cannot approve one.
- `--tree <dir>` grades another checkout with this copy of the gate. This is how the maintainer runs trunk's
  gate against a pull request, so that a pull request cannot pass by editing its own grader.

`--quick` is what CI runs on every pull request. It is a real gate (a failure there is a failure), but it
measures neither pixels nor speed, so it cannot approve a merge.

## The scoreboard

The top of `scoreboard.md` is written for someone who has never seen the project:

    tests: +N −0          tests that pass now and did not on base; tests that passed on base and do not now
    speed: geometric mean ×1.NN over K scenes vs pristine stock r187, ×1.MM vs base
                                                    frame time of pristine r187 (and of base) divided by frame time now

followed by which rendering gate applied, the renderer string of the GPU the run used, and one row per
component. A run on a software renderer says so in the same line as the renderer string; it cannot be mistaken
for a GPU run, and it is never authoritative.

## What each failure means

**unit** — three's `test/unit/UnitTests.html` and `UnitTestsAddons.html`, with three's browser flags, run on
the working tree and on base. Fails if a test that passed on base does not pass now (it failed, was skipped,
or is gone). A failure is rerun once; a test that passes the second time is reported as flaky and not counted.
Newly passing tests are the `+N`. The scoreboard names every test. *You changed behaviour that a three.js
test pins down; usually an observable difference in an object your organ now backs.*

**oracle** — replays the 4,985 fixtures in `3rs/oracle/fixtures` (dumped from stock three) against `src/` in
Node, three times: default path, every node forced through wasm (`alwaysWasm`), and the stock switch
(`off`). A case of tolerance class `exact` must be bit-identical. The other classes (`ulp`, `cond`, `f32`,
`ray`: see `3rs/oracle/README.md`) may differ within the class bound, and each such case is listed as drift.
*Your organ changed a number. The scoreboard gives the case id and the first differing path.*

**differential** — runs every `3rs/diff/*.scenario.mjs`. A scenario exports `name` and
`async run( page, env ) → { cases, mismatches, maxAbsDiff }` and is given a puppeteer page that can load
both the stock path and the Rust path (the convention is written out at the top of `lib/diff.mjs`). Fails on
any mismatch, on a thrown error, or on zero cases. *Rust and stock disagree on the scenario's inputs.*

**GL call trace** — the primary rendering check; needs no GPU. Every WebGL call three makes (method,
arguments, contents of typed arrays by hash) is recorded for 6 frames of 12 synthetic scenes and for one frame
of 13 of three's examples, on base, on the working tree, and on the working tree with the stock switch. The
streams must be identical, call for call. If they are, the GPU received the same commands and the pixels are
the same by construction, on any GPU. Base is also traced twice: if base differs from itself in a scene, that
is an error in the harness; if it differs in an example, the example is listed as not deterministic and not
judged. *Your change altered what is sent to the GPU: a different draw order, a matrix that differs in its
last bit, a missing or extra state change. The scoreboard shows the first differing call on both sides.*

The scenes (`pages/scenes.js`): `static`, `moving`, `hierarchy`, `multi`, `culled` (the benchmark scenes),
`transparent`, `churn` (reparenting, add/remove, replaced matrices, overridden methods), `mixed` (sprites, an
instanced mesh, lines, points, a multi-material mesh, an LOD that switches), `unique` (every mesh its own geometry
and material), `lensflare` (three's Lensflare: `renderBufferDirect` from a hook), `reflector` (three's Reflector:
a nested `render` from `onBeforeRender`) and `hooks` (`texture.onUpdate`, an attribute's `onUploadCallback`,
`setDrawRange` and a colour change inside `onBeforeRender`, `onAfterRender`). Addon scenes load the addon from
each variant's own tree.

The recorder (`pages/gl-recorder.js`) records what the GL reads. For WebGL2's `( data, srcOffset, srcLength )`
overloads (`uniform*v`, `uniformMatrix*fv`, `bufferData`, `bufferSubData`, `clearBuffer*v`, `compressedTex*`,
and `texImage*` / `texSubImage*` / `readPixels` with an offset) it records the selected slice in place of the view
and drops the offset and length, so `uniformMatrix4fv( l, false, slab.F32, offset, 16 )` straight from wasm
memory records exactly as stock's `uniformMatrix4fv( l, false, sixteenFloats )`. (`texImage*` and `readPixels` take
no length: their slice runs to the end of the view.) A selftest runs before the scenes on every trace; a
recorder that records the whole view again fails the component with `recorder selftest: …`.

The trace also fails when the kernel did not run. Stock JS stands behind every organ, so a kernel that never loads
draws every scene exactly as stock does. `pages/kernel-calls.js` wraps `WebAssembly.Instance` before three loads and
counts the calls to each organ's exports from outside `src/`, so a build without counters is counted too. `KERNEL_SCENES`
and `KERNEL_EXAMPLES` in `lib/trace.mjs` say what each scene and example must call; with the stock switch on, no organ
may be called. The differential part asks the same of every scenario, the pixel part of the run as a whole (the examples
drawn without a kernel call are listed). *`THE KERNEL DID NOT RUN`: an organ is off, or its module does not load. If the
change moved work from one organ to another on purpose, the table has to change with it.*

**pixel A/B** (`--full`) — three's own screenshot script (`test/e2e/puppeteer.js --make`) renders every
example three screenshots, twice on base and once on the working tree, on this machine's GPU. Base against
base finds the examples that are not deterministic here (not judged). Base against head is compared with
three's comparator at per-pixel threshold 0.02 (three uses 0.1): no pixel may differ, or, for a declared
draw-stream change, at most 0.01% of pixels (three allows 0.1%). three's shipped reference screenshots are
reported as an advisory column only: they were made on another renderer, and unmodified three fails a good
share of them on some GPUs. Refuses to run on a software renderer unless `--allow-software` (advisory).
*The working tree draws something different from base on this machine. Diff images are in `out/pixels/diff/`.*

**deviations** — fails if a file under `test/` differs from base and `3rs/TEST-DEVIATIONS.md` has no line,
added in the same change, containing that file's path. Also fails if the change touches the grader itself
(`3rs/gate/`, `3rs/oracle/`, `3rs/SEAM.md`, the gate workflow) where those exist on base: the gate cannot
approve a change to itself, the maintainer has to. *Add the ledger line with the reason, or leave the test
alone.*

**speed** (`--full`) — see below. *A tracked scene is slower than base by more than the margin.*
`INCONCLUSIVE` means the A/A control (pristine stock against itself, each in its own browser) was outside the
margin on some scene: the run decides nothing. Rerun on a quieter machine.

**size** — bytes of the kernel `.wasm` embedded in `src/wasm/kernel.wasm.js` and of three's build outputs
(the repository's own rollup config, built in memory), against base. Reported; never a failure.

**bundle** — tree-shaking budget (`lib/bundle.mjs`, `lib/bundle-entries.mjs`). Five small apps (`Object3D only`,
`Scene+Mesh+BoxGeometry+camera`, `+Raycaster`, `+AnimationMixer`, `WebGLRenderer app`) are bundled with rollup
(tree-shaking on), minified with terser and gzipped, from the working tree and from the organ reference. This is
the gate's own copy of `3rs/shake-report.mjs`: a change cannot grade itself by editing that script. Fails when an
entry contains an embedded wasm module (`<NAME>_WASM_HEX`) it did not contain at the reference, or is more than
**2,048 B min+gzip** larger. A change that grows a bundle on purpose declares it the way a draw-stream change does,
with a line added to `3rs/BUNDLE-CHANGES.md`:

    Object3D only: +6 KB the seam now carries the render table            (raises that entry's budget to 6 KB)
    +Raycaster: +GEOM raycasting builds its BVH with the geometry module  (allows that module in that entry)
    *: +3 KB ...                                                           (every entry)

or with `--bundle-grows` (for a pull-request label), which excuses every entry and says so on the scoreboard.
*Your change makes a page that does not use your organ ship it anyway: something runs on import (SEAM.md bundle
rules), or a static import reaches a wasm module that should be loaded on first use.*

**coverage** — escape-hatch coverage (`lib/coverage.mjs`, `pages/coverage.js`). An organ may decline any input to
the stock JS path (SEAM.md §6), so a change can pass every equality check by declining the hard cases. Every organ
glue module exports one counter object,

    export const coverage = { handled: 0, declined: 0 };

and increments it where it decides: `handled` for a unit of work its wasm path did, `declined` for one it handed
to three's JS (escape hatch, size floor, unsupported input, out of memory). Plain integer increments; nothing else
reads them. The gate runs its own fixed workload (a scene graph with every kind of barrier, geometry operations,
raycasts, animation with skinning, batched and instanced meshes, shapes and curves, the three loaders, a few
rendered frames with shadows; then, after every other organ is read, a scene of 400 meshes sharing four materials
rendered static, moving and shadowed, read for submit only) on the working tree and on the organ reference, then reads `coverage` from every
`src/wasm/<organ>.js` and `examples/jsm/wasm/<organ>.js` (`slab.js` is reported as `matrix`). Fails when an organ's
handled share drops by more than **3 points**, when an organ that counted at the reference no longer exports a
counter or is no longer reached, or when the workload throws where it did not. An organ without a counter at the
reference is reported, not judged. The units, per organ: matrix, a node visited by an update pass (the kernel's
traversal positions are handled; a slab-backed node three's own code drives is declined, counted in Object3D.js);
raycast, a `Mesh` raycast; geom, a whole-attribute or whole-geometry operation; anim, a skeleton update, a
skinned-bounds computation, a track evaluation, a binding applied; batched, a draw-list update, bounds or
candidate search; shape, a call through a door (earcut, shape / extrude / tube buffers, curve sampling) including
the size checks in front of it; parse, a `parse()` of the STL, PLY or OBJ loader; submit, a draw item of a main-pass
render list (handled: drawn as a planned FAST continuation).
*Your change does less of the workload in wasm than the reference did.*

*Adding a counter to an organ (cull, mv, shadow, submit):* export the object above from the organ's glue module,
pick one unit (a draw, an object culled, a list sorted), and count it once at the point where the wasm path is
taken or refused, including the cheap checks in front of it. Count nothing when the organ is switched off by
`__3RS.off`, if that is easy; it is never measured that way. Say in the module's header what the unit is. The gate
finds the module by its path; the first change that adds a counter is reported, the ones after it are judged.

**anim-stock** — the animation organs against the stock release itself (`lib/anim-stock.mjs`, which runs
`3rs/test/anim/stock-diff.mjs` in Node; about 10 s): random mixers, endings, uncaching, refused bindings, skinned bounds,
additive clips. The release is the graded tree's (`3rs/stock.mjs`, else r187) or `--stock`. Fails on any difference, and when
the kernel's share of the work in the random mixers falls more than 3 points below what is written in that file (`SHARES`):
work handed to JS by mistake gives the right numbers, only slowly. *If a change hands work to JS on purpose, change
`SHARES` with it and say why.* By hand: `node 3rs/test/anim/stock-diff.mjs [seeds] [first seed] [--tree DIR] [--stock REF]`.

**footprint** — how many functions one `render()` of a small scene enters (`lib/footprint.mjs`, which runs
`3rs/test/footprint/run.mjs` in Chrome with V8's exact call counts; about 5 s): empty, one quad, 5 meshes, 60 varied objects, 50
meshes with 4 quads. Real apps draw many such scenes, and there the cost follows this number. Fails when a scene is over its limit
(`LIMITS`, the count when it was set). *A change that brings a scene below its limit lowers it; one that must raise it says why
beside it.* By hand: `node 3rs/test/footprint/run.mjs`; `LIST=quad` names the functions that stock does not have.

**churn** — burst churn (`lib/churn.mjs`, `pages/churn.js`), on the working tree alone. Wasm memory never shrinks,
and slots and arena blocks come back only through FinalizationRegistry callbacks. 56 bursts of 12,000 meshes,
2,000 groups, 2,000 geometries and 1,000 materials (8 with forced collections, the rest left to V8), rendering and
running every organ in between (raycast with a BVH rebuild, normals, two animation tables, a skeleton rebuilt,
extrude and shape, curve sampling, a BatchedMesh, an InstancedMesh), half the geometries disposed by hand. Each
burst lives in a function of its own, so nothing of it is reachable from the page once it is dropped. A forced
collection is *settled*: `gc()` until the live arena bytes, free slots and slots handed out are the same twice in
a row (finalizer callbacks run in tasks after the collection, and one freed block can release another owner).
After every burst: survivors made before the churn (a matrix chain, raycasts on a large mesh, an animation mixer, a
skeleton, instanced bounds, 64 `slab.mallocFor` canary blocks) must give the same results; every live burst mesh's
slab-backed position must equal the tag written into it, and no two live objects may share a slot (the signature
of a double free or a late finalizer that recycled a slot still in use); 64 new objects (most in recycled slots)
must start as stock's do; no typed array a survivor holds may be detached. Fails also if, with forced collections
after 3 warm-up bursts, the slots ever handed out grow by more than 5% of a burst's, or the heap's high water grows
past a bound read from the slab's own layout (`heapBound`: the object slot blocks those 5% would add, one block of
every resource space, 256 KB of arena); or if, after a last settled collection (measured as the forced cycles are, the renderer alive), more than 256
slots or 256 KB of arena are still live beyond what was live after warm-up (a leak), or disposing the renderer
leaves more live than before. The slab memory itself is reported, not graded:
it grows in quarter steps whenever the heap passes it, so a step depends on where warm-up left the heap (render
seam S1 failed the old 10% memory check on 175 KB of new resource-space blocks, no leak). About 8 s. Measured
(3rs/reports/robust.md): 32 of 32 runs pass with the final live arena and slots the same to the byte in all 32;
a mutant that never frees batched blocks and one that loses 1 slot in 64 both fail.
With V8 collecting on its own the high water follows V8's major-collection interval, which a page cannot steer.
That is reported, not graded, and the slab never gives it back (see the report gate2.md).
*Your change leaks slots or blocks, frees something twice, or lets a finalizer reach a slot or block that has been
handed to someone else.*

## The organ reference

`--base 7e89746` (stock r187) has no organs: it cannot say how large 3rs's bundles were or how much an organ
handled. The bundle and coverage checks therefore compare against the change's merge-base with trunk (`trunk`,
else `origin/trunk`), or `--organ-base <ref>`, or, when neither exists, `--base`. In CI `--base` is the pull
request's base commit on trunk, so the two agree; the maintainer's `--base 7e89746` run gets 3rs-against-3rs for
these two checks and stock-against-3rs for the rest. The scoreboard names the reference it used. Results for a
clean reference commit are cached like the base's.

## Changes to the draw stream

Most organs move CPU work and must not change a single GL call. A change that alters the call sequence on
purpose (batching, reordering, dropping redundant state changes) cannot pass trace equality. It declares
itself, either by adding a line to `3rs/DRAW-STREAM-CHANGES.md` (what changes, and why) or by running the
gate with `--changes-draw-stream` (CI passes that flag when the pull request carries the label
`changes-draw-stream`). Then:

- the trace difference is shown on the scoreboard as `DIFFERS (declared)` rather than failed;
- the stock switch must still produce base's exact call stream;
- the rendering gate becomes the pixel A/B on a real GPU, with the 0.01% tolerance above;
- `--quick` exits 2: it cannot decide such a change.

The scoreboard's third line always says which of the two rendering gates applied and why.

## Speed

Every build runs in its **own browser** (its own renderer and GPU process), one page each, holding that build's
module graph and nothing else:

- `stock`: pristine three r187 (`7e89746`, or `--stock <ref>`), served straight from the commit. Every `×stock` is
  against this.
- `control`: the same pristine build again, in a third browser: the A/A noise check.
- `base`: the change's base on trunk (`--base`; when `--base` is stock itself, the merge-base with trunk). This is
  what a pull request is judged on. Left out when it is stock, or the candidate's own clean commit.
- `rust`: the working tree, default path.

The tree's own stock switch (`__3RS.off`) is never the reference. Until 2026-12-20 the gate put base, base again,
the switched-off tree and the Rust path in one page, and its `×stock` column was the switched-off tree. That path
shares every function with the Rust path, whose slab-backed objects make the inline caches polymorphic, and it
measured **35% slower than pristine r187** (`3rs/reports/whole-frame-2026-12-20.md`, "Method"), so `×stock` was
inflated. (The old `×base` with `--base 7e89746` was pristine, in its own module graph but in the same page.) The audit of the
organ reports is `3rs/reports/speed-audit-2026-12-20.md`.

For each scene every build builds the same scene and warms up for 60 frames. Then each tick runs one frame of
every build, one browser at a time (Node drives the pages; each waits for its own animation frame), in an order
that rotates every tick. A round is 40 ticks; a build's frame figure is the median of its best of 6 rounds. A frame
is the app's mutation plus `renderer.render()`, CPU side; the table also gives `mutate`, `updateMatrixWorld`,
`shadow` and `render` separately, and wasm crossings per frame when the tree counts them (`slab.crossings`).

Scenes (from the baseline bench, so the numbers are comparable): `static` and `moving` at 1,000 / 10,000 /
50,000 meshes, `hierarchy`, `multi` (50 materials × 50 geometries, shadows) and `culled` at 10,000.

- **Ratios are paired.** `×stock` is the median, over every recorded tick, of stock's frame ÷ Rust's frame in that
  tick; `×base` and the control likewise. The two frames of a pair ran back to back, so load that comes and goes
  cancels in each pair. The headline is the geometric mean of `×stock`; `×base` is given beside it.
- **Fails** if on any scene the Rust frame is more than **5%** (and 0.05 ms) slower than base, or than stock when
  there is no base. Slower than pristine stock while base is too is printed on the
  scoreboard and in the summary, but not judged: it is trunk's state, not the change's.
- **Inconclusive** if the A/A control, stock against stock, is more than 5% apart on any scene. Then the run
  decides nothing, pass or fail: a run that cannot tell stock from stock cannot certify anything. Rerun on a quieter
  machine. (One scene's quiet control does not vouch for another scene: with each build in its own process the
  noise is not shared between pairs. On a loaded hearth, base against a code-identical Rust tree came out 6%
  "slower" on a scene whose own control was within 3.4%.)
- On Linux every build's renderer processes are pinned to one logical CPU (the last; `GATE_SPEED_CPU=<n>` to choose,
  `-1` to turn it off). The builds run one at a time, so they lose nothing by sharing it, and they get the same
  core. After its timed frame each build waits, untimed, for its GPU process to finish (a 1×1 `readPixels`), so one
  build's GPU work never overlaps the next build's timed frame.

Where the 5% comes from, and what is not yet known. Separate processes are noisier than one page, and each step
above answers a bias measured on hearth (i3-10100F, RTX 3060, Chrome 156) on 2026-12-20, every run with other
agents' benchmarks on the machine (load average 3 to 19 on 8 threads). "Control" is stock against stock, "identical"
is base against a Rust tree with the same `src/` (both should be 1.00):

| design | load | control, worst of 9 scenes | identical trees |
|---|---|---|---|
| unpaired best-of-rounds, rotating order (2 scenes) | 6 | 11.6% | up to 9% apart |
| paired ratios, rotating order (two runs) | 5 to 19 | 9.9%; 23% | 0.93 to 1.03 |
| paired, random order, GPU wait | 4 to 9 | 15.3% (the control slower on all 9) | 0.93 to 0.99 |
| the same, renderers pinned to one CPU (5 scenes) | 8 to 10 | 6.0% (others 1.2 to 4.7%) | 0.91 to 1.03 |

None of these runs could certify anything, and the gate said so (INCONCLUSIVE every time but the first, which
predates the rule). What they show: with every build in its own process, a loaded machine gives each process a
bias of several percent that pairing does not cancel, because it is a property of where the process runs, not of
when. Pinning removes most of it. 5% stays the margin: it is what a pinned control reaches under load, and small
enough to catch the regressions the gate exists for. **The noise on a quiet hearth has still not been measured;**
every run above shared the machine. Do that (`--full --only speed`, read the `control` and `×base` columns, which
should both be 1.00 when base is the tree's own commit) and tighten the margin if the control allows.

## Real GPU

Headless Chrome on Linux falls back to SwiftShader silently. On hearth (RTX 3060, Chrome 156) what works is
three's own launch flags plus `VK_DRIVER_FILES=/usr/share/vulkan/icd.d/nvidia_icd.json`; with the variable
unset, the same flags give SwiftShader. `chrome-gpu.sh` is a launcher that sets it, so three's scripts (which
hard-set that variable to a lavapipe path) run unmodified on the GPU. The gate finds the NVIDIA ICD on its
own; for another vendor set `GATE_VK_ICD=/path/to/icd.json`. The gate never trusts the flags: before pixels
or speed it asks a page for `UNMASKED_RENDERER_WEBGL`, prints it on the scoreboard, and refuses to call a
software renderer a GPU. On hearth it reads
`ANGLE (NVIDIA, Vulkan 1.4.329 (NVIDIA NVIDIA GeForce RTX 3060 (0x00002504)), NVIDIA)`.

## Layout

    run.mjs               the command
    lib/common.mjs        git, cache, static server, browser launch and clean-up
    lib/unit.mjs  oracle.mjs  diff.mjs  trace.mjs  pixels.mjs  deviations.mjs  speed.mjs  size.mjs
    lib/declare.mjs       the changes-draw-stream declaration
    lib/bundle.mjs  bundle-worker.mjs  bundle-entries.mjs    tree-shaking budget
    lib/coverage.mjs  churn.mjs                               escape-hatch coverage, burst churn (pages/coverage.js, churn.js, organ.html)
    lib/scoreboard.mjs    scoreboard.json -> scoreboard.md
    pages/                gl-recorder.js (the WebGL call recorder), scenes.js, harness.js, trace.html, speed.html
    chrome-gpu.sh         Chrome launcher for the real GPU
    out/  .cache/         results and cached base results (not committed)

## Known limits

- The pixel A/B compares against base. When base is not stock r187, "same as base" is one step in a chain;
  run with `--base 7e89746` to compare against stock directly.
- The trace covers the main-thread WebGL contexts of the scenes and examples listed in `lib/trace.mjs`. It does
  not cover WebGPU, workers, or examples outside the list (`--trace-examples a,b` to choose others).
- Unit tests run with three's own flags. On a machine without the lavapipe Vulkan driver three's
  GPU-dependent unit tests skip themselves, on base and head alike.
- The kernel `.wasm` is taken as committed. The gate does not yet rebuild it from `3rs/kernel` to check that
  the committed binary matches its source.
