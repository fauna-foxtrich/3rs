# A private field reserved in Material's constructor (4fe407cb): Chrome and Safari

2026-12-24, 15:28 to 16:47 UTC. M1 Max. "before" is trunk 97e4f30 (release 9), "after" fix/browsers 4fe407cb, "stock" three r188 (ec2c9f81).
Chrome 159.0.8154.113 (muted, a browser process a page), Safari 26.4. The rules were written before the runs: `r188-data/4fe407cb-plan.txt`.

## Safari against stock r188

One number each: geometric mean of the ratio within one tab, 25 tabs (static) and 26 (unique), 95 % bootstrap over tabs.

| after / stock | main thread | main thread, engine settled | with the picture waited for | single tabs, main thread |
|---|---|---|---|---|
| static:10000 | **0.57** [0.556-0.587] | 0.60 [0.576-0.613] | 0.80 [0.784-0.821] | 0.49-0.62 |
| unique:10000 | **0.91** [0.896-0.931] | 0.88 [0.854-0.898] | 0.94 [0.924-0.955] | 0.86-1.01 |

| before / stock | | | | |
|---|---|---|---|---|
| static:10000 | 0.57 [0.549-0.583] | 0.59 | 0.80 | 0.47-0.63 |
| unique:10000 | **1.51** [1.489-1.529] | 1.48 | 1.36 | 1.43-1.63 |

- **The fix holds:** unique materials went from 1.51 of stock to 0.91; after / before 0.606 [0.599-0.613]. Nothing is slower than stock any more. Static is unchanged (1.009 [0.996-1.024]).
- **unique is 0.91, not 0.78 to 0.89.** Those two runs lay on the good side; over 26 tabs the gain on stock is 9 %.
- **Where static's range comes from: stock, not us.** Our static page takes 4.2 to 4.5 ms in every tab. Stock takes 7.2 to 7.4, but 8.8 to 9.0 when its page follows a `unique` page in the same tab,
  also five seconds later. A page opened by itself does not have that. The tabs where static came first give **0.59** [0.578-0.601] for static and 0.90 [0.878-0.917] for unique (13 tabs; looked at afterwards,
  not in the plan): for a public number 0.59 is the fairer one. 3rs/test/browsers/run.mjs plays static after unique in every round but the first.
- "Main thread" is frames 61 to 120, as in 3rs/test/browsers/speed.html; "settled" the same after 5 s or 1,000 frames more. Main thread ms: static 4.30 against 7.32, unique 27.6 against 30.6 (before: 45.6).

## Chrome, before and after

24 pages a side, frame:

| scene | before ms | after ms | after / before |
|---|---:|---:|---|
| unique:10000 | 24.385 | 23.927 | 0.981 [0.975-0.998] |
| unique-moving:10000 | 24.079 | 24.049 | 0.999 [0.982-1.012] |
| static:10000 | 3.533 | 3.525 | 0.998 [0.963-1.019] |
| mixed:10000 | 5.938 | 5.940 | 1.000 [0.995-1.006] |

Nothing slower; unique leans 1 to 2 % faster (24 pairs, z -2.5).

## Chrome, 100,000 materials constructed

12 pages each. "First" is the first 100,000 of a page, "later" the median of five more.

| | stock | before | after | after / before | after / stock |
|---|---:|---:|---:|---|---|
| MeshStandardMaterial, first, ms | 61.4 | 60.4 | 61.3 | 1.011 [0.989-1.032] | 1.000 [0.984-1.020] |
| MeshStandardMaterial, later, ms | 54.3 | 44.8 | 48.8 | **1.107** [1.094-1.122] | 0.901 [0.871-0.927] |
| MeshBasicMaterial, first, ms | 53.1 | 53.7 | 53.1 | 0.982 [0.954-1.003] | 0.999 [0.979-1.016] |
| MeshBasicMaterial, later, ms | 38.3 | 38.2 | 37.9 | 0.986 [0.975-0.996] | 0.985 [0.977-0.994] |
| MeshStandardMaterial, heap, bytes each | 705 | 701 | 705 | +4 | 0 |
| MeshBasicMaterial, heap, bytes each | 537 | 537 | 537 | 0 | 0 |

By the rule one thing is dearer: a MeshStandardMaterial made when the code is hot costs 40 ns more than before, 4 ms in 100,000, and is still 10 % cheaper than stock's. The heap is stock's. Measured before
any material was drawn: a drawn one also gets its note.

## Conditions

Quiet pages only (Spotlight below 20 % CPU, load below 8). In Safari a busy page leaves out its scene in that tab: 7 of 58; with them the numbers are the same to 0.01. The plan said 16 tabs, more until every
interval is within 5 %; it was run to 25 so that both scenes had 24. Safari was opened with `open -a Safari`, no setting changed, every tab closed itself.
New in `3rs/bench-fresh`: `safari.mjs` and `safari.html`, `construct.mjs`, `ratio.mjs`. Rows: `r188-data/4fe407cb-{safari,chrome,construct}.jsonl` (safari with the busy ones).
