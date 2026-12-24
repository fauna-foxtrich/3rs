# Seven examples on the Mac's GPU: release 8 against r187

2026-12-24. Release 8 is trunk 1204cdfd, r187 is 7e89746. M1 Max, ANGLE Metal, Chrome 159.0.8154.113, muted. The gate's own pixels part, unchanged: it runs on macOS as it is.
Each example was drawn twice with r187 and once with release 8 (threshold 0.02, 0 pixels allowed).

**All 7 are the same.** The two r187 draws agree in every example, so all 7 were judged. Beyond the gate's threshold, release 8's saved pictures equal r187's in every colour value.

| example | on Thor | on the Mac |
|---|---|---|
| webaudio_orientation, webgl_loader_gltf, webgl_loader_gltf_instancing, webgl_loader_gltf_transmission | driver hangs on r187 itself, not compared | same |
| misc_controls_fly, webgl_clipculldistance, webgl_lightprobes_complex | fail in both trees | draw in both trees, same |

- The last three do not fail here, in either tree, so what stops them on Thor is that machine's driver or setup, not three or 3rs. Not looked into further.
- The pictures were looked at (`pixels-mac/release8-sheet.jpg`: r187, release 8, three's reference): each shows its full scene, none is blank. The kernel ran in all 7.
- Against three's shipped references, made on another renderer, 4 of 7 pass at three's own threshold, the same count for r187 and release 8. misc_controls_fly, webaudio_orientation and
  webgl_loader_gltf_transmission miss it by 129 to 181 pixels of 100,000 with r187 too.
- These are the first frames three's screenshot script takes, with a frozen clock; no animation was compared.

Command, in a clone on the Mac with `node_modules`: `GATE_CHROME_FLAGS=--mute-audio node 3rs/gate/run.mjs --full --only pixels --base 7e89746 --organ-base 7e89746 --examples <the seven>`.
Numbers: `pixels-mac/release8-scoreboard.json`.
