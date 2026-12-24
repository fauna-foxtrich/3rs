# python3 3rs/tools/anim-patch-mutants.py [name part ...]
# Each mutant takes one check of 3rs/reports/anim-patch.md out of a copy of src/; the anim-patch or the keyframes-held
# differential (in Node, 3rs/diff/node-run.mjs) must then fail. Exits 1 if one survives. The worktree is not touched.
import concurrent.futures, os, re, shutil, subprocess, sys, tempfile
R = os.path.abspath(os.path.join(os.path.dirname(__file__), '../..'))
A, P, X, K, T, S, Q = 'src/wasm/anim.js', 'src/animation/PropertyMixer.js', 'src/animation/AnimationMixer.js', 'src/animation/KeyframeTrack.js', 'src/animation/AnimationAction.js', 'src/wasm/slab.js', 'src/animation/PropertyBinding.js'
src = open(f'{R}/{A}').read()
M = {}

# every compare in AnimationMixer.update, every entry of protosNow(), every compare of verifyBindings()
mix = open(f'{R}/{X}').read()
body = mix[mix.index('		if ( ( P.seen === null'):mix.index(' ) === false ) protosMoved();')]
for c in re.findall(r'(P\.\S+ === [\w.]+)', body): M['update: ' + c] = (X, body, body.replace(c + ' ', 'true ') if c + ' ' in body else body[:-len(c)] + 'true')
for i in range(25): M[f'protosNow: entry {i}'] = (A, 'if ( same( now, stockSteps ) )', f'if ( now.every( ( f, i ) => i === {i} || f === stockSteps[ i ] ) )')
body = src[src.index('		if ( s !== undefined && s.setValue'):src.index('		pm[ kSnap ] = {')]
for c in re.findall(r's\.\w+ === [\w.]+', body): M['binding: ' + c] = (A, body, body.replace(c, 'true'))

def m(name, f, a, b): M[name] = (f, a, b)
m('update: protosMoved', X, ' ) === false ) protosMoved();', ' ) === false ) ;')
m('begin: verifyBindings', A, '	if ( ms.loose ) verifyBindings( ms );\n	ms.prev', '	ms.prev')
m('listener: protosMoved', A, '	protosMoved();\n	if ( ms.loose ) verifyBindings( ms );\n\n}', '	if ( ms.loose ) verifyBindings( ms );\n\n}')
m('listener: verifyBindings', A, '	protosMoved();\n	if ( ms.loose ) verifyBindings( ms );\n\n}', '	protosMoved();\n\n}')
m('protosMoved: kfGen', A, '	kfGen ++;\n	wbGen ++;', '	wbGen ++;')
m('protosMoved: wbGen', A, '	kfGen ++;\n	wbGen ++;', '	kfGen ++;')
m('protosMoved: restored', A, '		protos.seen = null; // restored', '		return;')
m('verify: replaced PropertyMixer in an action', A, 'if ( pms[ j ] !== seen[ j ] )', 'if ( false )')
m('verify: gen', A, '	if ( moved ) ms.gen ++;', '')
m('verify: decided again', A, '		pm[ kWB ] = undefined;\n		moved = true;', '		moved = true;')
m('hand-out: _interpolants getter', T, '		interpolantsHandedOut( this );\n		return', '		return')
m('hand-out: _interpolants setter', T, '		if ( this[ kInterpolants ] !== undefined ) interpolantsHandedOut( this ); // not the constructor\'s\n', '')
m('hand-out: _propertyBindings', T, '		mixerHandedOut( this._mixer );\n		return', '		return')
m('hand-out: _bindings', X, '		mixerHandedOut( this );\n		return this[ kBindings ];', '		return this[ kBindings ];')
m('hand-out: _bindingsByRootAndName', X, '		mixerHandedOut( this );\n		return this[ kBindingsByRoot ];', '		return this[ kBindingsByRoot ];')
m('interpolants: tracks stay in JS', A, '	if ( action[ kALoose ] === true ) return - 1;\n', '')
m('interpolants: state written back', A, '	if ( at !== undefined && at.live ) writeBack( action, at ); // the table is built again at the next update', '	if ( at !== undefined ) at.live = false;')
m('interpolants: repointed', A, '	if ( action[ kAGen ] !== memGen && action[ kAGen ] !== undefined ) repointResults( action );\n', '')
m('interpolants: values retired', A, 'retireKeyframes( interpolant.sampleValues );', '')
m('interpolants: times retired', A, 'retireKeyframes( interpolant.parameterPositions );', '')
m('interpolants: pending commands run first', A, '	if ( nCmd > 0 ) flush();\n	const at = action[ kAT ];', '	const at = action[ kAT ];')
m('interpolants: user factory', A, '	if ( track !== undefined && track.getInterpolation() === undefined ) return - 1;', '')
m('settings: the captured object', A, 'const settings = at.settings;', 'const settings = action._interpolantSettings;')
m('keyframes: times', K, 'return keyframesHandedOut( this[ kTimes ] );', 'return this[ kTimes ];')
m('keyframes: values', K, 'return keyframesHandedOut( this[ kValues ] );', 'return this[ kValues ];')
m('keyframes: retired', A, '	keyframes.set( array, 0 );\n', '')
m('loose: constructor times', K, '		if ( this[ kTimes ] === times ) keyframesHandedOut( times ); // 3rs: the caller\'s own arrays, not converted ones\n', '')
m('loose: constructor values', K, '		if ( this[ kValues ] === values ) keyframesHandedOut( values );\n', '')
m('loose: assigned times', K, 'this[ kTimes ] = keyframesHandedOut( v );', 'this[ kTimes ] = v;')
m('loose: assigned values', K, 'this[ kValues ] = keyframesHandedOut( v );', 'this[ kValues ] = v;')
m('loose: tables already built', A, '		if ( nCopies > 0 && keyframes.get( array ) > 0 ) kfGen ++; // the tables that play it have to know\n', '')
m('loose: refreshed', A, '		if ( at.loose !== null ) refreshLoose( at.loose, clipTime );\n', '')
m('loose: times refreshed', A, '		if ( i > 0 ) f32[ pt + i - 1 ] = times[ i - 1 ];\n		if ( i < n ) f32[ pt + i ] = times[ i ];\n', '')
m('loose: values refreshed', A, 'stride: loose.has( interpolant.sampleValues ) ? interpolant.valueSize : 0 }', 'stride: 0 }')
m('loose: times out of order', A, '					f32.set( times, pt ); f32.set( values, u32[ e4 + 1 ] >>> 2 );\n', '')
m('loose: cubic in JS', A, 'times.length < 2 || loose.has( times ) || loose.has( values ) ) return - 2;', 'times.length < 2 ) return - 2;')
m('loose: three\'s own edits', A, '	F32.set( array, off >>> 2 );\n', '')
m('arrays: only if changed', A, '			if ( U8[ s.changed ] === 0 ) continue;\n', '')
m('arrays: one element', A, '			if ( s.index !== - 1 ) array[ s.index ] = F64[ from ];\n			else for', '			for')
m('arrays: matrixWorldNeedsUpdate', A, 'NO_SLOT : b.targetObject[ kI ];', 'NO_SLOT : NO_SLOT;')
m('arrays: another length', A, 'array.length !== pm.valueSize', 'false')
m('arrays: order against JS bindings on arrays', A, ' || ( stores.length > 0 && ( Array.isArray( b.resolvedProperty ) || ArrayBuffer.isView( b.resolvedProperty ) ) )', '')
m('arrays: patched apply', A, 'evaluable( pm ) === false || pm.apply !== stockPM.apply || Object.getPrototypeOf( b ) !== PropertyBindingPrototype ) return null', 'evaluable( pm ) === false || Object.getPrototypeOf( b ) !== PropertyBindingPrototype ) return null')
m('keyframes: tables rebuilt', A, 'at.gen !== ms.gen + kfGen )', 'at.gen - ms.gen < 1 )')
m('keyframes: pending commands run first', A, '	if ( nCmd > 0 ) flush(); // a pending command reads it\n', '')
m('keyframes: factories do not retire', A, '	making = true;\n\n	try {', '	making = false;\n\n	try {')
m('keyframes: getValueSize does not retire', K, 'return this[ kValues ].length / this[ kTimes ].length;', 'return this.values.length / this.times.length;')
m('keyframes: clone does not retire', K, 'const values = this[ kValues ].slice();', 'const values = this.values.slice();')
m('keyframes: resetDuration does not retire', 'src/animation/AnimationClip.js', 'track[ kTimes ] || track.times', 'track.times')
m('stats do not hand out', X, 'return scope[ kBindings ].length;', 'return scope._bindings.length;')
m('buffer replaced', P, '		bufferReplaced( this );\n', '')
m('quaternion: hook', S, '			if ( _rebindHook !== null ) _rebindHook( this ); // a mixer may be driving it\n', '')
m('quaternion: owed angles', S, '			settleEuler( this );\n			if ( _rebindHook', '			if ( _rebindHook')
m('detached: settled before binding', A, '		if ( handle.t !== null ) settleTRS( handle ); // the kernel writes there from now on\n', '')
m('quaternion: bindings decided again', A, '	if ( ms.wbGen === wbGen ) return;', '	return;')
m('apply table: wbGen', A, ' || ms.wbGen !== wbGen )', ' )')
m('decide: apply', A, 'pm.apply !== stockPM.apply || stockMixing( pm ) === false ) break decide;', 'stockMixing( pm ) === false ) break decide;')
m('decide: mixing (apply)', A, 'pm.apply !== stockPM.apply || stockMixing( pm ) === false ) break decide;', 'pm.apply !== stockPM.apply ) break decide;')
m('decide: accumulate', A, 'pm.accumulate === stockPM.accumulate && ', '')
m('decide: accumulateAdditive', A, 'pm.accumulateAdditive === stockPM.accumulateAdditive && stockMixing', 'stockMixing')
m('decide: mixing (tracks)', A, 'pm.accumulateAdditive === stockPM.accumulateAdditive && stockMixing( pm )', 'pm.accumulateAdditive === stockPM.accumulateAdditive')
m('order: patched apply conflicts', A, 'js[ i ].apply !== stockPM.apply || ', '')
m('order: patched setter conflicts', A, ' || ( b.setValue !== stockSetValue && b.setValue !== stockUnbound && ownSetter( b ) === false )', '')

# these are for the part `uncaching` of 3rs/test/anim/stock-diff.mjs
m('uncaching: a hole in the list', A, 'bindings[ i ] === undefined || bindings[ i ]._cacheIndex !== i ||', 'bindings[ i ] !== undefined &&')
m('uncaching: a binding twice in the list', A, 'bindings[ i ]._cacheIndex !== i || ', '')
m('uncaching: a binding nobody has bound', A, ' || bindings[ i ].binding.setValue === stockUnbound ) {', ' ) {')
m('uncaching: evicted while its action was not listed', A, '=== pm.buffer[ kPMAt ] ) interpolants[ j ].resultBuffer = pm.buffer;', '=== pm.buffer[ kPMAt ] ) ;')
m('uncaching: the table of an action bound again', A, '		if ( at.live ) writeBack( action, at );\n		action[ kAGen ] = undefined;', '		action[ kAGen ] = undefined;')
m('uncaching: holes, bindings decided again', A, 'for ( const pm of ms.mixer[ kBindings ] ) if ( pm ) again( pm );', 'for ( const pm of ms.mixer[ kBindings ] ) again( pm );')

def run(name):
    d = tempfile.mkdtemp(prefix='animpatch-')
    try:
        shutil.copytree(f'{R}/src', f'{d}/src'); shutil.copytree(f'{R}/3rs/diff', f'{d}/3rs/diff'); shutil.copytree(f'{R}/3rs/gate/pages', f'{d}/3rs/gate/pages'); shutil.copy(f'{R}/package.json', d)
        if name != 'none':
            f, a, b = M[name]
            s = open(f'{d}/{f}').read()
            if s.count(a) != 1 or a == b: return name, None, f'PATTERN x{s.count(a)}'
            open(f'{d}/{f}', 'w').write(s.replace(a, b))
        if name.startswith('uncaching'):
            ref = re.search(r"STOCK_REF = '(\w+)'", open(f'{R}/3rs/stock.mjs').read()).group(1)
            r = subprocess.run(['node', f'{R}/3rs/test/anim/stock-diff.mjs', '--tree', d, '--stock', ref], cwd=R, capture_output=True, text=True)
            return name, r.returncode != 0, ' / '.join(l for l in (r.stdout + r.stderr).split('\n') if 'FAIL ' in l or 'Error' in l)[:200]
        for scenario in ['anim-patch.js', 'keyframes-held.js', 'morph-apply.js']:
            r = subprocess.run(['node', '3rs/diff/node-run.mjs', scenario, os.environ.get('SEEDS', '1')], cwd=d, capture_output=True, text=True)
            if r.returncode != 0: break
        out = [l for l in (r.stdout + r.stderr).split('\n') if ( 'anim-patch' in l or 'keyframes-held' in l or 'morph-apply' in l ) and 'file://' not in l and 'throw' not in l or 'Error' in l]
        return name, r.returncode != 0, (out[-1] if out else '')[:200]
    finally: shutil.rmtree(d)

names = [n for n in M if not sys.argv[1:] or any(a in n for a in sys.argv[1:])]
bad = 0
with concurrent.futures.ThreadPoolExecutor(int(os.environ.get('JOBS', '2'))) as ex:
    for name, caught, line in ex.map(run, ['none'] + names):
        ok = caught is False if name == 'none' else caught is True
        bad += not ok
        print(('ok      ' if ok else 'SURVIVED' if caught is False else 'ERROR   '), name, '::', re.sub(r'^.*?(DIFFERS|BIT)', r'\1', line), flush=True)
print(f'{len(names)} mutants, {bad} not as expected')
sys.exit(1 if bad else 0)
