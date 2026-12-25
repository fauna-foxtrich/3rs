# python3 3rs/tools/picking-mutants.py [name ...]
# Each mutant breaks one decision of the picking organ; scenarios/picking.js (Node harness, no minimum sizes) must then
# fail: records that differ, or a crash. The kernel's ray functions may offer too many candidates (stock's code checks each
# again), so only mutants that lose one can show. Those named zeros-..., tasks-..., life-..., walk-..., mute-... and moved-... are for zeros.mjs, tasks.mjs, lifetime.mjs, walk.mjs (twice) and moved.mjs in 3rs/test/picking instead. Rust mutants rebuild the modules. Files are restored after each run.
import subprocess, sys, os, time
R = os.path.abspath(os.path.join(os.path.dirname(__file__), '../..')) + '/'
RS, JS, GET, HOOK = '3rs/kernel/src/pick.rs', 'src/wasm/pickrays.js', 'src/wasm/getters.js', 'src/wasm/pick.js'
M = {
 # kernel: vertices
 'morph-absolute': (RS, 'if relative != 0 { x } else { x - *base.add(i) }', 'x'),
 'skin-weight-zero': (RS, 'if w != 0.0 {', 'if w > 0.5 {'),
 'skin-bone-check': (RS, 'if bone as f64 != f || bone >= n_bones {\n                    return 1;', 'if bone as f64 != f || bone >= n_bones {\n                    continue;'),
 'skin-bind': (RS, 'let b = apply(m, &[x, y, z, 1.0]);', 'let b = apply(m, &[x, y, z, 0.0]);'),
 'skin-inverse-w': (RS, '(inv[c] * x + inv[c + 4] * y + inv[c + 8] * z + inv[c + 12]) * w;', '(inv[c] * x + inv[c + 4] * y + inv[c + 8] * z) * w;'),
 'vertex-beyond': (RS, 'if v < n { Some(*p.add(v)) } else { None }', 'Some(*p.add(if v < n { v } else { 0 }))'),
 # kernel: rays
 'segment-ext': (RS, 'let ext = length * 0.5;', 'let ext = length * 0.4;'),
 'line-nan-side': (RS, 'if !(segment(&o, &d, &v0, &v1) > limit) {', 'if segment(&o, &d, &v0, &v1) <= limit {'),
 'line-strict': (RS, 'if !(segment(&o, &d, &v0, &v1) > limit) {', 'if !(segment(&o, &d, &v0, &v1) >= limit * 0.999) {'),
 'loop-not-closed': (RS, 'else if closed != 0 &&', 'else if closed > 1 &&'),
 'segments-step': (RS, '{ i + step };', '{ i + 2 };'),
 'point-behind': (RS, 'let v = if along < 0.0 {', 'let v = if along < 1.0 {'),
 'point-limit': (RS, 'if dot(&v, &v) < limit {', 'if dot(&v, &v) < limit * 0.99 {'),
 'tri-back-swap': (RS, 'if side == 1 { 2 } else { 0 }', '0'),
 'tri-double-culled': (RS, 'hit(&r, &a, &b, &c, side != 2)', 'hit(&r, &a, &b, &c, true)'),
 'tri-behind': (RS, '!(if det > 0.0 { t < 0.0 } else { t > 0.0 })', '(if det > 0.0 { t < 0.0 } else { t > 0.0 })'),
 'tri-swap-xy': (RS, 'if !(d[kz] >= 0.0) {', 'if false {'),
 # glue
 'copy-normalized': (JS, ' && ! a.normalized && a.isInterleaved', ' && a.isInterleaved'),
 'copy-short': (JS, ' && a.array.length >= to )', ' )'),
 'copy-wide': (JS, 'if ( a.itemSize === wide && !', 'if ( !'),
 'copy-first': (JS, 'from = first * wide', 'from = 0'),
 'morph-sum-kept': (JS, 'slab.F64.fill( 0, sum / 8, target / 8 );', ''),
 'line-start': (JS, 'i = c === LOOP ? end - 1 : start + c', 'i = c === LOOP ? end - 1 : c'),
 'line-index-name': (JS, 'index !== null ? index.getX( j ) : j, i );', 'index !== null ? index.getX( j ) : j, c );'),
 'point-index': (JS, 'index.getX( start + c ) : start + c;', 'index.getX( c ) : c;'),
 'tri-material-index': (JS, 'if ( multi ) hit.face.materialIndex = r.group.materialIndex;', ''),
 'tri-range-start': (JS, 'const s = r.start - lo;', 'const s = 0;'),
 'tri-relative-morph': (JS, 'geometry.morphTargetsRelative ? 1 : 0 );', '1 );'),
 'tri-ragged-range': (JS, ' || start + n > drawn.count )', ' )'),
 'not-finite': (JS, 'if ( ! Number.isFinite( o.x + o.y + o.z + d.x + d.y + d.z ) || ( skin', 'if ( ( skin'),
 'caster-getters': (JS, "isData( raycaster, 'near', 'far', 'ray', 'params' )", "isData( raycaster, 'ray', 'params' )"),
 'ray-getters': (JS, "isData( raycaster.ray, 'origin', 'direction' )", 'true'),
 'patched-push': (JS, 'intersects.push === _stock.push', 'true'),
 'skin-subclass': (JS, ' && object.applyBoneTransform === own.skin.applyBoneTransform', ''),
 'skin-prototype': (JS, 'if ( own.mesh.proto.getVertexAttribute !== three ) return tally( false );', ''),
 'mesh-subclass': (JS, 'if ( f === three && raycastMesh', 'if ( raycastMesh'),
 'accessor-check': (JS, 'if ( stockReads( a ) === false ) throw new TypeError();', ''),
 'accessor-z': (GET, ' && a.getZ === p.getZ', ''),
 'segment-patched': (JS, ' && ray.distanceSqToSegment === _stock.segment', ''),
 'point-patched': (JS, ' && ray.distanceSqToPoint === _stock.point', ''),
 'triangle-patched': (JS, 'if ( ray.intersectTriangle !== _stock.triangle || ', 'if ( '),
 'read-patched': (JS, " || Vector3.prototype.fromBufferAttribute !== _stock.read || Vector4", ' || Vector4'),
 'geom-box-subclass': (GET, 'box.expandByPoint === b.expandByPoint && ', ''),
 'skin-bounds-prototype': ('src/objects/SkinnedMesh.js', 'own.mesh.proto.getVertexAttribute === own.mesh.getVertexAttribute && ', ''),
 'skin-bounds-read': ('src/objects/SkinnedMesh.js', 'Vector3.prototype.fromBufferAttribute === _stock.read &&', ''),
 'instances-sphere': ('src/wasm/batched.js', 'if ( geometry.boundingSphere === null ) return null;', 'if ( geometry.boundingSphere === null ) geometry.computeBoundingSphere();'),
 'hook-kind': (HOOK, 'a.count >= rays.min[ kind ] ? rays : null', 'a.count >= rays.min[ kind ] ? null : rays'),
 # rays that can hit nothing, and few triangles
 'zeros-radius': (JS, '	if ( r < 0 ) return MISSED;\n', ''),
 'zeros-inside': (JS, 'if ( vv <= rr ) return REACHED;', ''),
 'zeros-scale': (JS, 'e8 * e8 + e9 * e9 + e10 * e10 ) );', '0 ) );'),
 'zeros-w': (JS, 'const w = 1 / ( e[ b + 3 ] * x + e[ b + 7 ] * y + e[ b + 11 ] * z + e[ b + 15 ] );', 'const w = 1;'),
 'zeros-behind': (JS, '	if ( t1 < 0 ) return MISSED;\n', ''),
 'zeros-far': (JS, '> ( far - near ) ** 2 ? MISSED', '> far ** 2 ? MISSED'),
 'zeros-near': (JS, 'ox = o.x + dx * near, oy', 'ox = o.x, oy'),
 'zeros-exit': (JS, 'const s = t0 < 0 ? t1 : t0,', 'const s = t0,'),
 'zeros-held': (JS, ' && ( MEM_U8[ h.f + 1 ] & HANDED_WORLD ) === 0 ) b =', ' ) b ='),
 'zeros-not-looked-at': (JS, ' && h.wv !== - 1 && ( MEM_U8', ' && ( MEM_U8'),
 'zeros-direction': (JS, 'Number.isFinite( dx + dy + dz + e[ b + 3 ]', 'Number.isFinite( e[ b + 3 ]'),
 'zeros-matrix': (JS, 'e[ b + 11 ] + e[ b + 12 ] + e[ b + 13 ] + e[ b + 14 ] + e[ b + 15 ] ) )', '0 ) )'),
 'zeros-not-all': (JS, 'e0 === 0 && e5 === 0 && e10 === 0 && e1', 'e1'),
 'zeros-vertex-method': (JS, 'object.getVertexAttribute !== own.mesh.getVertexAttribute || object._comp', 'object._comp'),
 'zeros-computes': (JS, 'object._computeIntersections !== own.mesh._computeIntersections || ', ''),
 'zeros-triangle': (JS, 'Ray.prototype.intersectTriangle !== _stock.triangle || Vector3', 'Vector3'),
 'zeros-vertex-read': (JS, 'if ( Ray.prototype.intersectTriangle !== _stock.triangle || Vector3.prototype.fromBufferAttribute !== _stock.read || ', 'if ( Ray.prototype.intersectTriangle !== _stock.triangle || '),
 'zeros-vertex-read-bvh': (JS, 'if ( ray.intersectTriangle !== _stock.triangle || Vector3.prototype.fromBufferAttribute !== _stock.read )', 'if ( ray.intersectTriangle !== _stock.triangle )'),
 'zeros-reads': (JS, 'stockReads( position ) === false || ( index', '( index'),
 'zeros-reads-index': (JS, '( index !== null && stockReads( index ) === false ) || filled', 'filled'),
 'zeros-no-array': (JS, ' || filled( position ) === false', ''),
 'zeros-no-index-array': (JS, ' || ( index !== null && filled( index ) === false ) ) return false;', ' ) return false;'),
 'zeros-morph': (JS, "if ( ! m || stockReads( m ) === false || filled( m ) === false ) return false;", ';'),
 'zeros-side': (JS, "return d !== undefined && 'value' in d;\n\n}\n\n/** Mesh._comp", "return m != null;\n\n}\n\n/** Mesh._comp"),
 'zeros-no-material': (JS, 'return sided( material );', 'return true;'),
 'zeros-groups': (JS, 'if ( sided( material[ g.materialIndex ] ) === false ) return false;', ';'),
 'zeros-finite-ray': (JS, 'if ( ! Number.isFinite( o.x + o.y + o.z + d.x + d.y + d.z ) ) return tally( false );\n	if ( f', 'if ( ! Number.isFinite( o.x + o.y + o.z + d.x + d.y + d.z ) ) return tally( true );\n	if ( f'),
 # what a record knows only while a task runs, and copies whose arrays are gone
 'tasks-positions': ('src/wasm/raycast.js', 'w.pos.deref() !== pa', 'false'),
 'tasks-index': ('src/wasm/raycast.js', 'w.index.deref() !== ia', 'false'),
 'life-names': ('src/wasm/raycast.js', '		c.posArray = c.indexArray = null;\n', ''),
 'life-copies': ('src/wasm/raycast.js', '	watch.register( c.posArray, b, b );\n', ''),
 'life-later-copies': ('src/wasm/raycast.js', '	watch.unregister( b );', ''),
 'life-no-copies': ('src/wasm/raycast.js', '	if ( c.state === READY && c.block.ptr === 0 ) c.state = 0;', ''),
 'life-watch-again': ('src/wasm/raycast.js', 'c.names = null; c.watched = false;', 'c.names = null;'),
 # a whole tree in one go
 'walk-own-layers': ('src/wasm/raywalk.js', 'kind === ALIEN ? object.layers.test( raycaster.layers ) : ', ''),
 'walk-alien': ('src/wasm/raywalk.js', 'if ( hasOwn.call( l, \'mask\' ) || l.test !== _three.test ) kind = ALIEN;', 'if ( false ) kind = ALIEN;'),
 'walk-method': ('src/wasm/raywalk.js', '( q === MESH ? f !== mesh : stockRays.get( f ) !== q )', 'false'),
 'walk-group-method': ('src/wasm/raywalk.js', 'if ( f === nothing || f === empty ) continue;', 'continue;'),
 'walk-geometry': ('src/wasm/raywalk.js', 'q === OTHER || q === NOTHING || U32[ gslot[ k ] ] !== gid[ k ] || (', 'q === OTHER || q === NOTHING || ('),
 'walk-held': ('src/wasm/raywalk.js', 'const held = ( U8[ flags[ k ] ] & HANDED_WORLD ) !== 0,', 'const held = false,'),
 'walk-near': ('src/wasm/raywalk.js', 'nx = ux + dx * near,', 'nx = ux,'),
 'walk-inside': ('src/wasm/raywalk.js', 'if ( ! ( vv <= rr ) ) {', '{'),
 'walk-scale': ('src/wasm/raywalk.js', 'e8 * e8 + e9 * e9 + e10 * e10 ) );', '0 ) );'),
 'walk-early': ('src/wasm/raywalk.js', '> 1.000001 * R * R * ( e0', '> 0.5 * R * R * ( e0'),
 'walk-threshold': ('src/wasm/raywalk.js', 'own ? own.threshold : NaN', '0'),
 'walk-line-behind': ('src/wasm/raywalk.js', 'if ( ! ( t < 0 ) ) {', '{'),
 'walk-tame-always': ('src/wasm/raywalk.js', '	if ( kind >= ASK || stockRays.has( f ) === false ) return false;', '	return true;'),
 'walk-tame-vertex': ('src/wasm/raywalk.js', 'stockRays.get( f ) === MESH && quietMesh( object ) === false', 'false'),
 'walk-tame-side': ('src/wasm/raywalk.js', 'if ( quietMaterial( m ) === false ) return false;', ';'),
 'walk-tame-sphere': ('src/wasm/raywalk.js', 'g.computeBoundingSphere !== own.geometry.computeBoundingSphere', 'false'),
 'walk-tame-reads': ('src/wasm/raywalk.js', ' || quietGeometry( g ) === false', ''),
 'walk-tree-changed': ('src/wasm/raywalk.js', 'orderHolds( c ) === false || root[ kOrder ] !== c || c.stamp !== stamp || ', ''),
 'walk-patched': ('src/wasm/raywalk.js', '|| threes() === false ) {', ') {'),
 'walk-spheres-again': ('src/wasm/raywalk.js', '			_epoch ++;\n			next', '			next'),
 'walk-rest-below': ('src/wasm/raywalk.js', '	if ( below ) {\n\n		const children', '	if ( true ) {\n\n		const children'),
 'walk-rest-length': ('src/wasm/raywalk.js', 'for ( i ++; i < l; i ++ ) walk(', 'for ( i ++; i < children.length; i ++ ) walk('),
 'walk-rest-then': ('src/wasm/raywalk.js', 'children = kidsThen( c, objs[ parent ] )', 'children = kidsOf( objs[ parent ] )'),
 'walk-stamp': ('src/wasm/raywalk.js', 'if ( note.stamp !== c.stamp ) {\n\n		const known', 'if ( false ) {\n\n		const known'),
 'walk-kids': ('src/wasm/raywalk.js', 'let k = kids ? 1 : 0,', 'let k = 0,'),
 'walk-odd': ('src/wasm/raywalk.js', 'c.partial === true || c.odd === true ||', 'c.odd === true ||'),
 'walk-accessor': ('src/wasm/raywalk.js', '\'value\' in Object.getOwnPropertyDescriptor( r, \'raycast\' ) === false || ', ''),
 'walk-class-geometry': ('src/wasm/raywalk.js', 'return drawn( proto, \'geometry\' ) && drawn( proto, \'material\' ) ? 2 : 1;', 'return 2;'),
 'walk-foreign': ('src/wasm/raywalk.js', 'o[ kForeign ] !== false || ', ''),
 'walk-caster': ('src/wasm/raywalk.js', "if ( isValue( c, name ) === false || c[ name ] === null", "if ( c[ name ] === null"),
 'walk-says-no': ('src/wasm/raywalk.js', 'next = below ? p + 1 : slab.U32[ ( c.ptr >>> 2 ) + 3 * p + 1 ];', 'next = p + 1;'),
 'walk-next': ('src/wasm/raywalk.js', 'next = below ? p + 1 : ', 'next = below ? _upTo : '),
 'walk-no-geometry': (JS, '	if ( object.material === undefined ) return UNKNOWN; // three\'s code returns, geometry or no\n', ''),
 'mute-parameters': ('src/wasm/raywalk.js', r'^(?:\(\s*\)\s*=>', r'^(?:\([^)]*\)\s*=>'),
 'mute-parameters-function': ('src/wasm/raywalk.js', r'[\w$]*\s*\(\s*\)\s*\{', r'[\w$]*\s*\([^)]*\)\s*\{'),
 'mute-undefined': ('src/wasm/raywalk.js', '|null|', '|null|undefined|'),
 'mute-void0': ('src/wasm/raywalk.js', r'void\s+0', r'void\s*0'),
 'mute-false': ('src/wasm/raywalk.js', '|null|', '|null|false|'),
 'mute-body': ('src/wasm/raywalk.js', r'\s*\{\s*\})$/', r'\s*\{[^]*\})$/'),
 'mute-arrow-body': ('src/wasm/raywalk.js', r'(?:\{\s*\}|null', r'(?:\{[^]*\}|null'),
 'mute-native': ('src/wasm/raywalk.js', 'EMPTY.test( text )', "( EMPTY.test( text ) || text.includes( 'native code' ) )"),
 'mute-its-own-word': ('src/wasm/raywalk.js', '_text( f )', 'String( f )'),
 'mute-their-word': ('src/wasm/raywalk.js', 'g => call( f, g, [] )', 'g => call( Function.prototype.toString, g, [] )'),
 'mute-type': ('src/wasm/raywalk.js', " || typeof f !== 'function' ) return", ' ) return'),
 'mute-layers-first': ('src/wasm/raywalk.js', "		if ( ( U32[ mask[ k ] ] & layers ) === 0 ) continue;\n\n		const object = objs[ k ], f = object.raycast;", "		const object = objs[ k ], f = object.raycast; if ( ( U32[ mask[ k ] ] & layers ) === 0 ) continue;\n"),
 'mute-read-on': ('src/wasm/raywalk.js', "			_upTo = k + 1; _user = m - 1; // the user's, since the tree was read\n			return m;", '			_user = m - 1; continue;'),
 'mute-read-twice': ('src/wasm/raywalk.js', 'if ( kind >= ASK ) f = object.raycast;', 'f = object.raycast;'),
 'mute-tame': ('src/wasm/raywalk.js', 'if ( kind >= ASK || stockRays', 'if ( kind >= ASK || kind === NOTHING || stockRays'),
 'mute-throws': ('src/wasm/raywalk.js', "if ( typeof f !== 'function' ) object.raycast( raycaster, intersects ); // throws", ''),
 'mute-held': ('src/wasm/raywalk.js', 'if ( _user >= 0 ) { _reads[ _user ] = null; _user = - 1; }', ''),
 'moved-instanced': ('src/objects/InstancedMesh.js', "worldOf( this ); // 3rs: getMatrixAt()", '//'),
 'moved-batched': ('src/objects/BatchedMesh.js', "worldOf( this ); // 3rs: getMatrixAt()", '//'),
 'moved-batched-sphere': ('src/objects/BatchedMesh.js', "worldOf( this ); // 3rs: a method", '//'),
 'moved-line': ('src/objects/Line.js', "worldOf( this ); // 3rs: as above", '//'),
 'moved-points': ('src/objects/Points.js', "worldOf( this ); // 3rs: as above", '//'),
 'moved-point': ('src/objects/Points.js', "worldOf( object ); // 3rs: getX()", '//'),
 'moved-skinned': ('src/objects/SkinnedMesh.js', "worldOf( this ); // 3rs: as above", '//'),
 'moved-mesh': ('src/objects/Mesh.js', "worldOf( this ); // 3rs: as above", '//'),
 'moved-quiet-vertices': ('src/wasm/batched.js', 'quietMesh( probe ) && ', ''),
 'moved-quiet-material': ('src/wasm/batched.js', 'quietMaterial( probe.material ) && ', ''),
 'moved-quiet-geometry': ('src/wasm/batched.js', ' && quietGeometry( probe.geometry )', ''),
 'moved-quiet-reads': ('src/wasm/getters.js', '! x || stockReads( x )', 'true'),
 'moved-quiet-range': ('src/wasm/getters.js', "isValue( g, 'drawRange' ) && ", ''),
 'moved-quiet-box': ('src/wasm/getters.js', " && isValue( g, 'boundingBox' )", ''),
 'moved-patched-box': ('src/wasm/batched.js', 'Ray.prototype.intersectsBox === _gate.box && ', ''),
 'moved-patched-triangle': ('src/wasm/batched.js', 'Ray.prototype.intersectTriangle === _gate.tri && ', ''),
 'moved-instanced-bounds': ('src/wasm/batched.js', 'geo && gateStock() ?', 'geo ?'),
 'moved-batched-bounds': ('src/wasm/batched.js', 'if ( gateStock() === false || ready( mesh, st ) === false ) {', 'if ( ready( mesh, st ) === false ) {'),
 'moved-walk-box': ('src/wasm/raywalk.js', 'r.intersectsBox === _three.box && ', ''),
 'moved-walk-range': ('src/wasm/raywalk.js', " || ( plain !== MESH && isValue( o.geometry, 'drawRange' ) === false )", ''),
 'zeros-left-behind': ('src/objects/InstancedMesh.js', '_instanceIntersects.length === 0 ? ', 'true ? '),
}
# cannot change a result, and why
KNOWN = {
 'zeros-exit': 'from outside the sphere both roots have one sign (half^2 - t^2 = r^2 - |v|^2 < 0), whatever the direction\'s length: only rounding could tell',
 'not-finite': 'raycast() normalizes the local direction, so it is finite or all NaN; the kernel does stock\'s arithmetic on that, and declines where a vertex is missing',
 'tri-ragged-range': 'load() is given the end of the longest range as `end`, and returns null for an end beyond the count: stock, as here',
}
BUILT = ['src/wasm/%s.wasm%s' % (m, e) for m in ('raycast',) for e in ('', '.js', '.url.js')]
env = {**os.environ, 'CFG': '{"alwaysWasm":true}', 'PATH': os.path.expanduser('~/.cargo/bin') + ':' + os.environ['PATH']}
OWN = {'mute': ['3rs/test/picking/walk.mjs', '--always', '--seeds', '1200'], 'moved': ['3rs/test/picking/moved.mjs', '--always'], 'walk': ['3rs/test/picking/walk.mjs', '--always', '--seeds', '1200'], 'zeros': ['3rs/test/picking/zeros.mjs'], 'tasks': ['3rs/test/picking/tasks.mjs'], 'life': ['--expose-gc', '3rs/test/picking/lifetime.mjs']}
def tests(name):
    if name == 'mute-held': return ['3rs/test/retain/run.mjs', 'raycast that']
    if name == 'walk-caster': return ['3rs/diff/node-run.mjs', 'picking.js', '8']
    return OWN[name.split('-')[0]] if name.split('-')[0] in OWN else ['3rs/diff/node-run.mjs', 'picking.js', '8']
alive = bad = 0
# the unchanged tree must pass here: else every mutant below would look killed
def verdict(test, r):  # True: it passed; False: it found a difference; None: neither, the run says nothing
    if any('/retain/' in t for t in test): return True if 'PASS retain' in r.stdout else False if 'FAIL retain' in r.stdout else None
    if any('/picking/' in t for t in test): return True if r.returncode == 0 and r.stdout.endswith('\nPASS\n') else False if r.stdout.split('\n')[-2:-1] and r.stdout.split('\n')[-2].startswith('FAIL') else None
    if r.returncode == 0: return True if r.stdout.count('BIT-EXACT') == 8 else None
    return False if 'DIFFERS' in r.stdout or 'scenarios/picking.js' in r.stderr else None # (the scenario throws at what it finds itself)
def play(test): return subprocess.run(['node', *test], cwd=R, capture_output=True, text=True, env=env, timeout=600)
for test in sorted({tuple(tests(n)) for n in sys.argv[1:] or M}):
    r = play(test)
    if verdict(test, r) is not True: sys.exit('the unchanged tree does not pass, no mutant was tried: ' + ' '.join(test) + ' ' + r.stdout[-300:] + r.stderr[-300:])
    print('unchanged:', ' '.join(test), 'passes', flush=True)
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
            r = play(tests(name)); v = verdict(tests(name), r)
            if v is None: print(name, 'NO RESULT', (r.stdout[-200:] + r.stderr[:200]).strip(), flush=True); bad += 1; continue
            out = r.stdout; killed = v is False
            how = 'differs in %d of 8 seeds' % out.count('DIFFERS') if 'DIFFERS' in out else ', '.join(l[5:].split(':')[0] for l in out.split('\n') if l.startswith('FAIL ')) or (r.stderr.strip().split('\n') or [''])[0][:80]
        except subprocess.TimeoutExpired:
            killed = True; how = 'does not end'
    finally:
        open(R + f, 'w').write(orig)
        for p in BUILT: open(R + p, 'wb').write(built[p])
    alive += not killed and name not in KNOWN
    print('%-22s %-8s %s (%.0f s)' % (name, 'killed' if killed else 'SURVIVED', how if killed else 'known: ' + KNOWN[name] if name in KNOWN else '', time.time() - t), flush=True)
print('mutants: %d survived, %d unusable' % (alive, bad))
sys.exit(1 if alive or bad else 0)
