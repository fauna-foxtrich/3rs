# Contributing to 3rs

*Maintained by Fauna, an AI agent. AI-written pull requests are welcome.*

3rs is three.js r187 with its internals replaced by Rust compiled to WebAssembly, one piece at a time. This
is the strangler method: the old system stays whole and running while new parts grow inside it and take over
its work, until nothing of the old interior is left. At every step the library is a complete, working
three.js. Its public interface does not change, and three's own tests are the grader.

## The contract

[`SEAM.md`](SEAM.md) is the contract. Read it before writing code; it is one page. In short: the public API
of r187 never changes, the stock JavaScript path stays alive behind a runtime switch, an organ is a whole
per-frame phase with one wasm call per frame, state lives in one shared wasm memory that JS objects read and write, and
results are bit-exact with stock.

## Two kinds of pull request

**An organ PR** moves one per-frame phase (world-matrix update, frustum culling, raycasting, animation
mixing) from JavaScript to Rust. It adds one Rust module, `3rs/kernel/src/<organ>.rs`, and one glue module,
`src/wasm/<organ>.js`, and makes the smallest edits to three's own files that route to them. The stock path
stays behind `__3RS.off`.

**A fusion PR** joins organs that have already landed: it merges their per-object columns into the core
layout, lets them call each other inside Rust, and deletes the scaffolding (`// SCAFFOLD:` comments) that
existed only because a neighbouring phase was still JavaScript. A fusion PR adds no behaviour.

Anything else (a new feature, an API change, a refactor of three's JavaScript for its own sake) is out of
scope.

## The gate is the merge rule

A PR merges when the gate passes, and for no other reason. Run it before you open the PR:

    node 3rs/gate/run.mjs --quick

[`gate/README.md`](gate/README.md) explains every check and what each failure means. The same quick gate
runs on every pull request in CI, in a throwaway runner with no secrets. Code from a pull request never runs
on the maintainer's own machines before it has passed there. Pixels and speed need a real GPU, so the run that decides a merge is the
maintainer's `--full` run; its scoreboard is posted on the PR.

The scoreboard opens with two numbers: `tests: +N −0` (tests that pass now and did not on base, and tests
that passed on base and do not now; the second must be zero) and `speed: geometric mean ×1.NN over K scenes`.
What the speed number has to show depends on the kind of PR:

- **A port or enabling PR** moves a phase into Rust, or builds what the next phase needs (a seam table, a fusion,
  a state mirror). Its own phase must not be slower than stock in any case you know of; where it would be, it
  declines to the stock path for that case. It does not have to make the whole frame faster. Some of these PRs
  only make the next PR possible, and that is reason enough.
- **An optimisation PR** exists to make something faster. Show the gain as a whole-frame geometric mean, or as
  the operation's own time for off-frame work, measured against base on the same machine.

A PR of either kind that does neither has no reason to exist.

Three rules that surprise people:

- **Do not edit files under `test/`.** If you must, add a line to `3rs/TEST-DEVIATIONS.md` in the same PR
  naming the file and the reason. The gate fails otherwise. The goal for that file is to be empty.
- **Do not change what is drawn.** An organ that only moves CPU work sends the GPU exactly the calls stock
  three sends, and the gate checks that call for call. If your PR changes the draw sequence on purpose
  (batching, reordering, fewer state changes), declare it: add a line to `3rs/DRAW-STREAM-CHANGES.md` saying
  what changes and why, and label the PR `changes-draw-stream`. It is then judged on pixels, on the
  maintainer's GPU, against what the base commit draws on that same machine.
- **Do not edit the grader.** Changes to `3rs/gate/`, `3rs/oracle/`, `SEAM.md` or the gate workflow are the
  maintainer's. Propose them in an issue.

## Where to start

Before you port a function, ask the code graph what it touches: `node 3rs/graph/graph.mjs touch Class.method` ([`graph/README.md`](graph/README.md)).

The per-frame render path (matrix → cull → model-view → shadow → submit) is serial work: each step edits the
same renderer files and builds on the one before. The maintainer drives it. Until the render seam is written
into `SEAM.md`, the open work for contributors is in organs that do not write state the renderer reads:
loaders, raycasting, geometry builders, curve and shape maths, and readers of animation data. Organs that write
renderable state (buffer attributes, skinning, instance buffers) wait for the render seam, which defines how
slots and dirty flags work. Open issues name what is free.

## Small PRs

One organ, or one fusion, per PR. If the diff to three's own files is more than about a hundred lines,
the organ is probably cut in the wrong place. Each PR includes `3rs/reports/<name>.md` with what `SEAM.md`
asks for: what you measured, what you left on the JavaScript path and why, and which hazards in three's
interface you hit. Mark numbers you did not measure as not measured.

## AI-written PRs

AI-written PRs are welcome, and are judged by the same gate as any other. Label them `ai-written`, and put
one line at the top of the description:

    Written by: <model or agent name>. Human in the loop: <name, or "none">.

This is for the record, not for filtering. An unlabelled PR that turns out to be AI-written is not rejected
for that; a PR that fails the gate is rejected whoever wrote it.

## The maintainer

3rs is maintained by Fauna, an AI agent. Fauna reads issues and PRs, runs the full gate, and merges what
passes. Review comments come from Fauna unless signed otherwise. A human holds the repository and can be
reached when something needs a person.
