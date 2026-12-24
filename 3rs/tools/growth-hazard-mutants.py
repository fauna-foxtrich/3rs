# python3 3rs/tools/growth-hazard-mutants.py [name ...]   (PORT env, default GATE_PORT + 2)
# Each mutant undoes one fix of 3rs/reports/growth-hazards.md; the growth-hazards differential (mixer-growth for those of anim) must then fail
# (a crash, a self-check, or records that differ). The file is restored after each run.
import subprocess, sys, os
R=os.path.abspath(os.path.join(os.path.dirname(__file__), '../..')) + '/'
M = {
 'cull-syncInputs-retry': ('src/wasm/cull.js', [("good = slab.generation === g0;", "good = true;")]),
 'shadow-walkInputs-retry': ('src/wasm/shadow.js', [("	if ( slab.generation !== g0 ) {\n\n		shadowStats.regrows ++;", "	if ( false ) {\n\n		shadowStats.regrows ++;")]),
 # (gone with their code: the slot read early in the shadow walk and in cont(), which now ask the object; the second resyncRows of submit, which now reads the live arrays;
 # cont()'s views after a setup: where user code ran in it the run ends there, before they are used)
 'shadow-cont-depthmat-refresh': ('src/wasm/shadow.js', [("			if ( slab.generation !== gen ) { U32 = slab.U32; U8 = slab.U8; F = slab.F64; gen = slab.generation; }\n\n		}\n\n		mvPublishShadowAt( object, b );", "\n		}\n\n		mvPublishShadowAt( object, b );")]),
 'submit-replay-view': ('src/wasm/submit.js', [("		const ce = camera.matrixWorldInverse.elements, mask = cl.mask | 0, F64 = MEM_F64;", "		const F64 = MEM_F64, ce = camera.matrixWorldInverse.elements, mask = cl.mask | 0;")]),
 'raycast-side-fresh': ('src/wasm/raycast.js', [("		for ( let r = 0; r < nr; r ++ ) {\n\n			const m = material[ groups[ c.rangeGroup[ r ] ].materialIndex ];", "		const U8 = slab.U8;\n		for ( let r = 0; r < nr; r ++ ) {\n\n			const m = material[ groups[ c.rangeGroup[ r ] ].materialIndex ];"), ("			slab.U8[ modesPtr + r ] = side", "			U8[ modesPtr + r ] = side")]),
 'raycast-busy': ('src/wasm/raycast.js', [("	if ( busy === true ) { stats.stock ++;", "	if ( false ) { stats.stock ++;")]),
 'shape-onGrow': ('src/wasm/shape.js', [("	if ( viewsFollow === false ) { viewsFollow = true; slab.onGrow( takeViews ); }\n", "")]),
 'shape-extrude-locals': ('src/wasm/shape.js', [("						const x = v.x, y = v.y, z = v.z;\n						F64[ o ] = x; F64[ o + 1 ] = y; F64[ o + 2 ] = z;", "						F64[ o ] = v.x; F64[ o + 1 ] = v.y; F64[ o + 2 ] = v.z;")]),
 'shape-area-locals': ('src/wasm/shape.js', [("		const p = contour[ i ], x = p.x, y = p.y;\n		F64[ o ] = x; F64[ o + 1 ] = y;", "		F64[ o ] = contour[ i ].x; F64[ o + 1 ] = contour[ i ].y;")]),
 'anim-interpolant-stays': ('src/wasm/anim.js', [("			if ( kind === - 1 ) evict( pm, ms, AWAY );\n", ""), ("	interpolantsReachable( action );\n	repointResults", "	repointResults")]),
 'anim-binding-stays': ('src/wasm/anim.js', [("if ( reachable( pm ) ) evict( pm, ms, AWAY ); js.push", "js.push")]),
 'anim-store-stale-view': ('src/wasm/anim.js', [("from = s.from + ( accuIndex + 1 ) * n;", "from = s.from + ( accuIndex + 1 ) * n, f64 = F64;"), ("array[ k ] = F64[ from + k ];", "array[ k ] = f64[ from + k ];")]),
 'anim-off-path': ('src/wasm/anim.js', [("		if ( action[ kAWasm ] === true ) { for", "		if ( false ) { for")]),
}
only = sys.argv[1:] or list(M)
def play(scenario):
    r = subprocess.run(['node', '3rs/diff/run.mjs', '--seeds=1', '--entry=/src/Three.js', '--cfg={"alwaysWasm":true,"raycastMinTriangles":0}', scenario],
                       cwd=R, capture_output=True, text=True, env={**os.environ, 'PORT': os.environ.get('PORT') or str(int(os.environ.get('GATE_PORT', '8730')) + 2)})
    return r.stdout + r.stderr
# the unchanged tree must pass here, or no verdict below means anything
for scenario in ('mixer-growth.js', 'growth-hazards.js'):
    if '| BIT-EXACT' not in (out := play(scenario)): sys.exit(f'{scenario}: the unchanged tree does not pass, no mutant was tried: {out[-400:]}')
print('unchanged: passes', flush=True)
bad = 0
for name in only:
    f, reps = M[name]
    p = R + f
    orig = open(p).read()
    s = orig
    ok = True
    for a, b in reps:
        if s.count(a) != 1: print(name, 'PATTERN NOT UNIQUE/FOUND', s.count(a), repr(a[:60])); ok = False; break
        s = s.replace(a, b)
    if not ok: bad += 1; continue
    open(p, 'w').write(s)
    scenario = 'mixer-growth.js' if name.startswith('anim-') else 'growth-hazards.js'
    try:
        out = play(scenario)
    finally:
        open(p, 'w').write(orig)
    line = [l for l in out.split('\n') if l.startswith(scenario[:-3] + ' |')]
    bad += not ('DIFFERS' in ''.join(line) or ('TypeError' in out and not line)) # (the unchanged tree got through: a TypeError is the mutant's)
    first = [l for l in out.split('\n') if 'first:' in l or 'Error' in l]
    print(name, '::', (line[0].split('|')[4:7] if line else 'NO RESULT'), (line[0].split('|')[-1] if line else ''), '::', (first[0].strip()[:220] if first else ''))
print(f'{len(only) - bad} of {len(only)} caught')
sys.exit(1 if bad else 0)
