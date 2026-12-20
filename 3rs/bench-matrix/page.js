// Runs inside Chrome. Loads every variant (a three tree + a globalThis.__3RS config) into this ONE page, each as
// its own module graph, and interleaves them round-robin on every benchmark, so that machine load hits all
// variants alike. Reports min and median per benchmark per variant (min is the number to trust on a busy box).
//   ?variants=[{name,root,cfg}]  &parts=tree,user,plain,construct  &rounds=5  &task=speed
const qs = new URLSearchParams( location.search );
const parts = ( qs.get( 'parts' ) || 'tree,user,plain,construct' ).split( ',' );
const ROUNDS = Number( qs.get( 'rounds' ) || 5 );
const variants = JSON.parse( qs.get( 'variants' ) );

const sleep = ms => new Promise( r => setTimeout( r, ms ) );
const median = a => { const s = Float64Array.from( a ).sort(); return s[ s.length >> 1 ]; };
const use = v => { globalThis.__3RS = v.cfg; };

function rng( seed ) { // mulberry32

	return () => {

		seed |= 0; seed = seed + 0x6D2B79F5 | 0;
		let t = Math.imul( seed ^ seed >>> 15, 1 | seed );
		t = t + Math.imul( t ^ t >>> 7, 61 | t ) ^ t;
		return ( ( t ^ t >>> 14 ) >>> 0 ) / 4294967296;

	};

}

function randomize( o, r ) {

	o.position.set( r() * 200 - 100, r() * 200 - 100, r() * 200 - 100 );
	o.rotation.set( r() * 7 - 3.5, r() * 7 - 3.5, r() * 7 - 3.5 );
	o.scale.set( 0.5 + r(), 0.5 + r(), r() < 0.05 ? - 1 - r() : 0.5 + r() );

}

function buildFlat( T, n ) {

	const r = rng( 7 ); const root = new T.Object3D(); const nodes = [];
	for ( let i = 0; i < n; i ++ ) { const o = new T.Object3D(); randomize( o, r ); root.add( o ); nodes.push( o ); }
	return { root, nodes };

}

function buildDeep( T, n, depth ) {

	const r = rng( 7 ); const root = new T.Object3D(); const nodes = [];
	for ( let i = 0; i < n; i += depth ) {

		let p = root;
		for ( let d = 0; d < depth && i + d < n; d ++ ) { const o = new T.Object3D(); randomize( o, r ); p.add( o ); nodes.push( o ); p = o; }

	}

	return { root, nodes };

}

const out = { crossOriginIsolated, rounds: ROUNDS, variants: variants.map( v => ( { name: v.name, root: v.root, cfg: v.cfg } ) ), rows: {} };

// bench = { name, samples, warm, prep?( state, sampleIndex ), run( state ) }; states[ v ] is that variant's state
async function measure( group, benches, states ) {

	for ( const b of benches ) {

		const times = variants.map( () => [] );
		const frame = variants.map( () => 0 );
		const crossings = variants.map( () => 0 );

		for ( let round = - 1; round < ROUNDS; round ++ ) { // round -1 is warm-up

			for ( let vi = 0; vi < variants.length; vi ++ ) {

				const v = variants[ vi ], st = states[ vi ];
				use( v );
				const n = round < 0 ? b.warm : b.samples;
				const c0 = v.slab && v.slab.slab ? v.slab.slab.crossings : 0;
				for ( let s = 0; s < n; s ++ ) {

					if ( b.prep ) b.prep( st, frame[ vi ] ++ );
					const t0 = performance.now();
					b.run( st );
					const t1 = performance.now();
					if ( round >= 0 ) times[ vi ].push( t1 - t0 );

				}

				if ( round >= 0 && v.slab && v.slab.slab ) crossings[ vi ] += ( v.slab.slab.crossings - c0 ) / n;

			}

			await sleep( 0 );

		}

		out.rows[ group + ' ' + b.name ] = variants.map( ( v, vi ) => ( { min: Math.min( ...times[ vi ] ), median: median( times[ vi ] ), crossings: v.slab && v.slab.slab ? crossings[ vi ] / ROUNDS : null } ) );

	}

}

let sink = 0;

async function speed() {

	for ( const v of variants ) {

		use( v );
		v.T = await import( `/${v.root}@${encodeURIComponent( v.name )}/src/Three.Core.js` );
		v.slab = await import( `/${v.root}@${encodeURIComponent( v.name )}/src/wasm/slab.js` ).catch( () => null ); // absent in stock

	}

	// ---- whole-tree update -------------------------------------------------------------------
	if ( parts.includes( 'tree' ) ) {

		const configs = [ [ 'flat10k', T => buildFlat( T, 10000 ) ], [ 'flat100k', T => buildFlat( T, 100000 ) ], [ 'deep100k_d20', T => buildDeep( T, 100000, 20 ) ] ];

		for ( const [ name, make ] of configs ) {

			const build = variants.map( () => 0 );
			const states = variants.map( ( v, vi ) => { use( v ); const t0 = performance.now(); const tree = make( v.T ); build[ vi ] = performance.now() - t0; tree.root.updateMatrixWorld(); tree.extra = new v.T.Object3D(); return tree; } );
			out.rows[ name + ' build' ] = build.map( b => ( { min: b, median: b, crossings: null } ) );
			const big = states[ 0 ].nodes.length > 20000;
			const S = big ? 12 : 60, W = big ? 6 : 40;
			const move = pct => ( st, f ) => { const step = Math.round( 100 / pct ), nodes = st.nodes; for ( let i = f % step; i < nodes.length; i += step ) nodes[ i ].position.x += 0.01; };
			// exposed: every node's matrixWorld is read through the public getter each frame, as the stock renderer does
			const expose = st => { const nodes = st.nodes; let s = 0; for ( let i = 0; i < nodes.length; i ++ ) s += nodes[ i ].matrixWorld.elements[ 12 ]; sink += s; };
			const upd = st => st.root.updateMatrixWorld();
			await measure( name, [
				{ name: 'moved100', samples: S, warm: W, prep: move( 100 ), run: upd },
				{ name: 'moved10', samples: S, warm: W, prep: move( 10 ), run: upd },
				{ name: 'moved1', samples: S, warm: W, prep: move( 1 ), run: upd },
				{ name: 'moved0', samples: S, warm: W, run: upd },
				{ name: 'afterTopologyChange', samples: S, warm: W, prep: ( st, f ) => { if ( f & 1 ) st.root.remove( st.extra ); else st.root.add( st.extra ); }, run: upd },
				{ name: 'exposed moved100', samples: S, warm: W, prep: ( st, f ) => { move( 100 )( st, f ); expose( st ); }, run: upd },
				{ name: 'exposed moved10', samples: S, warm: W, prep: ( st, f ) => { move( 10 )( st, f ); expose( st ); }, run: upd },
				{ name: 'exposed moved0', samples: S, warm: W, prep: expose, run: upd },
			], states );
			states.length = 0;
			await sleep( 50 );

		}

	}

	// ---- ordinary user code over 100k objects --------------------------------------------------
	if ( parts.includes( 'user' ) ) {

		const states = variants.map( v => {

			use( v );
			const st = buildFlat( v.T, 100000 );
			st.root.updateMatrixWorld();
			st.dir = new v.T.Vector3( 0.1, 0.2, 0.3 );
			st.q = new v.T.Quaternion( 0, 0.01, 0, 1 ).normalize();
			st.tmp = new v.T.Vector3();
			st.mt = new v.T.Matrix4();
			return st;

		} );
		const S = 12, W = 8;
		await measure( 'user', [
			{ name: 'position.x += 1 (100k)', samples: S, warm: W, run: st => { const nodes = st.nodes; for ( let i = 0; i < nodes.length; i ++ ) nodes[ i ].position.x += 1; } },
			{ name: 'read matrixWorld.elements[12] (100k)', samples: S, warm: W, run: st => { const nodes = st.nodes; let s = 0; for ( let i = 0; i < nodes.length; i ++ ) s += nodes[ i ].matrixWorld.elements[ 12 ]; sink += s; } },
			{ name: 'position.addScaledVector (100k)', samples: S, warm: W, run: st => { const nodes = st.nodes, dir = st.dir; for ( let i = 0; i < nodes.length; i ++ ) nodes[ i ].position.addScaledVector( dir, 0.1 ); } },
			{ name: 'rotation.y += 0.01 (100k)', samples: 6, warm: 4, run: st => { const nodes = st.nodes; for ( let i = 0; i < nodes.length; i ++ ) nodes[ i ].rotation.y += 0.01; } },
			{ name: 'quaternion.multiply (100k)', samples: 6, warm: 4, run: st => { const nodes = st.nodes, q = st.q; for ( let i = 0; i < nodes.length; i ++ ) nodes[ i ].quaternion.multiply( q ); } },
			{ name: 'getWorldPosition (10k)', samples: S, warm: W, run: st => { const nodes = st.nodes, tmp = st.tmp; for ( let i = 0; i < nodes.length; i += 10 ) nodes[ i ].getWorldPosition( tmp ); } },
			{ name: 'flags read+write (100k)', samples: S, warm: W, run: st => { const nodes = st.nodes; let c = 0; for ( let i = 0; i < nodes.length; i ++ ) { const o = nodes[ i ]; if ( o.matrixAutoUpdate ) c ++; o.matrixWorldNeedsUpdate = true; } sink += c; } },
			{ name: 'leaf updateMatrixWorld (10k)', samples: S, warm: W, run: st => { const nodes = st.nodes; for ( let i = 0; i < nodes.length; i += 10 ) nodes[ i ].updateMatrixWorld(); } },
			{ name: 'leaf updateMatrix by hand (10k)', samples: S, warm: W, run: st => { const nodes = st.nodes; for ( let i = 0; i < nodes.length; i += 10 ) nodes[ i ].updateMatrix(); } },
			{ name: 'Matrix4.multiplyMatrices on object matrices (20k)', samples: S, warm: W, run: st => { const nodes = st.nodes, mt = st.mt; for ( let i = 1; i < 20000; i ++ ) mt.multiplyMatrices( nodes[ i - 1 ].matrixWorld, nodes[ i ].matrix ); } },
		], states );
		states.length = 0;
		await sleep( 50 );

	}

	// ---- plain math, no Object3D involved: has shared code gone polymorphic? (measured after the above on purpose)
	if ( parts.includes( 'plain' ) ) {

		const states = variants.map( v => {

			use( v );
			const st = { T: v.T, pv: [], pm: [], dir: new v.T.Vector3( 0.1, 0.2, 0.3 ), mt: new v.T.Matrix4(), v2: new v.T.Vector3() };
			for ( let i = 0; i < 100000; i ++ ) st.pv.push( new v.T.Vector3( i, 1, 2 ) );
			for ( let i = 0; i < 20000; i ++ ) st.pm.push( new v.T.Matrix4().makeRotationY( i ) );
			return st;

		} );
		const S = 40, W = 30;
		await measure( 'plain', [
			{ name: 'Vector3.addScaledVector (100k)', samples: S, warm: W, run: st => { const pv = st.pv, dir = st.dir; for ( let i = 0; i < pv.length; i ++ ) pv[ i ].addScaledVector( dir, 0.1 ); } },
			{ name: 'Matrix4.multiplyMatrices (20k)', samples: S, warm: W, run: st => { const pm = st.pm, mt = st.mt; for ( let i = 1; i < pm.length; i ++ ) mt.multiplyMatrices( pm[ i - 1 ], pm[ i ] ); } },
			{ name: 'Vector3.applyMatrix4 (20k)', samples: S, warm: W, run: st => { const pm = st.pm, v2 = st.v2; for ( let i = 0; i < pm.length; i ++ ) v2.set( 1, 2, 3 ).applyMatrix4( pm[ i ] ); sink += v2.x; } },
			{ name: 'new Matrix4 (100k)', samples: S, warm: W, run: st => { const M = st.T.Matrix4; let s = 0; for ( let i = 0; i < 100000; i ++ ) s += new M().elements[ 0 ]; sink += s; } },
			{ name: 'Matrix4.clone (20k)', samples: S, warm: W, run: st => { const pm = st.pm; let s = 0; for ( let i = 0; i < 20000; i ++ ) s += pm[ i ].clone().elements[ 5 ]; sink += s; } },
			{ name: 'Matrix4.invert (20k)', samples: S, warm: W, run: st => { const pm = st.pm, mt = st.mt; for ( let i = 0; i < 20000; i ++ ) mt.copy( pm[ i ] ).invert(); } },
		], states );

	}

	// ---- three's own heavier calls that lean on plain Matrix4 / Vector3 math (asked for by organ/batched) -------
	if ( parts.includes( 'calls' ) ) {

		const states = variants.map( v => {

			use( v );
			const T = v.T;
			const im = new T.InstancedMesh( new T.BoxGeometry( 1, 1, 1 ), new T.MeshBasicMaterial(), 20000 );
			const m = new T.Matrix4();
			for ( let i = 0; i < 20000; i ++ ) im.setMatrixAt( i, m.makeRotationY( i ).setPosition( ( i % 100 ) * 3, 0, Math.floor( i / 100 ) * 3 ) );
			const mesh = new T.Mesh( new T.SphereGeometry( 1, 96, 64 ), new T.MeshBasicMaterial() );
			const scene = new T.Scene();
			scene.add( im, mesh );
			scene.updateMatrixWorld();
			const rc = new T.Raycaster( new T.Vector3( 150, 50, 150 ), new T.Vector3( 0.01, - 1, 0.02 ).normalize() );
			const rc2 = new T.Raycaster( new T.Vector3( 0.1, 0.2, 5 ), new T.Vector3( 0, 0, - 1 ) );
			return { T, im, mesh, rc, rc2 };

		} );
		const S = 12, W = 8;
		await measure( 'calls', [
			{ name: 'InstancedMesh.computeBoundingBox (20k)', samples: S, warm: W, run: st => { st.im.computeBoundingBox(); } },
			{ name: 'InstancedMesh.computeBoundingSphere (20k)', samples: S, warm: W, run: st => { st.im.computeBoundingSphere(); } },
			{ name: 'Raycaster on InstancedMesh (20k boxes)', samples: S, warm: W, run: st => { sink += st.rc.intersectObject( st.im ).length; } },
			{ name: 'Raycaster on Mesh (12k triangles) x20', samples: S, warm: W, run: st => { for ( let i = 0; i < 20; i ++ ) sink += st.rc2.intersectObject( st.mesh ).length; } },
		], states );
		states.length = 0;

	}

	// ---- construction ------------------------------------------------------------------------
	if ( parts.includes( 'construct' ) ) {

		const states = variants.map( v => ( { O: v.T.Object3D, keep: null } ) );
		await measure( 'construct', [
			{ name: 'new Object3D (100k)', samples: 2, warm: 1, run: st => { const O = st.O, keep = new Array( 100000 ); for ( let i = 0; i < 100000; i ++ ) keep[ i ] = new O(); st.keep = keep; } },
		], states );

	}

	out.sink = sink;
	out.resizableWasmBuffer = typeof WebAssembly.Memory.prototype.toResizableBuffer === 'function';
	out.slabStats = variants.map( v => v.slab && v.slab.slabStats ? v.slab.slabStats() : null );
	return out;

}

try {

	window.__result = await speed();

} catch ( e ) {

	window.__result = { error: String( e && e.stack || e ) };

}
