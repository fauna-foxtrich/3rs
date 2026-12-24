# python3 3rs/tools/area4-mutants.py [name part ...]
# Each mutant takes one check of the area 4 fixes (3rs/diff/scenarios/area4.js) out of a copy of the tree; the
# differential, in Node, must then fail. Exits 1 if one survives. The worktree is not touched. JOBS=2 at once.
import concurrent.futures, os, re, shutil, subprocess, sys, tempfile
R = os.path.abspath(os.path.join(os.path.dirname(__file__), '../..'))
A, C, G, H, J = 'src/wasm/anim.js', 'src/wasm/raycast.js', 'src/wasm/getters.js', 'src/wasm/shape.js', 'examples/jsm/wasm/parse.js'
M = {}
def m(name, f, a, b): M[name] = (f, a, b)
# f01
m('f01: storesOnly', A, 'if ( storesOnly( b ) === false ) {', 'if ( false ) {')
m('f01: matrixWorldNeedsUpdate', A, 'if ( d !== undefined && d.set !== undefined && d.set !== needsUpdateSetter() ) return false;', '')
m('f01: needsUpdate', A, "if ( ! Object.hasOwn( o, 'onBeforeCompile' ) ) return false; break;", 'break;')
m('f01: direct', A, "return d === undefined || 'value' in d || ( b.propertyName === 'visible' && d.set === stockVisibleSetter() );", 'return true;')
m('f01: direct, visible replaced', A, "( b.propertyName === 'visible' && d.set === stockVisibleSetter() )", "b.propertyName === 'visible'")
m('f01: visible stays in the kernel', A, "|| ( b.propertyName === 'visible' && d.set === stockVisibleSetter() );", ';')
m('f01: Vector3.fromArray', A, 'rp.isVector3 === true ? rp.fromArray !== stockVector3FromArray', 'rp.isVector3 === true ? false')
m('f01: root fromArray', A, "rootMethod( rp, 'fromArray' ) === false", 'false')
m('f01: root fromArray, own', A, 'return Object.hasOwn( o, name ) === false && ', 'return ')
m('f01: root fromArray, subclass', A, ' && Object.getPrototypeOf( p ) === Object.prototype', '')
m('f01: callbacks', A, 'if ( rp.isQuaternion === true || rp.isEuler === true ) {', 'if ( rp.isQuaternion === true || rp.isEuler === true ) { return true;')
m('f01: quaternion callback', A, 'rp === target.quaternion ? cb === target[ kQuatChange ]', 'rp === target.quaternion ? true')
m('f01: rotation callback', A, 'rp === target.rotation ? cb === rp[ kEOwn ] : false', 'rp === target.rotation ? true : false')
m('f01: another Euler', A, 'cb === rp[ kEOwn ] : false', 'cb === rp[ kEOwn ] : true')
m('f01: components', A, 'return other !== undefined && other.set === d.set; // the seam', 'return true; // the seam')
# f03, f04, f07
m('f03: position', C, '( position !== undefined && stockReads( position ) === false ) || ', '')
m('f03: index', C, ' || ( index !== null && stockReads( index ) === false )', '')
for k in 'XYZ': m('f03: get' + k, G, f'a.get{k} === p.get{k}', 'true')
m('f03: interleaved', G, 'a.isInterleavedBufferAttribute === true ? own.interleaved : own.plain', 'a.isInterleavedBufferAttribute === true ? { getX: a.getX, getY: a.getY, getZ: a.getZ } : own.plain')
m('f04: stride', C, 'c.stride !== attrStride( position ) || ', '')
m('f04: offset', C, ' || c.offset !== attrOffset( position )', '')
m('f07: extensible', 'src/wasm/stamp.js', 'if ( Object.isExtensible( owner ) === false ) return false;', "if ( Object.isExtensible( owner ) === false ) throw new TypeError( 'not extensible' );") # what an engine that keeps private fields off such objects does
# f06
LIVE = 'BAp = own.plain = accessors;'
m('f06: live prototype (geom)', 'src/wasm/geom.js', LIVE, 'own.plain = accessors; BAp = globalThis.__proto;')
m('f06: live prototype (plain getters)', 'src/core/BufferAttribute.js', 'geomBind( _stock );', 'geomBind( BufferAttribute.prototype );')
m('f06: live prototype (interleaved getters)', 'src/core/InterleavedBufferAttribute.js', 'own.interleaved = _stock;', 'own.interleaved = InterleavedBufferAttribute.prototype;')
m('f06: normalizeNormals', 'src/core/BufferGeometry.js', '=== _own.normalizeNormals;', '=== BufferGeometry.prototype.normalizeNormals;')
m('f06: Mesh.getVertexAttribute', 'src/wasm/pickrays.js', 'const three = own.mesh.getVertexAttribute,', 'const three = own.mesh.proto.getVertexAttribute,')
for k in ('getVertexPosition', 'applyBoneTransform'): m('f06: SkinnedMesh.' + k, 'src/objects/SkinnedMesh.js', '_stock.' + k, 'SkinnedMesh.prototype.' + k)
# f05
m('f05: stockPath', H, 'if ( stockPath( extrudePath ) === false && ( ns > 1 || ', 'if ( ( false || ')
m('f05: several shapes', H, 'stockPath( extrudePath ) === false && ( ns > 1 || ', 'stockPath( extrudePath ) === false && ( ')
m('f05: staged before', H, 'ns > 1 || stageShapes( shapes, curveSegments ) === false ) ) return null;', 'ns > 1 ) ) return null;')
for c in ('path.getSpacedPoints !== C_getSpacedPoints', 'path.computeFrenetFrames !== C_computeFrenetFrames || spacedMode', 'spacedMode( path, kind ) === 0 '): m('f05: ' + c, H, ' || ' + c, ' || spacedMode' if c.endswith('spacedMode') else ' ' if c[-1] == ' ' else '')
for c in ('path.getTangentAt === L3_getTangentAt', 'path.getTangent === L3_getTangent', 'path.getTangentAt === C_getTangentAt', 'path.getTangent === C_getTangent'): m('f05: ' + c, H, c, 'true')
m('f05: kind', H, 'if ( kind < 10 || path.getSpacedPoints', 'if ( path.getSpacedPoints')
# f08
m('f08: held from the start', J, '	held = true;\n\n	try {', '	try {')
m('f08: released after an error', J, '		if ( ! done ) parseRelease();', '')
# second reading
B, Q, P, X = 'src/wasm/batched.js', 'src/wasm/geom.js', 'src/wasm/pickrays.js', 'src/animation/AnimationMixer.js'
m('g4/f08: fresh views', B, ' || ( held[ k ] === views[ k ] && held[ k ].length === js[ k ].length )', '')
m('g4/f08: another size', B, ' && held[ k ].length === js[ k ].length )', ' )')
m('g4/f08: another texture', B, 'mesh._mergedDrawInstanceCounts, mesh._indirectTexture !== null ? mesh._indirectTexture.image.data : null ]', 'mesh._mergedDrawInstanceCounts, image.data ]')
m('g4/f15: catch', X, 'if ( kernelUpdate !== null ) mixerThrew( kernelUpdate );', '')
m('g4/f15: flush', A, 'export function mixerThrew( ms ) {\n\n	if ( nCmd > 0 ) flush();', 'export function mixerThrew( ms ) {\n')
m('g5/f09: busy', H, '		if ( busy === true ) { coverage.declined ++; return null; }\n', '')
m('g5/f09: open again after a throw', H, '		} finally {\n\n			busy = false;\n\n		}\n\n	};', '		} finally { if ( _n > 99 ) busy = false; }\n\n	};')
m('g5/f12: table from 0', H, ' || F64[ o ] !== 0 )', ' )')
m('g4/f17: busy', Q, '		if ( busy === true ) return count( no );\n', '')
for f in ('ShapeGeometry', 'ExtrudeGeometry'):
    for k, c in (('triangulateShape', '_stockTriangulate'), ('isClockWise', '_stockIsClockWise')): m(f'g4/f10: {f} {k}', f'src/geometries/{f}.js', f'ShapeUtils.{k} === {c} && ', '')
m('g4/f13: intersectTriangle', P, 'ray.intersectTriangle !== _stock.triangle || Vector3', 'Vector3')
m('g4/f13: fromBufferAttribute', P, 'ray.intersectTriangle !== _stock.triangle || Vector3.prototype.fromBufferAttribute !== _stock.read', 'ray.intersectTriangle !== _stock.triangle')
m('g4/f13: intersectSphere, batched', B, 'st === null || probe.raycast !== meshRaycast || Ray.prototype.intersectSphere !== rayIntersectSphere ||', 'st === null || probe.raycast !== meshRaycast ||')
m('g4/f13: intersectSphere, instanced', B, '	if ( probe.raycast !== meshRaycast || Ray.prototype.intersectSphere !== rayIntersectSphere ) return null;', '	if ( probe.raycast !== meshRaycast ) return null;')
# ('5/m05: transferred array', C, `pa.length === 0`: a shortcut only, raycast_build itself declines an index past the vertices)
m('g5/f08: dispose', 'src/objects/Skeleton.js', 'skeletonDispose( this );', '')

def run(name):
    d = tempfile.mkdtemp(prefix='area4-')
    try:
        shutil.copytree(f'{R}/src', f'{d}/src'); shutil.copytree(f'{R}/3rs/diff', f'{d}/3rs/diff'); shutil.copytree(f'{R}/3rs/gate/pages', f'{d}/3rs/gate/pages'); shutil.copy(f'{R}/package.json', d)
        os.makedirs(f'{d}/examples/jsm/loaders'); shutil.copytree(f'{R}/examples/jsm/wasm', f'{d}/examples/jsm/wasm'); shutil.copy(f'{R}/examples/jsm/loaders/OBJLoader.js', f'{d}/examples/jsm/loaders')
        if name != 'none':
            f, a, b = M[name]
            s = open(f'{d}/{f}').read()
            if s.count(a) < 1 or a == b: return name, None, 'PATTERN'
            if s.count(a) > 1 and f != 'src/objects/SkinnedMesh.js': return name, None, f'PATTERN x{s.count(a)}'
            open(f'{d}/{f}', 'w').write(s.replace(a, b))
        r = subprocess.run(['node', '3rs/diff/node-run.mjs', 'area4.js', '1'], cwd=d, capture_output=True, text=True)
        out = [l for l in (r.stdout + r.stderr).split('\n') if 'DIFFERS' in l or 'BIT-EXACT' in l or 'Error' in l]
        return name, None if r.returncode and not any('DIFFERS' in l for l in out) and 'scenarios/area4.js' not in r.stderr else r.returncode != 0, (out[-1] if out else '')[:200] # neither passed nor differed: no result
    finally: shutil.rmtree(d)

names = [n for n in M if not sys.argv[1:] or any(a in n for a in sys.argv[1:])]
bad = 0
if run('none')[1] is not False: sys.exit('the unchanged copy does not pass, no mutant was tried: ' + run('none')[2])
with concurrent.futures.ThreadPoolExecutor(int(os.environ.get('JOBS', '2'))) as ex:
    for name, caught, line in ex.map(run, ['none'] + names):
        ok = caught is False if name == 'none' else caught is True
        bad += not ok
        print(('ok      ' if ok else 'SURVIVED' if caught is False else 'ERROR   '), name, '::', re.sub(r'^.*?(DIFFERS|BIT)', r'\1', line), flush=True)
print(f'{len(names)} mutants, {bad} not as expected')
sys.exit(1 if bad else 0)
