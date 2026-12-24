# python3 3rs/tools/picking-mutants.py [name ...]
# Each mutant breaks one decision of the picking organ; scenarios/picking.js (Node harness, no minimum sizes) must then
# fail: records that differ, or a crash. Rust mutants rebuild the modules. Files are restored after each run.
import subprocess, sys, os, time
R = os.path.abspath(os.path.join(os.path.dirname(__file__), '../..')) + '/'
RS, JS, BOX, MESH = '3rs/kernel/src/pick.rs', 'src/wasm/pick.js', 'src/math/Box3.js', 'src/objects/Mesh.js'
M = {
 # kernel: attributes and vertices
 'norm-clamp': (RS, '*x = if q > -1.0 { q } else { -1.0 };', '*x = q;'),
 'norm-ignored': (RS, 'if self.norm != 0 {', 'if self.norm > 1 {'),
 'i16-scale': (RS, '(run!(i16), 32767.0)', '(run!(i16), 32768.0)'),
 'u32-as-i32': (RS, '(run!(u32), 4294967295.0)', '(run!(i32), 4294967295.0)'),
 'zero-direction': (RS, 'None => return STOCK, // no direction', 'None => return 0, // no direction'),
 # kernel: rays
 'segment-zero-length': (RS, '1.0 / if length > 0.0 { length } else { 1.0 }', '1.0 / length'),
 'line-nan-side': (RS, "            if !(segment(&o, &d, &v0, &v1) > limit) {\n                *out.add(found) = i as u32;", "            if segment(&o, &d, &v0, &v1) <= limit {\n                *out.add(found) = i as u32;"),
 'line-strict': (RS, "            if !(segment(&o, &d, &v0, &v1) > limit) {\n                *out.add(found) = i as u32;", "            if !(segment(&o, &d, &v0, &v1) >= limit * 0.999) {\n                *out.add(found) = i as u32;"),
 'loop-not-closed': (RS, 'if closed != 0 {', 'if closed > 1 {'),
 'point-behind': (RS, 'if along < 0.0 {', 'if along < -1.0 {'),
 'point-limit': (RS, 'if point(&o, &d, &p) < limit {', 'if point(&o, &d, &p) < limit * 0.99 {'),
 'tri-back-swap': (RS, 'let (a, c) = if mode == 1 { (c, a) } else { (a, c) };', 'let (a, c) = (a, c);'),
 'tri-double-culled': (RS, 'hit(r, &a, &b, &c, mode != 2)', 'hit(r, &a, &b, &c, true)'),
 'tri-behind': (RS, '!(if det > 0.0 { t < 0.0 } else { t > 0.0 })', 'true'),
 'tri-swap-xy': (RS, 'if !(d[kz] >= 0.0) {', 'if false {'),
 'gate-radius': (RS, 'let r = radius * sqrt(jmax(jmax(sx, sy), sz));', 'let r = radius * sqrt(sx);'),
 'gate-line-threshold': (RS, 'let r = r + *q.add(7 + k);', 'let r = r;'),
 # kernel: bounds
 'fold-nan': (RS, 'if get(&self.nan, c).to_bits() != 0 {', 'if false {'),
 'fold-neg-zero': (RS, 'lo = if get(&self.neg, c).to_bits() >> 63 != 0 { -0.0 } else { 0.0 };', 'lo = 0.0;'),
 'fold-pos-zero': (RS, 'hi = if get(&self.pos, c).to_bits() >> 63 != 0 { 0.0 } else { -0.0 };', 'hi = -0.0;'),
 'ints-max': (RS, 'hi[c] = if x > hi[c] { x } else { hi[c] };', 'hi[c] = if x > lo[c] { x } else { hi[c] };'),
 'ints-first': (RS, 'let mut hi = lo;', 'let mut hi = [0 as $t; 3];'),
 'radius-nan': (RS, 'nan |= d != d;', ''),
 'tree-empty-box': (RS, 'if !(x[3] < x[0] || x[4] < x[1] || x[5] < x[2]) {', 'if true {'),
 # glue
 'line-start': (JS, 'i = closing ? end - 1 : start + list[ c ]', 'i = closing ? end - 1 : list[ c ]'),
 'point-index': (JS, 'const i = start + list[ c ], a = index', 'const i = list[ c ], a = index'),
 'tri-material-index': (JS, 'if ( multi ) hit.face.materialIndex = group.materialIndex;', ''),
 'tri-relative-morph': (JS, 's.relative = geometry.morphTargetsRelative ? 1 : 0;', 's.relative = 1;'),
 'interleaved-offset': (JS, 'this.offset = a.offset;', 'this.offset = 0;'),
 'caster-getters': (JS, "isData( raycaster, 'far' )", 'true'),
 'patched-push': (JS, 'intersects.push === _push', 'true'),
 'tree-set-back': (JS, "				direct = true;\n				return false;", "				direct = true;\n				return true;"),
 'tree-order': (JS, "					if ( flush() === false ) continue;\n					if ( object.raycast(", "					if ( object.raycast("),
 'tree-propagate': (JS, 'if ( object.raycast( raycaster, intersects ) === false ) propagate = false;', 'object.raycast( raycaster, intersects );'),
 'tree-layers-order': (JS, 'if ( layers.test !== layersTest && flush() === false ) continue;', ''),
 'tree-nested': (JS, 'if ( walking === true || _mesh === null', 'if ( _mesh === null'),
 'tree-handed-out': (JS, '( U8[ h.f + 1 ] & HANDED_WORLD ) === 0', 'true'),
 'box-tree-auto': (JS, ' || ( slab.U8[ h.f ] & F_AUTO ) === 0', ''),
 'box-tree-prototype': (JS, 'if ( proto.expandByPoint !== stock[ 0 ] || proto.applyMatrix4', 'if ( proto.applyMatrix4'),
 'distances-odd': (JS, ' || ( pairs === 1 && _position.count % 2 !== 0 )', ''),
 'box-subclass': (JS, "if ( boundsOff() || busy === true || box.expandByPoint !== expand || readSource( attribute", "if ( boundsOff() || busy === true || readSource( attribute"),
 'skin-subclass': (JS, ' && mesh.applyBoneTransform === _skin.applyBoneTransform', ''),
 'geom-box-subclass': (BOX, 'geomOn() && this.expandByPoint === _stock[ 0 ] &&', 'geomOn() &&'),
 'mesh-patched-vertex': (MESH, 'this.getVertexPosition === _stockPick.getVertexPosition && raycastMesh', 'this.getVertexPosition === Mesh.prototype.getVertexPosition && raycastMesh'),
}
BUILT = ['src/wasm/%s.wasm%s' % (m, e) for m in ('geom', 'raycast') for e in ('', '.js', '.url.js')]
env = {**os.environ, 'CFG': '{"alwaysWasm":true}', 'PATH': os.path.expanduser('~/.cargo/bin') + ':' + os.environ['PATH']}
alive = bad = 0
for name in sys.argv[1:] or list(M):
    f, a, b = M[name]
    orig = open(R + f).read()
    if orig.count(a) != 1:
        print(name, 'PATTERN FOUND', orig.count(a), 'TIMES', flush=True); bad += 1; continue
    built = {p: open(R + p, 'rb').read() for p in BUILT}
    t = time.time()
    try:
        open(R + f, 'w').write(orig.replace(a, b))
        if f == RS:
            r = subprocess.run(['sh', '3rs/build.sh'], cwd=R, capture_output=True, text=True, env=env)
            if r.returncode != 0:
                print(name, 'DOES NOT BUILD', r.stderr[-300:], flush=True); bad += 1; continue
            if all(open(R + p, 'rb').read() == built[p] for p in BUILT):
                print(name, 'SAME BINARY', flush=True); bad += 1; continue
        try:
            r = subprocess.run(['node', '3rs/diff/node-run.mjs', 'picking.js', '8'], cwd=R, capture_output=True, text=True, env=env, timeout=600)
            out = r.stdout; killed = r.returncode != 0
            how = 'differs in %d of 8 seeds' % out.count('DIFFERS') if 'DIFFERS' in out else (r.stderr.strip().split('\n') or [''])[0][:80]
        except subprocess.TimeoutExpired:
            killed = True; how = 'does not end'
    finally:
        open(R + f, 'w').write(orig)
        for p in BUILT: open(R + p, 'wb').write(built[p])
    alive += not killed
    print('%-22s %-8s %s (%.0f s)' % (name, 'killed' if killed else 'SURVIVED', how if killed else '', time.time() - t), flush=True)
print('mutants: %d survived, %d unusable' % (alive, bad))
sys.exit(1 if alive or bad else 0)
