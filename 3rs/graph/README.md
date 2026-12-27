# The code graph

A tool for whoever ports a piece of three.js to Rust: who reads and writes a field, who calls a function, what a function touches, and
how JavaScript and the kernel are connected, each answer with file, line, function and source line. It reads the working tree at every
run (3 to 7 seconds) and stores nothing, so it is never out of date. It needs node and this repo's `node_modules`, nothing else. It is no test and
no part of the gate.

    node 3rs/graph/graph.mjs fields  Object3D.matrixWorld            # who reads it, writes it, writes into it. --both: also in stock three
    node 3rs/graph/graph.mjs callers NodeManager.updateForRender     # every call that leads, or may lead, to it. --depth 3: their callers too
    node 3rs/graph/graph.mjs touch   Renderer._renderObjectDirect --depth 2   # the list to have before a port
    node 3rs/graph/graph.mjs kernel  cull_run                        # the JavaScript that calls it, through what, and the Rust it reaches
    node 3rs/graph/graph.mjs kernel  sort_rows                       # an inner Rust function: which exports lead to it. No name: every export
    node 3rs/graph/graph.mjs reach   WebGLRenderer.render            # the kernel exports it can lead to, with the path to each
    node 3rs/graph/graph.mjs imports src/Three.WebGPU.js             # what an entry pulls in. --by: who imports it. --to submit.js: why

`--json` gives the same as data, `--all` shortens nothing, `--stock` asks the pristine release, `--also examples/jsm/loaders` adds code
outside `src`, `--in renderers/common` keeps results from there. A function is `Class.method`, `outer.inner`, a bare name, or `file.js#name`.

## How sure an answer is

- `typed`: TypeScript's compiler, reading three's JSDoc, says whose method or field it is. As good as the comments are.
- `override`: a subclass has its own version, and the call may run that one (`backend.draw` is three functions).
- `kernel`: the object the export is called on was followed back to a WebAssembly instance; the steps are shown. The exports are read from
  the built modules, not from the source.
- `maybe`, `by name`, `type unknown`: only the name matches. Candidates, to be checked in the source.
- `UNRESOLVED`: it knows that it does not know. Read these lines first: they are where a port goes wrong.

About a fifth of the method calls in `src/renderers/common` have no known receiver type, about three in ten in the rest of `src` (more in `src/wasm`), and two thirds in
`src/nodes`, where most calls are TSL chains. WebGLRenderer's inner functions have few type comments: expect `maybe` there.

## Reading `touch`

Take the sections in this order. *USER CODE*: the kernel cannot run it, so it is where a port is cut in two or declines. *UNRESOLVED*.
*CALLS* with `or` and `replaced at`: every variant is part of the job. *WRITES* and *WRITES INTO*: the results to reproduce, in order of line.
*READS*: what has to be in linear memory. Tried on two WebGPU functions: `NodeManager.updateForRender` is twelve
lines of its own, and `--depth 3` shows what they hide: `node.update()` has 18 versions in the tree and `Node.onUpdate` puts a callback in its
place, `node.updateReference()` has ten and the same door. So the loop is not a port by itself; the kernel needs the nodes sorted by kind first. For
`Renderer._renderObjectDirect` it gives the twelve calls, both backends' `draw`, and the three fields written on the RenderObject; it does not
say which `if` guards what, or how often a branch is taken. It is a checklist, not an explanation: the function still has to be read.

## What it cannot see

- **Values in wasm memory.** `U8[ p + R_CF ]` is listed as a memory access, not as `visible`. What a slot holds is in the header comment of its
  glue module and in the Rust struct. So `fields visible` misses the kernel's reads; follow the accessor it names, then `kernel`.
- **Computed names.** `object[ key ]` is counted (`--all` lists every one) but not tied to a field.
- **Aliases** are followed through local variables, destructuring, and functions a value is handed to. Not through fields, arrays, closures
  or return values: those are the UNRESOLVED lines of `fields`.
- **Order, conditions, frequency.** It says that a line can run, not when or whether.
- **Patches from outside**: user code that replaces a method, `Object.assign`, prototypes changed at run time. `replaced at` covers assignments
  in the tree only.
- **Rust** is read with a small tokenizer: methods are matched by name (`maybe`), closures and macros count as part of the function around them.
- **Tree-shaking.** `imports` is what modules ask for, before a bundler; `3rs/shake-report.mjs` measures what is left.

`node --test 3rs/graph/graph.test.mjs` checks it (20 s): a path from `WebGLRenderer.render` into the kernel, same-name decoys, aliases, and that
no site of six fields is missing against a plain text search. Why TypeScript and not Tree-sitter: a syntax tree alone matches `update` with 54 functions; the compiler was in
`node_modules` already, and knows which one. `js.mjs` is the JavaScript half, `rust.mjs` the Rust half, `graph.mjs` the questions.
