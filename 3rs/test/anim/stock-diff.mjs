// The animation organs against the stock release itself, in Node, both trees in one process and driven alike:
// mixers, endings that change, setTime, uncaching, uncached actions that are played again, unsafe and missing properties, skinned bounds, additive clips. (The page modules
// beside this file compare the kernel with this tree's own JS, which a bad merge would change too.) Every part also counts what
// the kernel did, and fails when that is not what it should be: a kernel that hands work to JS stays right, and only gets slow (be11ccc
// did, and release 7 went out with it). The gate runs this (lib/anim-stock.mjs).
//   node 3rs/test/anim/stock-diff.mjs [seeds] [first seed] [--tree DIR] [--stock REF]
// --tree: the 3rs checkout to test (this one). --stock: the release's commit; else the tree's 3rs/stock.mjs says it, else r187. An unpacked
// stock tree can be given in STOCK_TREE. Exit 1 on any difference and on a share below its floor.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mixerWorld, SUITES } from './mixer-world.js';
import { rigFor } from './rig-core.js';
import { mulberry32 } from './util.js';
import { GRID, gridCase, walk } from './uncache-world.js';

const given = {}, numbers = [], argv = process.argv.slice( 2 );
while ( argv.length > 0 ) { const a = argv.shift(); if ( a === '--tree' || a === '--stock' ) given[ a.slice( 2 ) ] = argv.shift(); else if ( /^\d+$/.test( a ) ) numbers.push( Number( a ) ); else throw new Error( 'not understood: ' + a ); }
const [ seeds = 40, seed0 = 1 ] = numbers;
const tree = path.resolve( given.tree || path.join( path.dirname( fileURLToPath( import.meta.url ) ), '../../..' ) ), from = f => import( pathToFileURL( path.join( tree, f ) ) );
const STOCK_REF = given.stock || ( fs.existsSync( path.join( tree, '3rs/stock.mjs' ) ) ? ( await from( '3rs/stock.mjs' ) ).STOCK_REF : '7e89746a687b' );

// Of the tracks and bindings of a suite, the percentage the kernel does. The seeds are fixed, so the counts are too: measured with 40 seeds
// SHARES; more than 3 points less is a failure (as in the gate's coverage; other seeds differ by up to 1.5).
const SHARES = [ 98, 96, 98, 61 ], SLACK = 3;

function pristine() {

	if ( process.env.STOCK_TREE ) return process.env.STOCK_TREE;
	const dir = path.join( os.tmpdir(), '3rs-pristine-' + STOCK_REF + '-' + os.userInfo().uid );
	if ( fs.existsSync( path.join( dir, 'src/Three.js' ) ) ) return dir;
	const tmp = fs.mkdtempSync( dir + '-' );
	execFileSync( 'tar', [ 'x', '-C', tmp ], { input: execFileSync( 'git', [ '-C', tree, 'archive', STOCK_REF, 'src', 'package.json' ], { maxBuffer: 1 << 30 } ) } );
	try { fs.renameSync( tmp, dir ); } catch ( e ) { fs.rmSync( tmp, { recursive: true } ); if ( ! fs.existsSync( path.join( dir, 'src/Three.js' ) ) ) throw e; } // another run was first
	return dir;

}

const S = await import( pathToFileURL( path.join( pristine(), 'src/Three.js' ) ) );
globalThis.__3RS = { alwaysWasm: true };
const O = await from( 'src/Three.js' ), anim = await from( 'src/wasm/anim.js' ), clips = await from( 'src/wasm/clips.js' );

if ( S.REVISION !== O.REVISION ) throw new Error( `stock ${ STOCK_REF } is r${ S.REVISION }, this tree r${ O.REVISION }` );
const logged = []; // both sides' errors, compared
for ( const k of [ 'warn', 'error' ] ) console[ k ] = ( ...a ) => logged.push( k + ' ' + a.filter( x => typeof x === 'string' ).join( ' ' ) );
const said = () => logged.splice( 0 );

let failed = false;
const report = ( name, r ) => { if ( r.bad || r.ok === false ) failed = true; console.log( `${ r.bad || r.ok === false ? 'FAIL' : 'ok  ' } ${ name }: ${ r.numbers } values, ${ r.bad || 0 } different${ r.kernel ? '; ' + r.kernel : '' }${ r.first ? '\n     ' + r.first : '' }` ); };
const compare = ( r, a, b, where ) => {

	r.numbers += a.length;
	let at = a.length === b.length ? - 1 : 0;
	for ( let i = 0; at === - 1 && i < a.length; i ++ ) if ( ! Object.is( a[ i ], b[ i ] ) ) at = i;
	if ( at === - 1 ) return true;
	r.bad = ( r.bad || 0 ) + 1;
	r.first ??= `${ where } [${ at }]: r${ S.REVISION } ${ a[ at ] }, 3rs ${ b[ at ] } (lengths ${ a.length }, ${ b.length })`;
	return false;

};

// ---- mixers

const MS = mixerWorld( S ), MO = mixerWorld( O );

function uncache( w, x, r ) { // and ask for every action again, as the operations of mixer-world.js go on with them

	const roots = w.actions.map( a => a.getRoot() ), all = w.actions.map( a => [ a.getClip(), a.getRoot() === w.outer ? undefined : a.getRoot(), a.blendMode ] );
	if ( x < 0.5 ) w.mixer.uncacheRoot( roots[ Math.floor( r * roots.length ) ] ); else w.mixer.uncacheClip( all[ Math.floor( r * all.length ) ][ 0 ] );
	w.actions.forEach( ( a, i ) => { w.actions[ i ] = w.mixer.clipAction( ...all[ i ] ); } );

}

SUITES.forEach( ( suite, si ) => {

	const r = { numbers: 0 }, h0 = anim.coverage.handled, d0 = anim.coverage.declined, why0 = { ...anim.declineReasons };
	let updates = 0, events = 0, ended = 0;

	for ( let s = seed0; s < seed0 + seeds; s ++ ) {

		const seed = si * 100000 + s, a = MS.makeWorld( seed, suite.opt ), b = MO.makeWorld( seed, suite.opt ), sched = mulberry32( seed ^ 0xdeadbeef );
		said();

		for ( let f = 0; f < 120; f ++ ) {

			const nOps = f === 0 ? 3 : sched() < 0.3 ? 1 + Math.floor( sched() * 3 ) : 0, dt = MS.delta( sched ), deep = sched() < 0.15, x = sched(), y = sched(), z = sched();
			const out = [];

			for ( const [ M, w ] of [ [ MS, a ], [ MO, b ] ] ) {

				w.frame = f;
				let threw = null;
				try {

					for ( let k = 0; k < nOps; k ++ ) M.op( w );
					if ( x < 0.005 ) uncache( w, y, z );
					if ( x > 0.97 ) w.mixer.setTime( y * 4 ); else w.mixer.update( dt );

				} catch ( e ) { threw = e.message; } // stock does when an uncached action is played again
				if ( M === MO && threw !== null ) ended ++;
				out.push( [ threw, ...M.snapshot( w, deep ), ...w.events.splice( 0 ), ...said() ] );

			}

			updates ++;
			events += out[ 0 ].filter( v => typeof v === 'string' && v.includes( '@' ) ).length;
			if ( compare( r, out[ 0 ], out[ 1 ], `suite ${ si } seed ${ s } frame ${ f }` ) === false || out[ 0 ][ 0 ] !== null ) break;

		}

	}

	const handled = anim.coverage.handled - h0, declined = anim.coverage.declined - d0;
	const share = 100 * handled / ( handled + declined );
	r.ok = share >= SHARES[ si ] - SLACK;
	if ( r.ok === false ) r.first ??= `the kernel's share is ${ share.toFixed( 1 ) } %, and was ${ SHARES[ si ] } %`;
	r.kernel = `${ updates } updates, ${ events } events, ${ ended } worlds ended by three's own exception; kernel's share ${ share.toFixed( 1 ) } %: tracks and bindings done by it ${ handled }, by JS ${ declined } (${ Object.entries( anim.declineReasons ).map( ( [ k, n ] ) => k + ' ' + ( n - ( why0[ k ] || 0 ) ) ).join( ', ' ) })`;
	report( 'mixer, ' + suite.name, r );

} );

// ---- uncaching: every combination of uncache-world.js, then its steps in any order. The seeds in RARE each found something few others do.
// Stock's own exceptions are among the values, message and all, and the programs go on after them.

{

	const RARE = [ 5239, 8999, 24401, 30840, 35787, 40967, 42142, 44819, 50771 ];
	const r = { numbers: 0 }, h0 = anim.coverage.handled;
	let threw = 0, programs = 0;
	const both = ( f, where ) => { const [ a, b ] = [ S, O ].map( T => { const out = f( T ); return [ ...out, ...said() ]; } ); programs ++; if ( a.some( v => /^\w+Error: /.test( v ) ) ) threw ++; compare( r, a, b, where ); };
	for ( const v of GRID ) both( T => gridCase( T, v ), JSON.stringify( v ) );
	for ( const again of [ true, false ] ) for ( const s of [ ...RARE, ...Array.from( { length: seeds * 50 }, ( _, i ) => seed0 + i ) ] ) both( T => walk( T, s, again ), `walk ${ s }, ${ again }` );
	r.kernel = `${ programs } programs, stock throws in ${ threw }; tracks and bindings done by the kernel ${ anim.coverage.handled - h0 }`;
	r.ok = anim.coverage.handled > h0 && threw < programs * .6;
	report( 'uncaching', r );

}

// ---- endings that change (r188 finds the interval, and with it the tangents, anew), and the action stays the kernel's

{

	const r = { numbers: 0 }, h0 = anim.coverage.handled, d0 = anim.coverage.declined;
	let expected = 0, changes = 0;

	for ( let s = seed0; s < seed0 + seeds * 5; s ++ ) {

		const worlds = [ S, O ].map( T => {

			const rand = mulberry32( s ^ 0x9e3779b9 ), o = new T.Object3D(), tracks = [];
			for ( const [ prop, mode ] of [ [ 'position', T.InterpolateSmooth ], [ 'scale', T.InterpolateSmooth ], [ 'position', T.InterpolateLinear ], [ 'quaternion', T.InterpolateLinear ] ] ) {

				const n = 2 + Math.floor( rand() * 5 ), times = Array.from( { length: n }, ( _, i ) => ( i + rand() * 0.8 ) * 0.4 / n ), size = prop === 'quaternion' ? 4 : 3;
				tracks.push( new ( size === 4 ? T.QuaternionKeyframeTrack : T.VectorKeyframeTrack )( '.' + prop, times, Array.from( { length: n * size }, () => rand() * 2 - 1 ), mode ) );

			}

			const mixer = new T.AnimationMixer( o ), action = mixer.clipAction( new T.AnimationClip( 'c', 0.4, tracks ) ).play();
			return { T, rand, o, mixer, action };

		} );

		for ( let f = 0; f < 60; f ++ ) {

			const out = worlds.map( w => {

				const { T, rand, o, action } = w, before = JSON.stringify( action._interpolantSettings );
				const x = rand();
				if ( x < 0.15 ) action.setLoop( [ T.LoopOnce, T.LoopRepeat, T.LoopPingPong ][ Math.floor( rand() * 3 ) ], rand() < 0.7 ? Infinity : 2 );
				else if ( x < 0.25 ) { action.zeroSlopeAtStart = rand() < 0.5; action.zeroSlopeAtEnd = rand() < 0.5; }
				else if ( x < 0.35 ) action.reset().play();
				else if ( x < 0.4 ) action.timeScale = - action.timeScale;
				else if ( x < 0.43 ) w.mixer.setTime( rand() );
				const h = anim.coverage.handled;
				w.mixer.update( rand() * 0.05 );
				if ( T === O ) { if ( JSON.stringify( action._interpolantSettings ) !== before ) changes ++; if ( action.isRunning() ) { expected ++; if ( anim.coverage.handled - h !== 7 ) { r.ok = false; r.first ??= `seed ${ s } frame ${ f }: ${ anim.coverage.handled - h } of 4 tracks and 3 bindings in the kernel`; } } }
				return [ ...o.position, ...o.quaternion, ...o.scale, action.time, action._loopCount, ...said() ];

			} );
			if ( compare( r, ...out, `seed ${ s } frame ${ f }` ) === false ) break;

		}

	}

	if ( changes === 0 || anim.coverage.declined !== d0 ) r.ok = false;
	r.kernel = `endings changed ${ changes } times; tracks and bindings done by the kernel ${ anim.coverage.handled - h0 }, by JS ${ anim.coverage.declined - d0 }; all 4 in each of ${ expected } updates`;
	report( 'endings', r );

}

// ---- bindings r188 refuses, beside one it takes

{

	const r = { numbers: 0 }, h0 = anim.coverage.handled;
	const names = [ '.__proto__[x]', '.constructor[name]', '.prototype', '.userData[__proto__]', '.userData[constructor]', '.position[prototype]', '.material[__proto__].opacity', '.material.__proto__', '.userData[missing]', '.userData[there]', '.position[w]', '.position[y]', '.missing', '.morphTargetInfluences[9]', '.morphTargetInfluences[1]', '.scale[toString]' ];

	for ( const name of names ) {

		const out = [ S, O ].map( T => {

			const o = new T.Mesh( new T.BufferGeometry(), new T.MeshBasicMaterial() ), mixer = new T.AnimationMixer( o );
			o.morphTargetInfluences = [ 0, 0 ]; o.userData = { there: 1 };
			const out = [];
			try {

				mixer.clipAction( new T.AnimationClip( 'c', 1, [ new T.NumberKeyframeTrack( name, [ 0, 1 ], [ 2, 5 ] ), new T.VectorKeyframeTrack( '.scale', [ 0, 1 ], [ 1, 1, 1, 2, 3, 4 ] ) ] ) ).play();
				for ( let i = 0; i < 4; i ++ ) { mixer.update( 0.21 ); out.push( ...o.position, ...o.scale, ...o.morphTargetInfluences, JSON.stringify( o.userData ), String( Object.keys( o.position ) ), o.material.opacity ); }
				mixer.stopAllAction();

			} catch ( e ) { out.push( 'threw ' + e.constructor.name ); }
			return [ ...out, ...o.position, ...o.scale, JSON.stringify( o.userData ), ...said() ];

		} );
		compare( r, ...out, name );

	}

	r.ok = anim.coverage.handled > h0;
	r.kernel = `${ names.length } paths; tracks and bindings done by the kernel ${ anim.coverage.handled - h0 }`;
	report( 'refused paths', r );

}

// ---- skinned bounds

{

	const r = { numbers: 0 }, k0 = anim.stats.skinningWasm;
	let calls = 0, threw = 0;

	for ( let s = seed0; s < seed0 + seeds * 3; s ++ ) {

		const worlds = [ S, O ].map( T => {

			const rand = mulberry32( s ^ 0x51ed270b ), { makeRig, randTRS } = rigFor( T ), nBones = 2 + Math.floor( rand() * 60 ), n = s % 17 === 0 ? 0 : 1 + Math.floor( rand() * 300 );
			const { root, bones, skeleton } = makeRig( rand, nBones ), pos = new Float32Array( n * 3 ), weights = new Float32Array( n * 4 ), index = new [ Uint16Array, Uint8Array, Float32Array ][ s % 3 ]( n * 4 );
			for ( let i = 0; i < pos.length; i ++ ) pos[ i ] = rand() * 4 - 2;
			for ( let i = 0; i < weights.length; i ++ ) { index[ i ] = Math.floor( rand() * nBones ); weights[ i ] = rand() < 0.3 ? 0 : rand(); }
			if ( s % 11 === 3 && n > 4 ) { pos[ 4 ] = - 0; pos[ 7 ] = NaN; weights[ 9 ] = - 0; weights[ 14 ] = 1e30; }
			if ( s % 19 === 7 && n > 2 ) { index[ 5 ] = 200; weights[ 5 ] = 1; } // no such bone: throws
			const geometry = new T.BufferGeometry();
			geometry.setAttribute( 'position', new T.BufferAttribute( pos, 3 ) ); geometry.setAttribute( 'skinIndex', new T.BufferAttribute( index, 4 ) ); geometry.setAttribute( 'skinWeight', new T.BufferAttribute( weights, 4 ) );
			const mesh = new T.SkinnedMesh( geometry, new T.MeshBasicMaterial() );
			randTRS( rand, mesh ); root.add( mesh );
			if ( s % 5 === 0 ) { mesh.bindMode = T.DetachedBindMode; mesh.bind( skeleton, new T.Matrix4().makeRotationX( rand() ).setPosition( rand(), rand(), rand() ) ); } else mesh.bind( skeleton );
			if ( s % 7 === 2 ) skeleton.boneInverses[ 1 ].elements[ 7 ] = 0.3; // a w that is not 1 between the two products
			return { T, rand, root, bones, mesh, randTRS };

		} );

		for ( let f = 0; f < 3; f ++ ) {

			const out = worlds.map( ( { T, rand, root, bones, mesh, randTRS } ) => {

				for ( const b of bones ) if ( rand() < 0.5 ) randTRS( rand, b, 0.3 );
				root.updateMatrixWorld();
				try { mesh.computeBoundingBox(); mesh.computeBoundingSphere(); } catch ( e ) { if ( T === O ) threw ++; return [ e.constructor.name ]; }
				if ( T === O ) calls += 2;
				return [ ...mesh.boundingBox.min, ...mesh.boundingBox.max, ...mesh.boundingSphere.center, mesh.boundingSphere.radius ];

			} );
			compare( r, ...out, `seed ${ s } pose ${ f }` );

		}

	}

	// a patch of each method on the way is called
	const { mesh } = ( () => { const { root, skeleton } = rigFor( O ).makeRig( mulberry32( 1 ), 3 ), g = new O.BufferGeometry(); g.setAttribute( 'position', new O.Float32BufferAttribute( [ 1, 2, 3 ], 3 ) ); g.setAttribute( 'skinIndex', new O.Uint16BufferAttribute( [ 0, 1, 2, 0 ], 4 ) ); g.setAttribute( 'skinWeight', new O.Float32BufferAttribute( [ 0.5, 0.3, 0.2, 0 ], 4 ) ); const mesh = new O.SkinnedMesh( g ); root.add( mesh ); mesh.bind( skeleton ); return { mesh }; } )();
	const kDone = anim.stats.skinningWasm - k0;
	for ( const [ o, m ] of [ [ mesh, 'getVertexAttribute' ], [ mesh, 'getVertexPosition' ], [ mesh, 'applyBoneTransform' ], [ O.SkinnedMesh.prototype, 'getVertexAttribute' ], [ O.SkinnedMesh.prototype, 'applyBoneTransform' ], [ O.Mesh.prototype, 'getVertexAttribute' ], [ O.Mesh.prototype, 'getVertexPosition' ] ] ) {

		if ( S.Mesh.prototype[ m ] === undefined && S.SkinnedMesh.prototype[ m ] === undefined ) continue; // r187 has no getVertexAttribute

		const own = Object.hasOwn( o, m ), f = o[ m ];
		let n = 0;
		o[ m ] = function ( ...a ) { n ++; return f.apply( this, a ); };
		mesh.computeBoundingBox();
		if ( own ) o[ m ] = f; else delete o[ m ];
		if ( n !== 1 ) { r.ok = false; r.first ??= `a patched ${ m } was called ${ n } times`; }

	}

	if ( kDone !== calls || calls === 0 ) r.ok = false;
	r.kernel = `computed by the kernel ${ kDone } of ${ calls }; ${ threw } threw in both`;
	report( 'skinned bounds', r );

}

// ---- additive clips: cubic splines as GLTFLoader makes them, whose quaternion tangents r188 multiplies too

{

	const r = { numbers: 0 }, c0 = clips.coverage && clips.coverage.handled;
	const d0 = clips.coverage.declined;
	let spline = 0;

	for ( let s = seed0; s < seed0 + seeds * 3; s ++ ) {

		const out = [ S, O ].map( T => {

			const rand = mulberry32( s ^ 0x2545f491 ), n = rand() < 0.3 ? 1 + Math.floor( rand() * 4 ) : 20 + Math.floor( rand() * 400 );
			// GLTFCubicSplineInterpolant, enough of it: three values a key, the middle one the point
			class Spline extends T.Interpolant { copySampleValue_( i ) { const v = this.valueSize; for ( let k = 0; k < v; k ++ ) this.resultBuffer[ k ] = this.sampleValues[ i * v * 3 + v + k ]; return this.resultBuffer; } interpolate_( i1, t0, t, t1 ) { const v = this.valueSize, x = ( t - t0 ) / ( t1 - t0 ); for ( let k = 0; k < v; k ++ ) this.resultBuffer[ k ] = this.sampleValues[ ( i1 - 1 ) * v * 3 + v + k ] * ( 1 - x ) + this.sampleValues[ i1 * v * 3 + v + k ] * x; return this.resultBuffer; } }
			const times = Array.from( { length: n }, ( _, i ) => i / 30 );
			const track = ( C, name, size, cubic ) => {

				const t = new C( name, times, Array.from( { length: n * size * ( cubic ? 3 : 1 ) }, () => rand() * 2 - 1 ) );
				if ( cubic ) { t.createInterpolant = function ( result ) { return new Spline( this.times, this.values, this.getValueSize() / 3, result ); }; t.createInterpolant.isInterpolantFactoryMethodGLTFCubicSpline = true; }
				return t;

			};
			const cubic = rand() < 0.7;
			if ( cubic && T === O ) spline ++;
			const clip = new T.AnimationClip( 'c', - 1, [ track( T.QuaternionKeyframeTrack, 'a.quaternion', 4, cubic ), track( T.VectorKeyframeTrack, 'a.position', 3, cubic ), track( T.QuaternionKeyframeTrack, 'b.quaternion', 4, false ) ] );
			T.AnimationUtils.makeClipAdditive( clip, Math.floor( rand() * n * 1.2 ), clip, rand() < 0.8 ? 30 : 24 );
			return [ clip.blendMode, ...clip.tracks.flatMap( t => [ ...t.values ] ), ...said() ];

		} );
		compare( r, ...out, `seed ${ s }` );

	}

	r.kernel = `${ spline } clips with cubic splines; tracks done by the kernel ${ clips.coverage.handled - c0 }, by JS ${ clips.coverage.declined - d0 }`;
	r.ok = clips.coverage.handled > c0 && clips.coverage.declined - d0 === 0;
	report( 'additive clips', r );

}

console.log( failed ? `FAILED against r${ S.REVISION } (${ STOCK_REF })` : `all as r${ S.REVISION } (${ STOCK_REF })` );
process.exit( failed ? 1 : 0 );
