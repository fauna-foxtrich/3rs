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
- It uses ten ports starting at `GATE_PORT` (default 8310).
- Chrome: `GATE_CHROME=/path/to/chrome`, else `PUPPETEER_EXECUTABLE_PATH`, else the one puppeteer downloaded,
  else a system Chrome.
- `--only unit,trace` runs a subset. A subset can fail a change; it cannot approve one.
- `--tree <dir>` grades another checkout with this copy of the gate. This is how the maintainer runs trunk's
  gate against a pull request, so that a pull request cannot pass by editing its own grader.

`--quick` is what CI runs on every pull request. It is a real gate (a failure there is a failure), but it
measures neither pixels nor speed, so it cannot approve a merge.

## The scoreboard

The top of `scoreboard.md` is written for someone who has never seen the project:

    tests: +N −0          tests that pass now and did not on base; tests that passed on base and do not now
    speed: geometric mean ×1.NN over K scenes       frame time on base divided by frame time now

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
arguments, contents of typed arrays by hash) is recorded for 6 frames of 7 synthetic scenes and for one frame
of 13 of three's examples, on base, on the working tree, and on the working tree with the stock switch. The
streams must be identical, call for call. If they are, the GPU received the same commands and the pixels are
the same by construction, on any GPU. Base is also traced twice: if base differs from itself in a scene, that
is an error in the harness; if it differs in an example, the example is listed as not deterministic and not
judged. *Your change altered what is sent to the GPU: a different draw order, a matrix that differs in its
last bit, a missing or extra state change. The scoreboard shows the first differing call on both sides.*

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
`INCONCLUSIVE` means the A/A control was itself outside the margin on the scene that looks slower: rerun
on a quiet machine.

**size** — bytes of the kernel `.wasm` embedded in `src/wasm/kernel.wasm.js` and of three's build outputs
(the repository's own rollup config, built in memory), against base. Reported; never a failure.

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

One page holds four separate module graphs of three: base, base a second time, the working tree with
`__3RS.off` (stock path), and the working tree's default path (Rust). For each scene all four build the same
scene and warm up for 60 frames. Then every animation frame runs one frame of each variant, A-B-A-B, with a
different variant first each tick, so whatever else the machine is doing lands on all four alike. A round is
40 ticks and its figure is the median frame; a variant's figure is its best of 6 rounds. A frame is the app's
mutation plus `renderer.render()`, CPU side; the table also gives `mutate`, `updateMatrixWorld`, `shadow` and
`render` separately, and wasm crossings per frame when the tree counts them (`slab.crossings`).

Scenes (from the baseline bench, so the numbers are comparable): `static` and `moving` at 1,000 / 10,000 /
50,000 meshes, `hierarchy`, `multi` (50 materials × 50 geometries, shadows) and `culled` at 10,000.

- speed-up = base frame ÷ Rust frame. The headline is the geometric mean over the scenes.
- `×stock` = stock-switch frame ÷ Rust frame: what the Rust path is worth inside one build.
- **Fails** if on any scene the Rust frame is more than **5%** slower than base (and by more than
  0.05 ms).

- **Inconclusive** (not a pass) if the A/A control, base against itself, is more than 5% apart on any scene.
  A run that cannot tell base from base cannot certify anything: rerun on a quiet machine.

Where the 5% comes from, and what is not yet known. The control was measured on hearth (i3-10100F, RTX 3060,
Chrome 156) on 2026-12-19, but only while other benchmark jobs were running on the same machine (load average
about 8 on 8 threads). In that state, with the per-frame interleaving described above, base differed from
itself by 1.5% or less on 6 of the 9 scenes, and by 5.9%, 7.3%, 7.5% and 12.4% on the other three. (An earlier
design that timed each variant in blocks of 60 frames was far worse under the same load: median 9.7%, worst
28.6%. That is why the variants alternate every frame.) 5% is therefore a provisional margin: above the
1.5% the control shows when it is undisturbed, and below the disturbances that the inconclusive rule exists to
catch. **The noise on a quiet hearth has not been measured.** Do that (`--full --only speed`, read the
`control` column) before trusting the margin, and tighten it if the control allows.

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
