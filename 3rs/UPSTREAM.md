# Following a new three.js release

3rs follows one stock release at a time. `3rs/stock.mjs` names it: `STOCK_REF` is our commit of the release's tree, and `STOCK_REVISION` is its REVISION. Every differential harness takes its pristine tree from there, so changing the stock release is a one-line change:
- first-touch, children, objects, identity, retain, random-render, webgpu-reads
- the GL comparison (test/render/submit)
- mv and ecosystem

The gate takes its stock release from there too (`3rs/gate/lib/speed.mjs` re-exports `STOCK_REF` and `STOCK_REVISION`); `--stock <ref>` still overrides it. The harnesses' check that the pristine tree loaded compares `REVISION` with `STOCK_REVISION`.

Stock releases are commits in our history: r187 is 7e89746, and r188 is ec2c9f8, whose parent is 7e89746. So a release step is an ordinary three-way merge with the right base. Upstream's r187 → r188 changes are applied to our tree, and examples/, test/, build/ and docs come over as upstream has them. After the step, `git diff <STOCK_REF> HEAD` is only our work.

## Recipe

1. Make a worktree from trunk, link node_modules, and run `sh 3rs/upstream.sh r189`. The script:
   - builds the release's tree from a clone that has the tag (a shallow clone is enough);
   - commits it with the current `STOCK_REF` as parent;
   - starts `git merge --no-commit` of it;
   - lists the conflicts.
2. Resolve the conflicts. Keep each of our hooks and take upstream's code around it. For a file upstream rewrote or removed, take theirs: here that was LightProbeGenerator (removed) and mergeVertices (rewritten). Then decline our fast path where it no longer mirrors the new code. `.github/` stays deleted.
3. Map what the release changed that we reproduce. This means every src/ file both sides changed, plus files we do not edit but copy in Rust or in `src/wasm` (math, interpolants, curves, the WebGL render lists, objects, the shadow map, the binding states). Use a code-only diff (`git diff -U0 PREV STOCK -- f | grep -vE '^[+-]\s*(\*|//)'`): most of a release is comments. For each behaviour change, either follow it, or make the organ decline that case to three's code, and list it below.
4. Set `STOCK_REF` and `STOCK_REVISION` in 3rs/stock.mjs. Run three's unit tests (`PUPPETEER_EXECUTABLE_PATH=/opt/google/chrome/chrome PORT=… npm run test-unit`), the gate with `--stock`, and the differential suites. Then commit the merge.

## r188 (2026-12-24): what is still three's code, until the organ follows

| organ | r188's change | ours now | the suite that shows it |
|---|---|---|---|
| picking | Mesh.getVertexPosition goes through getVertexAttribute; uv, uv1 and normal of a hit are interpolated through morphs and skinning | followed: the kernel finds the triangles, r188's own code builds each hit, morphed uv and normals included. Three's: an overridden getVertexAttribute (on the mesh, its class or Mesh). An overridden getVertexPosition no longer counts, as in r188 | test/picking/stock.mjs, random-render |
| picking | SkinnedMesh.applyBoneTransform: boneInverse, then the bone's world, applied to the vector (not their product); normals and tangents skinned as directions | followed, bit for bit (`pick_skin`); an overridden applyBoneTransform is three's | test/picking/stock.mjs ("through vertices") |
| anim | the same order in skinned bounds | followed: `anim_skin_bounds` applies the bone's inverse, then its world, to the vector; morphed positions are three's as before | test/anim (stock-diff, skin-diff) |
| clips | makeClipAdditive multiplies every quaternion of a cubic-spline key, tangents included | followed: the kernel gets them as that many keys of one quaternion each (AnimationUtils.js) | test/anim (stock-diff) |
| anim | the mixer keeps Maps; AnimationAction resets `_cachedIndex` when endings change; setTime resets `_loopCount`; PropertyBinding refuses unsafe keys | merged into three's files. The ending reset goes to the interpolants and to the kernel's rows (`interpolantsResetCache`, anim.js), so the action stays the kernel's | test/anim (stock-diff) |
| image | LightProbeGenerator removed | r188's stub; `imageProbe` is unused | — |
| batched | `_updateDrawParameters( …, indirectTexture )` for nested WebGPU renders | batchedUpdate only for the object's own indirect texture | test/render (shadowbatched) |
| cull | LOD `transition` | a LOD in transition is updated by three's update(); `_transitionProgress` is reset as update() does | test/cull, children |
| matrix | updateWorldMatrix returns whether it computed this world matrix, and a parent's true forces the child | followed: the kernel path returns stock's value (Object3D.js) | children, first-touch, unit |
| geom, data | computeBoundingBox and computeBoundingSphere with `morphTargetsRelative`: both corners of a target's box are added to the box as it was before either extended it (r187 extended it with the min corner first, then added the max to the extended box) | followed by the kernels in r188/data (61917ac7); shows only when every vertex of a target moves one way by more than the box | test/data (stock.mjs) |

**Followed by the data and geometry kernels** (`node --js-float16array 3rs/test/data/stock.mjs` compares each with pristine three and checks that the kernel did it):
- data: Float16BufferAttribute holds a Float16Array. The kernel reads and stores one like any other kind (nearest, ties to even). applyMatrix4 and its kin, normalizeNormals alone, and bounds without a geometry's normals stay three's for half floats: Chrome's JavaScript is as fast there;
- geom, data: computeTangents clamps groups to the index and gives a degenerate tangent a direction. A group whose last triangle runs past the index is still three's;
- geom, data: bounds with relative morph targets take both corners from the box as it was before either extended it (r187 took the second from the extended box). Nothing in the merge showed this one: it only differs when every vertex moves one way by more than the box;
- solids: the sign of the caps' uOffset in CapsuleGeometry; WireframeGeometry clamps groups to the index's count, which the kernel ignored when a group fits the array but not the count;
- shape: ExtrudeGeometry rewinds a clockwise hole whatever the outline's direction. TubeGeometry.copy needed nothing;
- geom: mergeVertices is three's own from now on. Against our old path on hearth, r188's typed-array version is 3 times as fast on indexed geometry, up to 1.3 times slower on 600 to 60,000 loose vertices and level at 300,000. The old kernel function is removed.

**Followed by the merge alone:**
- the Line and Points threshold (computed in three's file and passed to the kernel);
- PLYLoader rounds face colours back to their integer type, as it did vertex colours: the parse organ's colour table now rounds both (examples/jsm/wasm/parse.js; the gate's parse scenario);
- BatchedMesh's sphere-first raycast and its min-heap ids (this and the thresholds: test/picking/stock.mjs, "thresholds, batches");
- Sphere.containsPoint false for an empty sphere: the kernel's copy of Mesh.raycast's sphere gate (batched.rs `ray_gate`) follows it;
- no kernel copies Vector4.setAxisAngleFromQuaternion, Color.lerpHSL or MathUtils' power-of-two rounding, so their r188 fixes need nothing;
- r188's WebGLRenderer changes (viewport rounding, READ_FRAMEBUFFER, output resize; none in what submit mirrors);
- the NodeMaterialObserver rewrite (ours and r188's did the same thing; see reports/to-r188.md).

## See also
- 3rs/stock.mjs, 3rs/upstream.sh
- reports/to-r188.md
