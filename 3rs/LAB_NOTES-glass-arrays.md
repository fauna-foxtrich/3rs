# Lab notes: glass and material arrays (fix/glass-arrays, from integ/r11 e1602ff6)

From a real app: Online3DViewer with a building (3,509 objects, 4,397 draws, 354 windows) gained nothing on 3rs.

2026-12-24
- 13:25 Scenes `glass` and `groups` in 3rs/bench/submit (a building of small unique geometries, 20 materials; every tenth object a window / every mesh an array of
  materials). bench/submit runs on the Mac now, and profile.mjs there gives self times of one scene.
- 14:00 src/wasm/programs.js: getProgram keeps, per material and kind of draw, the inputs its last cache key was made from. One list of inputs serves for record and compare.
  Left to three: a customProgramCacheKey or onBeforeCompile.toString of the user's, material.precision (three asks GL each time), an object as a define, node materials.
- 14:28 Mac, ms a frame of render(), stock r188 / e1602ff6 / this: glass:1000 2.96 / 2.64 / 1.61, glass:4000 14.7 / 11.6 / 7.47. Of 6.5 ms in the profile the memo is 0.07, getProgram 0.09:
  nothing left there, so the uniform lists are not kept.
- 14:50 3rs/test/render/programs: every material class times every edit (3,007 cases) and random edits (600 seeds) against pristine r188: 0 differ; 220,000 programs by memo.
  A material's own class marks edited after its first draw (isRawShaderMaterial = false) give another GL stream than stock with and without the memo, on e1602ff6 too: left out of the edits.
- 15:10 Material arrays in the main pass: cull's row of a group names the geometry and carries the group's start and count (62 bytes a row, was 54), the plan clips the
  draw range with them. Before: GEO 0, so every group was three's. kindsFacts gives the plan the materials' facts.
- 16:10 The shadow walk had the same limit: groupDraw took only the later groups of one mesh, so `[ material ]` gained nothing. Now such a mesh continues the run before it and
  starts one (contGroups). It hands over to the walk in the middle of a mesh, with the depth material it has already asked for.
- 16:25 Found on the way, on e1602ff6 too: user code inside the shadow pass that renders (a getter on shadowSide, an index upload) found the depth program's cache behind what was
  uploaded, and it was written over afterwards; two casters at one place then kept the other scene's matrix. The caches are now current before user code runs (beforeUserCode), as in submit.
- 17:00 Mac, ms a frame, stock r188 / e1602ff6 / this: groups:2000 5.46 / 4.63 / 4.08, groups:4000 11.7 / 10.7 / 10.5, groups-shared:4000 5.61 / 4.38 / 3.84, with shadows 9.75 / 8.05 / 7.04.
  Geometries of their own leave little to win: bindVertexArray is a quarter of the frame. The last of the three canvases measures 3 to 5 % slow (25 % at 100 objects): both orders were run.
- 17:40 How often the random tests meet this: 300 first-touch programs drew 155 groups through the organ and hit the memo 5,561 times; with panes.mjs (a quarter of --mix) 3,573 and 16,437.
  random-render has two modes more (ARRAYS): 72,000 group draws in 8 seeds, before 2,200.
- 18:00 Also on e1602ff6: a caster whose matrix holds a NaN has it uploaded again by three at each group's draw ( NaN !== NaN in the uniform cache ); groupDraw uploaded once. Such a mesh is three's now (hasNaN).
- 20:30 Checks of the whole: submit scenes identical in both modes; mutants-arrays (33) and the programs mutants all killed, two of the latter left out as equal in effect; first-touch 8,000 of --mix, half with
  --default: 0 different; random-render 60 seeds in 7 modes and the doors: 0 differ. bench/cull's mutate-kinds has 6 mutants whose text is gone and 4 it misses, the same ones on e1602ff6.
- 18:00 The app itself (3rs/test/wild, o3dv-building, package built from this tree): 1,111 frames, 9,022,501 GL calls as stock; submit 1,663 kernel calls (10 before). Its page JavaScript, on hearth under
  load with the draw calls left out and three rounds in rotated order, stock / release 10 / this: 17.6 / 15.5 / 10.8 ms a frame, this one the fastest in every round. The Mac was not to be used: its figure is still to come.
- 21:30 Seed 3500033089 (integ/r11): the memo commit read `materialProperties.programs` before the cache key, three reads it after. A scene rendered from inside customProgramCacheKey at a material's first
  draw makes that map; the draw around it did not see it and began another, so dispose() released one program of two: the program stayed for good, its vertex array until the geometry's dispose().
  Neither arrays nor glass matter: any material, its first draw only. Fixed case, mutant, and one program in two of panes.mjs now renders from inside customProgramCacheKey / onBeforeCompile.
- 22:40 The new plays found a second: three collects the uv channels in use in a set shared by all materials. A getParameters that user code interrupts leaves its channels to the first material the render
  inside asks for, whose key then has a uv too many; three works that out again at the next draw, the memo kept it. The memo now stands aside while channels are left over, and keeps no key if another program
  was asked for meanwhile. The same holds for a getter of a material's that renders, or throws in the render (play.mjs getter).
- 23:00 glass:4000 slower than release 10 on the Mac (11.88 against 10.65 ms a frame, 1a0fe94a against 2c235675, frames back to back): not the page's JavaScript. The memo answers 800 of 800 in every frame.
  Mac, 160 frames a mode, 3 pages a build in turn, medians: render() with the GPU let finish before each frame 5.8 against 9.8 ms, without the draws 4.8 against 8.6. Back to back the page's process
  uses 7.6 ms of CPU in a frame of 11.9 (release 10: 11.0 of 10.7): it stands still for the rest, inside GL calls. The GPU process needs 10.3 to 10.6 ms a frame for either build, which is the floor of a frame;
  once the page has run ahead of it for some 60 frames it needs 12.7 to 13.1, why is not known. Later in the same pages back to back is 9.6 against 10.4 in render(). Paced by vsync (60 Hz, a5732a's run)
  6.4 to 6.8 against 10.3 to 10.6, no step in 240 frames. The 7.47 of before was with three builds sharing a page, where the GPU process had time to catch up. No change to the code.
