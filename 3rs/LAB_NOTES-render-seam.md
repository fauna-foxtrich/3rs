# LAB NOTES: render-seam (design task)

2026-12-19 22:30  Read SEAM.md, README, CONTRIBUTING, slab.js, lib.rs, cull.js header; reports submit-spike, cull,
                  mv, shadow; r187 WebGLRenderer (render, renderObjects, renderObject, renderBufferDirect, setProgram),
                  WebGLRenderLists, WebGLObjects, WebGLBindingStates, WebGLShadowMap (getDepthMaterial, renderObject),
                  WebGLUniforms (setValueM4, V1i, T1), WebGLState.setMaterial, WebGLTextures.setTexture2D,
                  WebGLEnvironments.get.
22:45  Finding: gate's gl-recorder.js serialises a typed-array argument as its whole view (line 28). Uploading from
       wasm memory with (data, srcOffset, srcLength) would hash all of memory and differ from stock. Needs a
       maintainer change before any submit PR (stage S0). By reading; not run.
22:48  Finding: every user-code site inside a draw has a function top to hook (createBuffer, updateBuffer,
       uploadTexture, uploadCubeTexture, getProgram, onFirstUse); mv's in-body lines can move there.
22:50  Finding: WebGLEnvironments.get can convert (GL work, nested render) on first call or when a render target's
       pmremVersion moves; idempotent within a run without user code. Part of the continuation lemma.
22:51  Measured per-render JS sync cost (node 22, scratch syncbench.mjs): materials 47/145/197 ns each, geometries
       49/182/277 ns each at 1k/10k/50k distinct. Rerun from the repo copy at 10k: 136 / 163 ns.
23:10  Wrote 3rs/RENDER-SEAM.md. Docs and one bench script only; no build, no gate run (nothing executable in the tree
       changed).
