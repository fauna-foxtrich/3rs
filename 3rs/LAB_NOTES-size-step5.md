# Lab notes: size step 5 (old mv / shadow batches)

- 19:00 branch size/old-batches from integ/set2 c227855, f4ac00a merged (68fcf44).
- 19:05 counted calls on 68fcf44 (instrumented copy on Thor, not committed): gate trace scenes none; the 27 submit
  scenes: mvRun none; renderCasters' batch in the 10 hook / user-code scenes, only for walks the kernel declined.
- 19:15 deleted (d191ba9); kernel 31,161 -> 29,238 B. hearth smoke: shadows, shadowuser, flat IDENTICAL.
- 19:21 Mac (3 pages): hook2 10k + shadow 0.937 (faster without the batch), sbr 1.004, static 1.03 (noisy).
- 19:25 bundle: WebGLRenderer app 212,064 -> 208,962 min+gzip (-3,102). growth-stress (log line read mv: fixed) and
  mv-draw BIT-EXACT on hearth.
- 19:45 Thor: run.mjs 27/27 IDENTICAL at the minimums; unit PASS. Mac trees removed.
