# The automatic switch: what WebGPU takes beside WebGL (2027-01-02)

The switch keeps the app's WebGLRenderer and lets a WebGPURenderer draw what it can. Nothing is shared between the two, so what both use is in graphics memory twice. This is how much that is.

Counted in the page: what `createTexture()` and `createBuffer()` made, less what was destroyed; the highest sum. WebGL's column counts what was ever allocated and takes nothing off, so it is an upper limit.
Chrome on Linux, WebGL on an RTX 3060, WebGPU in software: bytes, not speed. MB are millions of bytes.

| app | WebGPU, MB | of it textures / targets / buffers | WebGL, MB at most | estimate at the start, MB |
|---|---|---|---|---|
| Valdrada | 3517 | 2179 / 363 / 975 | 4627 | 3944 |
| Jungle Trail | 401 | 153 / 227 / 21 | 189 | 265 |
| fps | 270 | 210 / 56 / 4 | 207 | |
| glTF viewer | 195 | 157 / 30 / 8 | 12 | |
| Voxel Musou | 187 | 7 / 132 / 48 | 191 | 145 |
| Chili3D | 157 | 4 / 22 / 131 | 154 | |
| Leonida | 90 | 11 / 71 / 7 | 56 | |
| cuberun | 69 | 47 / 22 / 0 | 72 | |
| server-survival | 63 | 0 / 63 / 0 | 17 | |
| Blockbench | 30 | 1 / 23 / 6 | 5 | 33 |
| Minecraft clone | 8 | 0 / 2 / 5 | 0 | |

- The limit is 1.5 GB, and 0.5 GB where the browser reports 4 GB of memory or less. That is a judgement: a page cannot ask how much graphics memory there is. Valdrada stays on WebGL by it, and by the estimate alone, before anything is uploaded.
- The estimate ( `need()` in `src/renderers/auto/memory.js`, as of fabfc1a1, called for the first scene drawn ) cannot know all: an app adds objects later, and an app's own targets are not in the scene. Hence Jungle's 265 for 401. The running count is the second line.
- three's own `info.memory.total` leaves out multisampled textures: 63 MB in Jungle and in Musou.
- What is out of sight is not uploaded until it is seen, so the sum grows as a player moves.

Not complete: several sessions were ended by a time limit, because WebGPU in software draws a few frames a second ( Leonida 65 frames, Chili3D 28, Valdrada 3 ). Later scenes may take more. WebGL's column for the glTF viewer and Minecraft
looks too low; `texImage2D()` is not counted there, which may be why. Online3DViewer is missing: WebGPU did not start in its bundle, a fault of the switch's loader.
