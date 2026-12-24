# python3 3rs/tools/clips-mutants.py [name part ...]
# Each mutant takes one check or one step of organ clips out of a copy of the tree; 3rs/diff/scenarios/clips.js must then
# fail. Exits 1 if one survives. JOBS (default 1), SEEDS (default 8). The Rust ones need cargo. The worktree is not touched.
import concurrent.futures, os, shutil, subprocess, sys, tempfile
R = os.path.abspath(os.path.join(os.path.dirname(__file__), '../..'))
C, K, U, A, RS = 'src/wasm/clips.js', 'src/animation/KeyframeTrack.js', 'src/animation/AnimationUtils.js', 'src/wasm/anim.js', '3rs/kernel/src/clips.rs'
M = {}
def m(name, f, a, b): M[name] = (f, a, b)

m('none: ready ignores the switch', C, 'organOff( organ ) === false && ', '')
m('sizes: none', C, 'times.length >= MIN_SUBCLIP || sizes.none', 'sizes.none')
m('floats: constructor', C, 'a instanceof Float32Array && a.constructor === Float32Array', '( a instanceof Float32Array || a instanceof Float64Array )')
m('memory: views of the wasm memory handed out (times)', C, 'times: MEM_F32.slice(', 'times: MEM_F32.subarray(')
m('memory: views of the wasm memory handed out (values)', C, 'values: MEM_F32.slice(', 'values: MEM_F32.subarray(')
m('memory: block freed before use', C, '		const result = fn( ptr );', '		slab.free( ptr ); const result = fn( ptr );')
m('retime: amount is a number', C, " || typeof x !== 'number'", '')
m('retime: step', C, 'clips_retime( p, n, step, x, op )', 'clips_retime( p, n, 1, x, op )')
m('valid: plain lists are not looked into', C, ': Array.isArray( values ) ? 0 : - 1;', ': 0;')
m('valid: values', C, '		if ( nv > 0 ) MEM_F32.set( values, o + n );\n', '		MEM_F32.fill( 0, o + n, o + n + nv );\n')
m('optimize: smooth', C, 'smooth ? 1 : 0', '0')
m('optimize: values copied back', C, '			values.set( MEM_F32.subarray( o + n, o + n + left * stride ) );\n', '')
m('optimize: loops run once', K, 'if ( lastIndex > 0 && done === false )', 'if ( lastIndex > 0 )')
m('subclip: start is a number', C, "		typeof start !== 'number' || ", '		')
m('subclip: empty tracks dropped', U, '			if ( kept.times === null ) continue;\n', '			if ( kept.times === null ) { tracks.push( track ); continue; }\n')
m('additive: patched product', C, ' || ( quaternion && Quaternion.multiplyQuaternionsFlat !== stockMultiplyFlat )', '')
m('additive: offset', C, 'v + offset * 4', 'v')
m('additive: quaternion', C, 'quaternion ? 0 : size )', 'size )')
m('order: numbers only (first pass)', C, "if ( typeof t !== 'number' || t !== t ) return declined();", '')
m('order: NaN (second pass)', C, "if ( typeof t !== 'number' || t !== t ) return false;", '')
m('order: read before the view is named', C, "			if ( typeof t !== 'number' || t !== t ) return false;\n			MEM_F64[ o + i ] = t;", '			const F = MEM_F64; F[ o + i ] = times[ i ];')
m('order: sorted shortcut', C, 'if ( t < last ) break;', 'if ( t + 1 < last ) break;')
m('weights: patched setter', C, 'attribute.setXYZW !== stockWrite[ w ] || ', '')
m('weights: kinds', C, 'array.constructor === Float32Array ? 0 : - 1;', '0;')
m('weights: normalized kinds', C, 'array.constructor === Uint16Array ? 65535 : - 1 )', '65535 )')
m('weights: offset', C, 'array.subarray( offset, offset + length )', 'array.subarray( 0, length )')
m('weights: stride', C, 'clips_weights( p, n, stride, max )', 'clips_weights( p, n, 4, max )')
m('pose: patched Matrix4', C, 'inverses.length < n || ! mathIsStock()', 'inverses.length < n')
m('pose: foreign bone', C, 'if ( b[ kForeign ] !== false || ownsTransform( b, true ) === false ) return false;', 'if ( ownsTransform( b, true ) === false ) return false;')
m('pose: own position', C, 'b.position[ kO ] === h.x && ', '')
m('pose: own scale', C, 'b.scale[ kO ] === h.x + XF_SCALE && ', '')
m('pose: callbacks and own rotation', C, ' && lazyEulerOk( b ) && //', ' && //')
m('pose: angles marked stale', C, '			eulerStale( b.rotation );\n', '')
m('pose: held parent outside', C, 'ok = ( isHandedOut( parent ) & HANDED_WORLD ) === 0 || bones.includes( parent );', 'ok = true;')
m('pose: held world, its own steps', C, '( ( held & HANDED_WORLD ) === 0 || plain( b[ kMatrixWorld ] ) ) && ', '')
m('pose: held local, its own steps', C, ' && ( ( held & HANDED_LOCAL ) === 0 || plain( b[ kMatrix ] ) )', '')
m('pose: held, single precision', C, 'Array.isArray( m.elements ) && ', '')
m('pose: held world', C, 'if ( ( held & HANDED_WORLD ) !== 0 )', 'if ( false )')
m('pose: held local', C, 'if ( ( held & HANDED_LOCAL ) !== 0 )', 'if ( false )')

m('rust: retime order', RS, 'f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(v, v));\n            let (lo, hi) = if op', 'f64x2_promote_low_f32x4(v);\n            let (lo, hi) = if op')
m('rust: valid, NaN at the end', RS, '        if *v.add(i) != *v.add(i) {\n            return 0;', '        if false {\n            return 0;')
m('rust: valid, order at the end', RS, '        if !(*t.add(i - 1) <= *t.add(i)) {', '        if false {')
m('rust: valid, NaN first', RS, 'n > 0 && *t != *t', 'false')
m('rust: optimize, neighbour before', RS, 'x != *p.add(j) || ', '')
m('rust: optimize, neighbour after', RS, ' || x != *q.add(j)', '')
m('rust: optimize, first pair', RS, ' && (i != 1 || time != *t)', '')
m('rust: optimize, same time', RS, 'time != *t.add(i + 1)', 'true')
m('rust: subclip, end excluded', RS, 'frame >= end', 'frame > end')
m('rust: order, stable in runs', RS, '.time > key.time', '.time >= key.time')
m('rust: order, stable in merges', RS, '(*a.add(l)).time <= ', '(*a.add(l)).time < ')
m('rust: weights, zero vector', RS, 's != f64::INFINITY', 'true')
m('rust: weights, rounding', RS, 'f64x2_ge(f64x2_sub', 'f64x2_gt(f64x2_sub')
m('rust: invert, singular', RS, 'if det == 0.0 {\n        core::ptr::write(out, [0.0; 16]);', 'if false {\n        core::ptr::write(out, [0.0; 16]);')
m('rust: decompose, singular', RS, 'if det == 0.0 {\n        core::ptr::write(s', 'if false {\n        core::ptr::write(s')
m('rust: decompose, mirrored', RS, '        sx = -sx;', '        sx = sx * 1.0;')
m('rust: decompose, second branch', RS, 'm11 > m22 && m11 > m33', 'false')
m('rust: decompose, third branch', RS, 'else if m22 > m33', 'else if false')
m('rust: pose, world version', RS, '            (*meta(i)).wv = (*meta(i)).wv.wrapping_add(1); // its children have to look\n', '')
m('rust: pose, D_TRS', RS, 'D_TRS | D_W;', 'D_W;')
m('rust: pose, D_W', RS, 'D_TRS | D_W;', 'D_TRS;')
m('rust: pose, any', RS, '    (*G).any = 1;\n', '')

# the wasm arriving late: these go through 3rs/diff/async.scenario.mjs in Chrome (GATE_CHROME or PUPPETEER_EXECUTABLE_PATH)
m('late: foreign bone', C, 'if ( b[ kForeign ] !== false || ownsTransform( b, true ) === false ) return false;', 'if ( ownsTransform( b, true ) === false ) return false;')
m('late: nobody asks whether the module is there', C, " && slab.organReady( 'anim', ANIM_WASM );", ';')
m('late: control', C, 'if ( b[ kForeign ] !== false || ownsTransform( b, true ) === false ) return false;', 'if ( b[ kForeign ] !== false || ownsTransform( b, true ) === false ) return false; /* control */')

# Tried, and survive because they cannot change a result: without settleTRS in posable() the address checks after it decline
# (stock's loop, slower); the local version clips_pose counts up has no reader yet (the seam asks every writer to count it);
# posable() turns away bones from before the kernel too (kForeign null), but would do them right: all their matrices count as held;
# subtractReference's `- offset * 2` only lets cubic-spline tracks through: with the whole stride its bounds check declines them.

def run(name):
    d = tempfile.mkdtemp(prefix='clips-')
    try:
        shutil.copytree(f'{R}/src', f'{d}/src'); shutil.copytree(f'{R}/3rs/diff', f'{d}/3rs/diff'); shutil.copytree(f'{R}/3rs/test', f'{d}/3rs/test'); shutil.copy(f'{R}/package.json', d)
        f, a, b = M[name]
        if f == RS:
            shutil.copytree(f'{R}/3rs/kernel', f'{d}/3rs/kernel', ignore=shutil.ignore_patterns('target')); shutil.copy(f'{R}/3rs/build.sh', f'{d}/3rs/'); os.makedirs(f'{d}/examples/jsm/wasm')
            s = open(f'{d}/3rs/build.sh').read().split('\nmodule core'); open(f'{d}/3rs/build.sh', 'w').write(s[0] + '\n' + next(l for l in s[1].split('\n') if l.startswith('module anim')) + '\n')
        s = open(f'{d}/{f}').read()
        if s.count(a) != 1 or a == b: return name, None, f'PATTERN x{s.count(a)}'
        open(f'{d}/{f}', 'w').write(s.replace(a, b))
        if f == RS:
            r = subprocess.run(['sh', '3rs/build.sh'], cwd=d, capture_output=True, text=True)
            if r.returncode: return name, None, 'BUILD ' + r.stderr[-400:]
        if name.startswith('late:'):
            os.symlink(f'{R}/node_modules', f'{d}/node_modules')
            env = {**os.environ, 'ASYNC_ONLY': 'clips-async.js', 'PORT': os.environ.get('PORT', '8963')}
            if 'GATE_CHROME' in env: env['PUPPETEER_EXECUTABLE_PATH'] = env['GATE_CHROME']
            for seed in ('933', '7'):
                r = subprocess.run(['node', '3rs/diff/gate-check.mjs', '3rs/diff/async.scenario.mjs'], cwd=d, capture_output=True, text=True, timeout=240, env={**env, 'ASYNC_SEED': seed})
                if r.returncode: return name, True, (r.stdout.strip() or r.stderr.strip())[:170]
            return name, False, r.stdout.strip()[:170]
        try: r = subprocess.run(['node', '3rs/diff/node-run.mjs', 'clips.js', os.environ.get('SEEDS', '8')], cwd=d, capture_output=True, text=True, timeout=240)
        except subprocess.TimeoutExpired: return name, True, 'never ended'
        bad = [l for l in (r.stdout + r.stderr).split('\n') if 'DIFFERS' in l or 'Error' in l]
        return name, r.returncode != 0, bad[0][:170] if bad else ''
    finally: shutil.rmtree(d, ignore_errors=True)

# the copy itself, with a change that means nothing, must pass: else every mutant below looks caught
m('control: js', C, 'const ready = organ =>', '/* control */ const ready = organ =>')
m('control: rust', RS, 'D_TRS | D_W;', 'D_TRS | D_W; // control')
for c in ('control: js', 'control: rust', 'late: control'):
    n, caught, why = run(c)
    if caught is not False: sys.exit(f'{n} does not pass, nothing below would mean anything: {why}')
    del M[c]
print('controls pass', flush=True)

names = [n for n in M if len(sys.argv) < 2 or any(p in n for p in sys.argv[1:])]
survived = 0
with concurrent.futures.ThreadPoolExecutor(int(os.environ.get('JOBS', '1'))) as ex:
    for n, caught, why in ex.map(run, names):
        if not caught: survived += 1
        print(('caught  ' if caught else 'BROKEN  ' if caught is None else 'SURVIVED'), n, '|', why, flush=True)
print(f'{len(names) - survived} of {len(names)} caught'); sys.exit(1 if survived else 0)
