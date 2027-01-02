// Put into a page before the app: in each picture that WebGPU takes part in, is every object of the scene drawn by exactly one of the two?
// globalThis.__autoCheck(): pictures looked at, objects, and what neither or both drew, with its material. Run with __3RS.off = [ 'bundles', 'submit' ]: both draw past the functions watched here.
( () => {

	const sum = { pictures: 0, objects: 0, neither: {}, both: {} }, seen = new WeakSet();
	globalThis.__autoCheck = () => sum;
	const note = ( list, o, more ) => { const m = [ o.material ].flat()[ 0 ], k = `${ o.type } ${ m.type }${ m.transparent ? ' transparent' : '' }${ more }`; const e = list[ k ] ||= { n: 0, first: sum.pictures, names: [] }; e.n ++; e.last = sum.pictures; if ( e.names.length < 3 && ! e.names.includes( o.name || o.id ) ) e.names.push( o.name || o.id ); };
	const planes = c => { const a = c.projectionMatrix.elements, b = c.matrixWorldInverse.elements, m = []; for ( let i = 0; i < 4; i ++ ) for ( let j = 0; j < 4; j ++ ) { let s = 0; for ( let k = 0; k < 4; k ++ ) s += a[ k * 4 + j ] * b[ i * 4 + k ]; m[ i * 4 + j ] = s; } return ( x, y, z ) => { const p = j => m[ j ] * x + m[ 4 + j ] * y + m[ 8 + j ] * z + m[ 12 + j ], w = p( 3 ); return w > 0 && Math.abs( p( 0 ) ) < w * 0.98 && Math.abs( p( 1 ) ) < w * 0.98 && p( 2 ) > - w && p( 2 ) < w; }; };
	globalThis.__autoWatch = R => {

		const t = R._auto && R._auto.twin; if ( ! t || seen.has( t ) ) return; seen.add( t );
		const gpu = new Set(), gl = new Set(), { backend } = t.gpu, { draw } = backend, direct = R.renderBufferDirect, { gpuRender } = t; let on = false;
		let n = 0; // __autoDrop = 97: leave out every 97th draw, to see that this finds it
		backend.draw = function ( r, ...a ) { if ( on && globalThis.__autoDrop > 0 && r.camera._app !== undefined && ++ n % globalThis.__autoDrop === 0 ) return; if ( on && r.camera._app !== undefined ) gpu.add( r.object ); return draw.call( this, r, ...a ); };
		R.renderBufferDirect = function ( camera, scene, geometry, material, object, group ) { if ( on && scene !== null && camera.isShadowCamera !== true ) gl.add( object ); return direct.call( this, camera, scene, geometry, material, object, group ); };
		t.gpuRender = function ( scene, camera, target, at, known, again ) {

			if ( again ) { gpu.clear(); gl.clear(); return gpuRender.call( this, scene, camera, target, at, known, again ); }
			const was = new Set(); scene.traverseVisible( o => { if ( o.count !== 0 ) was.add( o ); } ); // what an onBeforeRender() shows or fills is drawn a frame later, in stock too
			gpu.clear(); gl.clear(); on = true; let r; try { r = gpuRender.call( this, scene, camera, target, at, known ); } finally { on = false; }
			if ( r !== true ) return r;
			sum.pictures ++; const inside = planes( camera );
			const walk = o => {

				if ( o.visible === false ) return;
				if ( ( o.isMesh || o.isLine || o.isPoints || o.isSprite ) && o.layers.test( camera.layers ) && [ o.material ].flat().some( m => m && m.visible ) ) {

					const g = o.geometry, n = g.index ? g.index.count : g.attributes.position ? g.attributes.position.count : 0, e = o.matrixWorld.elements, s = o.isSprite ? null : o.boundingSphere || g.boundingSphere;
					const c = s && ! o.isInstancedMesh && ! o.isBatchedMesh && ! o.isSkinnedMesh ? s.center : { x: 0, y: 0, z: 0 }, at = k => e[ k ] * c.x + e[ 4 + k ] * c.y + e[ 8 + k ] * c.z + e[ 12 + k ];
					const sure = was.has( o ) && n > 0 && g.drawRange.count > 0 && o.count !== 0 && g.instanceCount !== 0 && ( Array.isArray( o.material ) === false || g.groups.length > 0 ) && ( s || o.isSprite || o.frustumCulled === false ) && ( o.frustumCulled === false || ( o.isInstancedMesh || o.isBatchedMesh || o.isSkinnedMesh ? false : inside( at( 0 ), at( 1 ), at( 2 ) ) ) );
					sum.objects ++;
					if ( gpu.has( o ) && gl.has( o ) ) note( sum.both, o, '' ); else if ( sure && ! gpu.has( o ) && ! gl.has( o ) ) note( sum.neither, o, ( known.rest.has( o ) ? ', WebGL\'s' : ', WebGPU\'s' ) + ( known.waiting.has( o ) ? ', waiting' : '' ) );

				}
				for ( const c of o.children ) walk( c );

			};
			walk( scene ); return r;

		};

	};

} )();
