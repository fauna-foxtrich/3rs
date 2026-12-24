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
