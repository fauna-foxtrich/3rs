// Scenes for run.mjs. Each program( T, env ) returns { scene, camera, frame( f )?, options? }, the same for stock and for this tree.
// env: say( ... ) logs what the user's own code sees; compile false: no compileAsync ( pixels.mjs ).

export const rng = seed => { let s = ( seed * 2654435761 ) >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; };

export function kit( T ) {

	const node = ( M, k, side ) => { const m = new M( { side } ); m[ k ] = T.TSL.vec3( 0.5 ); return m; };
	const geos = [ new T.BoxGeometry(), new T.SphereGeometry( 0.6, 6, 4 ), new T.BoxGeometry( 2, 0.5, 0.5 ).translate( 0.7, 0, 0.3 ) ];
	const mats = {
		plain: new T.MeshStandardMaterial(), basic: new T.MeshBasicMaterial(), clear: new T.MeshBasicMaterial( { transparent: true, opacity: 0.5 } ),
		clear2: new T.MeshBasicMaterial( { transparent: true, side: T.DoubleSide } ), hidden: new T.MeshBasicMaterial( { visible: false } ),
		glass: new T.MeshPhysicalMaterial( { transmission: 1 } ), glass2: new T.MeshPhysicalMaterial( { transmission: 0.5, side: T.DoubleSide, forceSinglePass: false } ),
		glass2t: new T.MeshPhysicalMaterial( { transmission: 0.5, side: T.DoubleSide, transparent: true, forceSinglePass: false } ), glass1: new T.MeshPhysicalMaterial( { transmission: 0.5, side: T.DoubleSide, forceSinglePass: true } ),
		nodeGlass: node( T.MeshPhysicalNodeMaterial, 'transmissionNode', T.DoubleSide ), backdrop: node( T.MeshBasicNodeMaterial, 'backdropNode', T.DoubleSide ), back: new T.MeshBasicMaterial( { side: T.BackSide } )
	};
	mats.nodeGlass.forceSinglePass = false;
	for ( const k in mats ) mats[ k ].name = k;
	geos.forEach( ( g, i ) => { g.name = 'g' + i; } );
	return { geos, mats, list: Object.values( mats ) };

}

export function skinned( T, material ) {

	const g = new T.BoxGeometry(), n = g.attributes.position.count;
	g.setAttribute( 'skinIndex', new T.Uint16BufferAttribute( new Uint16Array( n * 4 ), 4 ) );
	g.setAttribute( 'skinWeight', new T.Float32BufferAttribute( Float32Array.from( { length: n * 4 }, ( _, i ) => i % 4 ? 0 : 1 ), 4 ) );
	const o = new T.SkinnedMesh( g, material ), bone = new T.Bone(); g.name = 'skin'; o.add( bone ); o.bind( new T.Skeleton( [ bone ] ) );
	return o;

}

export function batched( T, K, material ) {

	const o = new T.BatchedMesh( 4, 200, 400, material ), id = o.addGeometry( K.geos[ 0 ] );
	for ( let i = 0; i < 3; i ++ ) o.setMatrixAt( o.addInstance( id ), new T.Matrix4().makeTranslation( i, 0, 0 ) );
	return o;

}

export function base( T, n = 12, mat = null ) {

	const K = kit( T ), scene = new T.Scene(), camera = new T.PerspectiveCamera( 50, 16 / 9, 0.1, 100 ); camera.position.z = 14;
	const light = new T.DirectionalLight( 0xffffff, 1 ); light.position.set( 3, 4, 10 ); scene.add( light, new T.AmbientLight() );
	const m = [];
	for ( let i = 0; i < n; i ++ ) { const o = new T.Mesh( K.geos[ i % 3 ], mat ? mat( K, i ) : K.list[ i % 2 ] ); o.position.set( ( i * 7 % 11 ) - 5, i % 3 - 1, - ( i * 5 % 7 ) ); scene.add( o ); m.push( o ); }
	return { T, K, scene, camera, light, m };

}

function lending( T, { twice = false, dup = false, above = false, elsewhere = false, edited = false, held = false, auto = false } = {} ) {

	const b = base( T, 24, ( K, i ) => K.list[ i % 8 ] ), { m, scene } = b, g = new T.Group(), h = new T.Group(), k = new T.Group(), p = new T.PointLight(), away = new T.Scene(), target = new T.RenderTarget( 64, 64 );
	g.add( m[ 0 ], h, p ); h.add( m[ 1 ], m[ 2 ] ); k.add( m[ 3 ], m[ 4 ] ); scene.add( g, k ); g.position.x = 1; h.position.y = 1; h.renderOrder = 2; away.add( m[ 20 ] );
	void scene.children;
	const late = new T.Mesh( b.K.geos[ 1 ], b.K.list[ 0 ] ); late.name = 'late';

	return { ...b, frame( f ) {

		if ( f === 1 ) m[ 2 ].visible = false; // below one that is lent
		if ( f === 2 ) h.add( late );
		if ( f === 3 ) m[ 5 ].material = b.K.list[ 1 ];
		if ( f === 4 ) { k.remove( m[ 3 ] ); h.position.y = - 1; }
		if ( f === 3 && held ) h.children.reverse(); // read for the first time, while the orders of the last frame are kept
		if ( f === 5 ) m[ 4 ].layers.set( 2 );

	}, middle( r, f ) {

		if ( f === 0 ) r.render( scene, b.camera );
		const was = scene.children, lights = [ b.light, p ], lists = [ lights.concat( m[ 5 ], h ), lights.concat( m[ 4 ], m[ 6 ], h ), lights.concat( m[ 5 ], h ) ];
		if ( twice ) for ( const l of lists ) l.push( p );
		if ( dup ) lists[ 1 ].push( m[ 4 ] );
		if ( above ) lists[ 1 ].push( m[ 1 ] );
		if ( elsewhere ) { lists[ 1 ].push( m[ 20 ] ); if ( f === 3 ) m[ 20 ].add( new T.Mesh( b.K.geos[ 0 ], b.K.list[ 0 ] ) ); }
		if ( f === 4 ) lists[ 1 ].reverse();
		scene.matrixWorldAutoUpdate = auto;

		for ( const [ i, l ] of lists.entries() ) {

			scene.children = l; r.setRenderTarget( target ); r.render( scene, b.camera );
			if ( edited && i > 0 && f !== 2 ) { l.splice( 2, 1 ); r.render( scene, b.camera ); l.push( m[ 7 ] ); } // edited, drawn, edited and taken away

		}

		r.setRenderTarget( null ); scene.children = was; scene.matrixWorldAutoUpdate = true;

	} };

}

function cubes( T, edits = false, between = false ) {

	const b = base( T, 24, ( K, i ) => K.list[ i % 2 ] ), g = new T.Group(), ls = [ 0, 1 ].map( i => { const l = new T.PointLight( 0xffffff, 3 ); l.castShadow = true; l.shadow.mapSize.set( 32, 32 ); l.position.set( i * 4 - 2, 1, 2 ); return l; } );
	g.add( b.m[ 1 ], b.m[ 2 ], b.m[ 3 ], b.m[ 4 ] ); b.scene.add( g, ...ls ); b.scene.traverse( o => { if ( o.isMesh ) o.castShadow = o.receiveShadow = true; } );
	void b.scene.children; const kids = g.children; let n = 0;
	if ( edits ) b.m[ 5 ].onBeforeShadow = () => { if ( n ++ % 4 === 1 ) kids.push( kids.shift() ); };
	const other = new T.Scene(), q = new T.RenderTarget( 8, 8 ); other.add( new T.Mesh( b.K.geos[ 0 ], b.K.list[ 0 ] ) );
	if ( between ) b.m[ 0 ].onBeforeRender = r => { const t = r.getRenderTarget(); kids.reverse(); r.setRenderTarget( q ); r.render( other, b.camera ); r.setRenderTarget( t ); };
	return { ...b, frame( f ) { ls[ 0 ].position.y = f; if ( f === 2 ) kids.reverse(); if ( f === 4 ) g.remove( b.m[ 2 ] ); } };

}

const arrayOf = ( T, xs ) => { const c = new T.ArrayCamera( xs.map( ( x, i ) => { const c = new T.PerspectiveCamera( 30, 1, 0.1, 100 ); c.viewport = new T.Vector4( i * 100, 0, 100, 180 ); c.position.set( x, 0, 14 ); c.updateMatrixWorld(); return c; } ) ); c.position.z = 14; return c; };
const inClip = ( T, ...o ) => { const g = new T.ClippingGroup(); g.clippingPlanes = [ new T.Plane( new T.Vector3( 0, 1, 0 ), 0.5 ) ]; g.add( ...o ); return g; };
const compiles = ( r, scene, camera ) => { r.compileAsync( scene, camera ).catch( () => {} ); }; // its walk is over when it returns

// WebGLRenderer's order of opaque objects, as src/renderers/auto asks for it: by the mark this tree knows it, stock calls it
const variant = o => ( o.isInstancedMesh ? 2 : 0 ) + ( o.isSkinnedMesh ? 1 : 0 );
const webglOrder = ( a, b ) => a.groupOrder - b.groupOrder || a.renderOrder - b.renderOrder || a.material.id - b.material.id || variant( a.object ) - variant( b.object ) || a.z - b.z || a.id - b.id; webglOrder.byMaterial = true;

// name: [ program, expected ]    expected: 'kernel' (every render of the scene but the first two), 'three' (declined, whole), 'mixed' (no claim)
export const cases = {

	// ---- the lists
	everyMaterial: [ T => { const b = base( T, 24, ( K, i ) => K.list[ i % K.list.length ] ); return { ...b, frame( f ) { b.m[ f ].position.z -= 3; const g = b.K.mats.glass2; g.forceSinglePass = f % 2 === 1; if ( f === 3 ) b.K.mats.plain.transparent = true; if ( f === 4 ) b.K.mats.hidden.visible = true; } }; }, 'kernel' ],
	materialArrays: [ T => { const b = base( T, 12, ( K, i ) => i % 3 ? K.list[ i ] : [ K.mats.plain, K.mats.glass2, K.mats.clear, K.mats.hidden, undefined, K.mats.glass2 ] ); return { ...b, frame( f ) { if ( f === 3 ) b.m[ 3 ].material = b.m[ 3 ].material.slice().reverse(); } }; }, 'kernel' ],
	oneOrder: [ T => { const b = base( T, 40, ( K, i ) => K.list[ i * 5 % 4 ] ); b.m.forEach( ( o, i ) => { o.position.set( 0, 0, i % 2 ); } ); return { ...b, frame( f ) { b.m[ f ].renderOrder = f % 2 ? - 1 : - 0; b.m[ f + 9 ].renderOrder = Infinity; } }; }, 'kernel' ],
	groupOrder: [ T => { const b = base( T ), g = new T.Group(), h = new T.Group(); g.renderOrder = 2; h.renderOrder = - 1; g.add( b.m[ 0 ], b.m[ 1 ], h ); h.add( b.m[ 2 ], b.m[ 3 ] ); b.scene.add( g ); return { ...b, frame( f ) { if ( f === 2 ) h.layers.set( 1 ); if ( f === 3 ) g.renderOrder = - 4; } }; }, 'kernel' ],
	occlusion: [ T => { const b = base( T, 10, ( K, i ) => i % 2 ? [ K.mats.plain, K.mats.clear, K.mats.basic ] : K.mats.plain ); return { ...b, frame( f ) { b.m.forEach( ( o, i ) => { o.occlusionTest = ( i + f ) % 3 === 0; } ); } }; }, 'kernel' ],
	spheresOfTheirOwn: [ T => { const b = base( T, 6 ), K = b.K, I = new T.InstancedMesh( K.geos[ 2 ], K.mats.plain, 3 ), S = skinned( T, K.mats.clear ), B = batched( T, K, K.mats.basic ), A = new T.InstancedMesh( K.geos[ 1 ], [ K.mats.plain, K.mats.glass2 ], 2 ); K.geos[ 1 ].addGroup( 0, 9, 1 ); K.geos[ 1 ].addGroup( 9, 9, 0 );
		for ( let i = 0; i < 3; i ++ ) I.setMatrixAt( i, new T.Matrix4().makeTranslation( i * 2, 0, - i ) ); for ( let i = 0; i < 2; i ++ ) A.setMatrixAt( i, new T.Matrix4().makeTranslation( - i, 1, i ) ); [ I, S, B, A ].forEach( ( o, i ) => { o.name = 'own' + i; o.position.set( i, 1, - i ); o.rotation.y = i; } ); b.scene.add( I, S, B, A );
		return { ...b, frame( f ) { I.position.x = f; S.position.z = - f; if ( f === 3 ) B.boundingSphere = null; if ( f === 4 ) K.geos[ 2 ].boundingSphere = null; if ( f === 5 ) I.position.x = 500; } }; }, 'kernel' ],
	sprites: [ T => { const b = base( T, 6 ), s = []; for ( let i = 0; i < 6; i ++ ) { const o = new T.Sprite( new T.SpriteMaterial( { transparent: i % 2 === 0 } ) ); o.material.name = 's' + i; o.position.set( i * 4 - 10, 0, - i ); s.push( o ); b.scene.add( o ); } return { ...b, frame( f ) { s[ f ].center.set( f, 0 ); s[ 1 ].material.visible = f !== 2; } }; }, 'kernel' ],
	linesPoints: [ T => { const b = base( T, 6 ), K = b.K; b.scene.add( new T.LineSegments( K.geos[ 0 ], new T.LineBasicMaterial() ), new T.Points( K.geos[ 1 ], new T.PointsMaterial( { transparent: true } ) ), new T.Line( K.geos[ 2 ], new T.LineBasicMaterial() ) ); return b; }, 'kernel' ],
	lineLoop: [ T => { const b = base( T, 6 ), l = new T.LineLoop( b.K.geos[ 0 ], new T.LineBasicMaterial() ); b.m[ 0 ].add( l ); l.add( b.m[ 1 ] ); return { ...b, frame( f ) { l.visible = f !== 3; } }; }, 'kernel' ],
	lights: [ T => { const b = base( T, 6 ), a = new T.PointLight(), c = new T.SpotLight(); b.m[ 2 ].add( a ); b.scene.add( c ); return { ...b, frame( f ) { a.visible = f !== 2; if ( f === 3 ) c.layers.set( 1 ); } }; }, 'kernel' ],

	// ---- cameras
	orthographic: [ T => { const b = base( T ), camera = new T.OrthographicCamera( - 5, 5, 3, - 3, 0.1, 50 ); camera.position.z = 14; return { ...b, camera, frame( f ) { camera.zoom = 1 + f; camera.updateProjectionMatrix(); } }; }, 'kernel' ],
	reversedDepth: [ T => ( { ...base( T, 24, ( K, i ) => K.list[ i % 8 ] ), options: { reversedDepthBuffer: true } } ), 'kernel' ],
	cameraLayers: [ T => { const b = base( T ); b.m.forEach( ( o, i ) => o.layers.set( i % 3 ) ); return { ...b, frame( f ) { b.camera.layers.mask = f + 1; } }; }, 'kernel' ],
	cameraInScene: [ T => { const b = base( T ); b.m[ 1 ].add( b.camera ); return { ...b, frame( f ) { b.m[ 1 ].rotation.y = f; } }; }, 'kernel' ],
	arrayCamera: [ T => { const b = base( T ), sub = [ 0, 1 ].map( i => { const c = new T.PerspectiveCamera( 50, 1, 0.1, 100 ); c.viewport = new T.Vector4( i * 160, 0, 160, 180 ); c.position.set( i * 9, 0, 14 ); c.updateMatrixWorld(); return c; } ), camera = new T.ArrayCamera( sub ); camera.position.z = 14; return { ...b, camera }; }, 'kernel' ],
	arrayCameraCulls: [ T => { const b = base( T, 30, ( K, i ) => i % 7 === 3 ? [ K.mats.plain, K.mats.glass2, K.mats.clear ] : K.list[ i % 9 ] ), camera = arrayOf( T, [ - 9, 0, 9 ] ), I = new T.InstancedMesh( b.K.geos[ 1 ], b.K.mats.clear2, 2 ), s = new T.Sprite( new T.SpriteMaterial() ), l = new T.LineLoop( b.K.geos[ 0 ], new T.LineBasicMaterial() ); for ( let i = 0; i < 2; i ++ ) I.setMatrixAt( i, new T.Matrix4().makeTranslation( i, 0, 0 ) ); b.scene.add( I, s, l ); b.m.forEach( ( o, i ) => { o.position.x = ( i * 5 % 31 - 15 ) * 1.5; } ); return { ...b, camera, frame( f ) { I.position.x = f * 9; s.position.x = - f * 8; b.m[ f ].frustumCulled = false; if ( f === 3 ) b.K.geos[ 0 ].boundingSphere = null; if ( f === 4 ) camera.cameras.pop(); if ( f === 5 ) b.m.forEach( o => { o.position.x += 900; } ); } }; }, 'kernel' ],
	arrayCameraOwnTest: [ ( T, { say } ) => { const b = base( T ); b.m[ 5 ].intersectsFrustum = f => { say( 'test', f.isFrustumArray === true, b.m[ 7 ].visible ); b.m[ 7 ].visible = ! b.m[ 7 ].visible; return true; }; return { ...b, camera: arrayOf( T, [ 0, 9 ] ) }; }, 'kernel' ],
	aGroupAsScene: [ T => { const b = base( T ), g = new T.Group(); g.renderOrder = 3; g.add( ...b.m ); return { ...b, scene: g }; }, 'kernel' ],

	// ---- LODs, clipping groups, bundles
	lods: [ T => { const b = base( T, 6 ), K = b.K, l = []; for ( let i = 0; i < 4; i ++ ) { const o = new T.LOD(); for ( let j = 0; j < 3; j ++ ) { const c = new T.Mesh( K.geos[ j ], K.mats.plain ); c.name = `lod${i}.${j}`; o.addLevel( c, j * 6, i % 2 ? 0.2 : 0 ); } o.position.set( i, 0, - i * 3 ); l.push( o ); b.scene.add( o ); } b.lods = l; void l[ 1 ].matrixWorld; return { ...b, frame( f ) { b.camera.position.z = 14 - f * 3; l[ 3 ].autoUpdate = f !== 4; l[ 2 ].visible = f !== 1; } }; }, 'kernel' ],
	lodsInShadow: [ T => { const b = cases.lods[ 0 ]( T ); b.light.castShadow = true; b.light.shadow.mapSize.set( 64, 64 ); b.scene.traverse( o => { if ( o.isMesh ) o.castShadow = o.receiveShadow = true; } ); return b; }, 'kernel' ],
	lodTransition: [ T => { const b = cases.lods[ 0 ]( T ); b.lods[ 1 ].transition = true; return b; }, 'kernel' ],
	lodBands: [ T => { const b = cases.lods[ 0 ]( T ); b.lods.forEach( ( l, i ) => { l.transition = i !== 3; l.levels.forEach( ( v, j ) => { v.hysteresis = [ 0.5, 1.6, 0, 0.3 ][ ( i + j ) % 4 ]; } ); } ); return { ...b, frame( f ) { b.camera.position.z = 13 - f * 1.7; b.camera.zoom = 1 + f * 0.1; b.lods[ 0 ].transition = f !== 2; } }; }, 'kernel' ],
	lodBandsUserCode: [ ( T, { say } ) => { const b = cases.lodBands[ 0 ]( T ); b.m[ 5 ].intersectsFrustum = () => { say( b.lods.map( l => l.getCurrentLevel() + ' ' + l._transitionProgress ).join() ); return true; }; b.scene.children.reverse(); return b; }, 'kernel' ],
	lodOfTheUser: [ ( T, { say } ) => { const b = cases.lods[ 0 ]( T ); b.lods[ 1 ].update = function ( c ) { say( 'update', b.m[ 5 ].visible ); b.m[ 5 ].visible = ! b.m[ 5 ].visible; T.LOD.prototype.update.call( this, c ); }; return b; }, 'three' ],
	clippingGroup: [ T => { const b = base( T ), g = new T.ClippingGroup(), h = new T.ClippingGroup(); g.clippingPlanes = [ new T.Plane( new T.Vector3( 0, 1, 0 ), 0.5 ) ]; h.clippingPlanes = [ new T.Plane( new T.Vector3( 1, 0, 0 ), 0.5 ) ]; g.renderOrder = 1; g.add( b.m[ 0 ], h, b.m[ 1 ] ); h.add( b.m[ 2 ] ); b.scene.children.splice( 3, 0, g ); g.parent = b.scene; return { ...b, frame( f ) { h.enabled = f % 2 === 0; if ( f === 4 ) g.layers.set( 1 ); } }; }, 'kernel' ],
	bundle: [ T => { const b = base( T, 14, ( K, i ) => K.list[ i % 6 ] ), g = new T.BundleGroup(); g.add( b.m[ 0 ], b.m[ 1 ], b.m[ 2 ], b.m[ 4 ] ); g.renderOrder = 1; b.scene.add( g ); b.m[ 1 ].position.x = 900; return { ...b, frame( f ) { b.m[ 0 ].position.y += 0.1; if ( f === 3 ) g.needsUpdate = true; if ( f === 4 ) g.layers.set( 1 ); if ( f === 5 ) g.visible = false; } }; }, 'kernel' ],
	bundleWithLod: [ T => { const b = base( T, 12 ), g = new T.BundleGroup(), l = new T.LOD(); for ( let j = 0; j < 2; j ++ ) { const c = new T.Mesh( b.K.geos[ j ], b.K.mats.plain ); c.name = 'l' + j; l.addLevel( c, j * 9 ); } g.add( l ); b.scene.add( g ); b.lods = [ l ]; return { ...b, frame( f ) { b.camera.position.z = 14 - f * 2; if ( f === 4 ) g.needsUpdate = true; } }; }, 'mixed' ],
	clippingNested: [ T => { const b = base( T, 14, ( K, i ) => K.list[ i % 8 ] ), m = b.m, i = inClip( T, m[ 4 ] ), h = inClip( T, m[ 2 ], i, m[ 3 ] ), g = inClip( T, m[ 0 ], h, m[ 1 ], inClip( T, m[ 5 ] ), new T.PointLight() ); h.clipIntersection = true; i.renderOrder = 2; b.scene.children.splice( 4, 0, g ); g.parent = b.scene; b.scene.add( inClip( T, m[ 6 ], new T.Sprite( new T.SpriteMaterial() ) ) ); return { ...b, outer: g, frame( f ) { h.enabled = f !== 2; i.layers.mask = f === 3 ? 2 : 1; g.visible = f !== 4; h.clippingPlanes[ 0 ].constant = f; if ( f === 5 ) h.clippingPlanes.push( new T.Plane( new T.Vector3( 1, 0, 0 ), 1 ) ); } }; }, 'kernel' ],
	clippingShadows: [ T => { const b = cases.clippingNested[ 0 ]( T ); b.light.castShadow = true; b.light.shadow.mapSize.set( 64, 64 ); let n = 0; b.scene.traverse( o => { if ( o.isMesh ) o.castShadow = o.receiveShadow = true; if ( o.isClippingGroup ) o.clipShadows = n ++ % 2 === 0; } ); return b; }, 'kernel' ],
	clippingUserCode: [ T => { const b = cases.clippingNested[ 0 ]( T ); b.m[ 4 ].intersectsFrustum = () => { b.K.mats.plain.transparent = ! b.K.mats.plain.transparent; return true; }; return b; }, 'kernel' ],
	clippingUserDisables: [ T => { const b = cases.clippingNested[ 0 ]( T ), g = b.outer; b.m[ 4 ].intersectsFrustum = () => { g.enabled = ! g.enabled; g.children[ 1 ].enabled = false; return true; }; return b; }, 'kernel' ],
	mostlyClipped: [ T => { const b = base( T ); b.scene.add( inClip( T, ...b.m.slice( 1 ) ) ); return b; }, 'kernel' ],
	// ( no glass in a bundle: three then stops with an error )
	bundleOfEverything: [ T => { const b = base( T, 20, ( K, i ) => i % 5 === 1 ? [ K.mats.clear, K.mats.plain, K.mats.hidden ] : K.list[ i % 5 ] ), m = b.m, g = new T.BundleGroup(), h = new T.BundleGroup(), k = new T.Group(); k.renderOrder = 3; k.add( m[ 1 ], m[ 2 ] ); h.add( m[ 3 ] ); g.name = 'g'; h.name = 'h'; g.add( m[ 0 ], k, h, new T.PointLight(), inClip( T, m[ 4 ], m[ 5 ] ), new T.Sprite( new T.SpriteMaterial() ), new T.LineLoop( b.K.geos[ 0 ], new T.LineBasicMaterial() ), m[ 6 ] ); b.scene.children.splice( 3, 0, g ); g.parent = b.scene; m[ 0 ].position.x = 900; m[ 6 ].layers.set( 2 ); return { ...b, frame( f ) { g.needsUpdate = true; m[ 2 ].visible = f !== 1; if ( f === 2 ) b.K.geos[ 2 ].boundingSphere = null; g.layers.mask = f === 3 ? 2 : 1; g.renderOrder = f; } }; }, 'kernel' ],
	bundleLodsEveryFrame: [ T => { const b = cases.lodBands[ 0 ]( T ), g = new T.BundleGroup(), h = new T.Group(); h.add( b.lods[ 1 ], b.lods[ 2 ] ); g.add( b.lods[ 0 ], h ); b.scene.children.splice( 3, 0, g ); g.parent = b.scene; b.scene.add( ...base( T ).m ); const was = b.frame; return { ...b, frame( f ) { was( f ); g.needsUpdate = true; h.visible = f !== 2; b.lods[ 0 ].layers.mask = f === 3 ? 2 : 1; } }; }, 'kernel' ],
	ownBoundsInBundle: [ T => { const b = base( T, 14 ), g = new T.BundleGroup(), u = b.K.geos[ 1 ].clone(); u.name = 'u'; b.m[ 4 ].geometry = u; g.add( b.m[ 1 ], b.m[ 4 ] ); b.scene.children.splice( 3, 0, g ); g.parent = b.scene; u.computeBoundingSphere = function () { b.K.mats.plain.transparent = ! b.K.mats.plain.transparent; b.m[ 7 ].visible = ! b.m[ 7 ].visible; T.BufferGeometry.prototype.computeBoundingSphere.call( this ); }; return { ...b, frame() { g.needsUpdate = true; u.boundingSphere = null; } }; }, 'kernel' ],
	bundleBegunAgain: [ T => program( 818180 )( T, { say() {} } ), null ], // found by the long runs: a bundle's list begun a second time, by three, counts its occlusion test again
	bundleBeforeUserCode: [ T => { const b = base( T, 14, ( K, i ) => K.list[ i % 6 ] ), g = new T.BundleGroup(); g.add( b.m[ 0 ], b.m[ 1 ], b.m[ 2 ] ); b.scene.children.splice( 3, 0, g ); g.parent = b.scene; b.m[ 9 ].intersectsFrustum = () => { b.m[ 1 ].visible = ! b.m[ 1 ].visible; return true; }; return { ...b, frame() { g.needsUpdate = true; } }; }, 'kernel' ],
	compiled: [ T => { const b = base( T, 24, ( K, i ) => K.list[ i % 12 ] ); b.scene.add( inClip( T, b.m[ 3 ], b.m[ 4 ] ) ); return { ...b, middle( r, f ) { if ( f % 2 === 0 ) compiles( r, b.scene, b.camera ); } }; }, 'kernel' ],
	mostlyBundled: [ T => { const b = base( T ), g = new T.BundleGroup(); g.add( ...b.m.slice( 2 ) ); b.scene.add( g ); return b; }, 'three' ],

	// ---- objects that hang further down, lent to the scene for a picture of their own, by a new array each time ( slab.js: borrowed, keepBorrowed )
	lentLists: [ T => lending( T ), 'kernel' ],
	lentTwice: [ T => lending( T, { twice: true } ), 'kernel' ], // a light without children may be named twice
	lentMeshTwice: [ T => lending( T, { dup: true } ), 'mixed' ],
	lentAndAbove: [ T => lending( T, { above: true } ), 'mixed' ], // the object and what is above it: three draws it twice
	lentFromElsewhere: [ T => lending( T, { elsewhere: true } ), 'mixed' ], // changes over there are not reported here
	lentEdited: [ T => lending( T, { edited: true } ), 'kernel' ],
	lentHeld: [ T => lending( T, { held: true } ), 'kernel' ],
	lentMoving: [ T => lending( T, { auto: true } ), 'kernel' ],
	// ---- the faces of a cube of shadows, and a hook that edits an array in place between two of them
	cubeOfShadows: [ T => cubes( T ), 'kernel' ],
	cubeHookEdits: [ T => cubes( T, true ), 'kernel' ],
	cubesBetween: [ T => cubes( T, false, true ), 'kernel' ],

	// ---- the user's pipeline and sort functions
	sortFunctions: [ T => ( { ...base( T, 24, ( K, i ) => K.list[ i % 8 ] ), start( r ) { r.setOpaqueSort( ( a, b ) => b.id - a.id ); }, middle( r, f ) { if ( f === 3 ) { r.setTransparentSort( ( a, b ) => a.id - b.id ); r.setOpaqueSort( null ); } } } ), 'kernel' ],
	materialFirst: [ T => { const b = base( T, 60, ( K, i ) => i % 7 === 3 ? [ K.list[ 2 ], K.list[ 0 ], K.list[ 1 ] ] : K.list[ i * 5 % 9 ] ), i = new T.InstancedMesh( b.K.geos[ 0 ], b.K.list[ 0 ], 2 ), s = skinned( T, b.K.list[ 0 ] ); for ( const k of [ 0, 1 ] ) i.setMatrixAt( k, new T.Matrix4().makeTranslation( k, 2, 1 ) ); b.scene.add( i, s, new T.Sprite( new T.SpriteMaterial( { transparent: false } ) ) ); return { ...b, start( r ) { r.setOpaqueSort( webglOrder ); }, frame( f ) { b.m[ f * 3 ].position.z -= 2; b.m[ f + 9 ].material = b.K.list[ f % 3 ]; b.m[ 20 ].renderOrder = f % 2; }, middle( r, f ) { if ( f === 4 ) r.setOpaqueSort( null ); } }; }, 'kernel' ],
	materialFirstOwnCode: [ T => { const b = base( T, 24, ( K, i ) => K.list[ i * 5 % 9 ] ); b.m[ 4 ].intersectsFrustum = () => true; b.scene.add( inClip( T, b.m[ 8 ], b.m[ 9 ] ) ); return { ...b, start( r ) { r.setOpaqueSort( webglOrder ); } }; }, 'kernel' ],
	unsorted: [ T => ( { ...base( T, 24, ( K, i ) => K.list[ i % 8 ] ), noZ: true, start( r ) { r.sortObjects = false; } } ), 'kernel' ],
	userPipeline: [ T => ( { ...base( T ), start( r ) { r.drawingPipeline = new T.StandardDrawingPipeline(); } } ), 'three' ],
	subclassedPipeline: [ T => ( { ...base( T ), start( r ) { r.drawingPipeline = new ( class extends T.StandardDrawingPipeline { isCulled( o, c ) { return o.id % 3 === 0 || super.isCulled( o, c ); } } )(); } } ), 'three' ],
	hookReplaced: [ T => ( { ...base( T ), start( r ) { const p = r.drawingPipeline, push = p.pushRenderItem; p.pushRenderItem = function ( l, o, g, m, go, z, ...a ) { push.call( this, l, o, g, m, go, - z, ...a ); }; } } ), 'three' ],
	hookPatched: [ T => { const P = T.StandardDrawingPipeline.prototype, was = P.isCulled; return { ...base( T ), start() { P.isCulled = function ( o ) { return o.position.x > 0; }; }, end() { P.isCulled = was; } }; }, 'three' ],

	// ---- user code in the walk
	ownFrustumTest: [ ( T, { say } ) => { const b = base( T ); b.m[ 4 ].intersectsFrustum = () => { say( 'test', b.m[ 6 ].visible ); b.m[ 6 ].visible = ! b.m[ 6 ].visible; b.K.mats.basic.transparent = ! b.K.mats.basic.transparent; return true; }; return b; }, 'kernel' ],
	ownBounds: [ T => { const b = base( T ), g = b.K.geos[ 1 ]; g.computeBoundingSphere = function () { b.K.geos[ 2 ].boundingSphere = new T.Sphere( new T.Vector3(), 0.01 ); b.K.mats.plain.visible = false; T.BufferGeometry.prototype.computeBoundingSphere.call( this ); }; return { ...b, frame( f ) { if ( f % 2 ) g.boundingSphere = null; b.K.mats.plain.visible = true; } }; }, 'kernel' ],
	ownTestInClippingGroup: [ T => { const b = base( T ), g = new T.ClippingGroup(); b.scene.children.splice( 2, 0, g ); g.parent = b.scene; g.add( b.m[ 11 ] ); b.m[ 11 ].intersectsFrustum = () => { b.K.mats.plain.transparent = ! b.K.mats.plain.transparent; return false; }; return b; }, 'kernel' ],
	ownTestWithLods: [ ( T, { say } ) => { const b = cases.lods[ 0 ]( T ); b.m[ 5 ].intersectsFrustum = () => { say( b.lods.map( l => l.levels.map( v => v.object.visible ).join() + l.getCurrentLevel() ).join( ' ' ) ); return true; }; return b; }, 'kernel' ],
	rendersInTheTest: [ T => { const b = base( T ), c = base( T, 9 ), rt = new T.RenderTarget( 32, 32 ); let r; b.m[ 5 ].intersectsFrustum = () => { r.setRenderTarget( rt ); r.render( c.scene, c.camera ); r.setRenderTarget( null ); return true; }; return { ...b, start( x ) { r = x; } }; }, 'kernel' ],
	throwsInTheTest: [ T => { const b = base( T ); let on = false; b.m[ 5 ].intersectsFrustum = () => { if ( on ) throw new Error( 'mine' ); return true; }; return { ...b, frame( f ) { on = f === 2; } }; }, 'mixed' ],
	accessorsLate: [ T => { const b = base( T ); let g = b.K.geos[ 0 ]; return { ...b, frame( f ) { if ( f === 2 ) Object.defineProperty( b.m[ 1 ], 'visible', { get: () => f % 2 === 0 } ); if ( f === 3 ) Object.defineProperty( b.m[ 0 ], 'geometry', { get: () => g } ); if ( f === 4 ) g = b.K.geos[ 2 ]; } }; }, 'mixed' ],
	held: [ T => { const b = base( T ), w = b.m.map( o => o.matrixWorld ); b.m[ 2 ].matrixAutoUpdate = b.m[ 2 ].matrixWorldAutoUpdate = false; b.m[ 5 ].matrixWorld = new T.Matrix4(); return { ...b, frame( f ) { w[ 2 ].elements[ 12 ] = f; b.m[ f ].position.z -= 2; } }; }, 'kernel' ],
	nanDepth: [ T => { const b = base( T, 24 ); return { ...b, frame( f ) { b.m[ 3 ].frustumCulled = b.m[ 7 ].frustumCulled = false; b.m[ 3 ].position.x = f === 2 ? NaN : 1; b.m[ 7 ].renderOrder = f === 3 ? NaN : 0; } }; }, 'mixed' ],
	projective: [ T => { const b = base( T ), o = b.m[ 2 ]; o.matrixAutoUpdate = false; return { ...b, frame( f ) { o.matrix.elements[ 3 ] = 0.05 * f; o.matrixWorldNeedsUpdate = true; } }; }, 'kernel' ],
	many: [ T => { const b = base( T, 700, ( K, i ) => K.list[ i % 12 ] ), l = new T.ClippingGroup(); l.add( ...b.m.slice( 0, 90 ) ); b.scene.add( l ); b.m.forEach( ( o, i ) => { o.position.set( Math.sin( i ) * 9, Math.cos( i * 3 ) * 5, - i % 40 ); } ); return b; }, 'kernel' ],

};

/** A random scene of everything above, changed between frames and from inside the walk. */
export const program = seed => ( T, { say, compile = true } ) => {

	const rnd = rng( seed ), int = n => Math.floor( rnd() * n ), one = a => a[ int( a.length ) ], chance = p => rnd() < p;
	const K = kit( T ), scene = new T.Scene(), objs = [], lods = [], groups = [];
	const camera = chance( 0.8 ) ? new T.PerspectiveCamera( 40, 16 / 9, 0.1, 60 ) : new T.OrthographicCamera( - 6, 6, 4, - 4, 0.1, 40 ); camera.position.z = 12;
	const light = new T.DirectionalLight(); light.position.set( 2, 3, 9 ); light.castShadow = chance( 0.4 ); light.shadow.mapSize.set( 64, 64 ); scene.add( light );
	const own = chance( 0.25 ), special = chance( 0.6 ), N = 6 + int( 40 );
	const material = () => chance( 0.12 ) ? Array.from( { length: 1 + int( 6 ) }, () => one( K.list ) ) : one( K.list );

	for ( let i = 0; i < N; i ++ ) {

		let o; const k = int( special ? 24 : 14 );
		if ( k === 14 ) o = new T.Sprite( new T.SpriteMaterial( { transparent: chance( 0.5 ) } ) );
		else if ( k === 15 ) { o = new T.InstancedMesh( one( K.geos ), material(), 2 ); o.setMatrixAt( 0, new T.Matrix4() ); o.setMatrixAt( 1, new T.Matrix4().makeTranslation( 0, 2, 1 ) ); }
		else if ( k === 16 ) o = skinned( T, one( K.list ) ); else if ( k === 17 ) o = batched( T, K, one( K.list ) );
		else if ( k === 18 ) o = new T.Points( one( K.geos ), new T.PointsMaterial() ); else if ( k === 19 ) o = new ( chance( 0.2 ) ? T.LineLoop : T.LineSegments )( one( K.geos ), new T.LineBasicMaterial() );
		else if ( k === 20 ) { o = new T.LOD(); for ( let j = 0; j < 3; j ++ ) { const c = new T.Mesh( one( K.geos ), one( K.list ) ); c.name = `lod${i}.${j}`; o.addLevel( c, j * 5, chance( 0.5 ) ? 0.3 : 0 ); objs.push( c ); } lods.push( o ); if ( chance( 0.1 ) ) o.transition = true; }
		else if ( k === 21 ) o = new T.PointLight(); else if ( k === 22 ) { o = new T.ClippingGroup(); if ( chance( 0.7 ) ) o.clippingPlanes = [ new T.Plane( new T.Vector3( 0, 1, 0 ), 1 ) ]; groups.push( o ); }
		else if ( k === 23 ) { o = new T.BundleGroup(); o.static = chance( 0.5 ); groups.push( o ); } else if ( k < 2 ) { o = new T.Group(); groups.push( o ); }
		else o = new T.Mesh( one( K.geos ), material() );
		o.name = 'o' + i; o.castShadow = o.receiveShadow = chance( 0.7 );
		if ( chance( 0.6 ) ) o.position.set( rnd() * 14 - 7, rnd() * 8 - 4, - int( 8 ) );
		if ( chance( 0.15 ) ) o.renderOrder = int( 4 ) - 1;
		if ( chance( 0.1 ) ) o.occlusionTest = true;
		if ( chance( 0.1 ) ) o.frustumCulled = false;
		if ( chance( 0.06 ) ) o.layers.mask = 2;
		( groups.length && chance( 0.35 ) ? one( groups ) : objs.length && chance( 0.15 ) ? one( objs ) : scene ).add( o ); objs.push( o );

	}

	const act = () => {

		const o = one( objs ), m = one( K.list ), g = one( K.geos ), v = rnd() * 6 - 3, i = int( 3 ), k = int( 21 ), mm = material(), b = one( groups );
		return () => {

			if ( k < 4 ) o.position.setComponent( i, v * 2 ); else if ( k === 4 ) o.rotation.x += v; else if ( k === 5 ) o.visible = ! o.visible; else if ( k === 6 ) o.layers.mask = i + 1;
			else if ( k === 7 ) m.transparent = ! m.transparent; else if ( k === 8 ) m.visible = ! m.visible; else if ( k === 9 ) m.side = i; else if ( k === 10 ) m.forceSinglePass = ! m.forceSinglePass;
			else if ( k === 11 ) o.renderOrder = i - 1; else if ( k === 12 ) g.boundingSphere = null; else if ( k === 13 ) { if ( o.isMesh && ! o.isBatchedMesh ) o.material = mm; }
			else if ( k === 14 ) { if ( o.boundingSphere !== undefined ) o.boundingSphere = null; } else if ( k === 15 ) { if ( b && b.isBundleGroup ) b.needsUpdate = true; else if ( b ) b.enabled = ! b.enabled; }
			else if ( k === 16 ) camera.position.z = 12 + v * 2; else if ( k === 17 ) o.matrixWorld.elements[ 12 + i ] += v; else if ( k === 18 ) o.occlusionTest = ! o.occlusionTest;
			else if ( k === 19 ) { if ( m.transmission !== undefined ) m.transmission = i * 0.5; } else o.frustumCulled = ! o.frustumCulled;

		};

	};

	if ( own ) for ( let i = 1 + int( 2 ); i > 0; i -- ) {

		const o = one( objs ), a = act(), yes = chance( 0.6 ), g = one( K.geos ), what = int( 4 );
		if ( what < 2 && o.intersectsFrustum ) o.intersectsFrustum = () => { say( 'test', o.name, lods.map( l => l.getCurrentLevel() ).join() ); a(); return yes; };
		else if ( what === 2 ) g.computeBoundingSphere = function () { a(); T.BufferGeometry.prototype.computeBoundingSphere.call( this ); };
		else o.onBeforeRender = () => a();

	}

	const view = chance( 0.15 ) ? arrayOf( T, Array.from( { length: 1 + int( 3 ) }, () => rnd() * 16 - 8 ) ) : camera, compiled = chance( 0.15 );
	for ( const l of lods ) if ( chance( 0.4 ) ) l.transition = true;
	const byUser = chance( 0.1 ), unsorted = chance( 0.08 );
	return { scene, camera: view, lods, middle( r, f ) { if ( compiled && compile && f % 3 === 1 ) compiles( r, scene, view ); }, noZ: unsorted, options: { reversedDepthBuffer: chance( 0.25 ) }, K, start( r ) { if ( byUser ) r.setOpaqueSort( ( a, b ) => a.material.id - b.material.id || a.z - b.z ); else if ( seed % 3 === 1 ) r.setOpaqueSort( webglOrder ); r.sortObjects = ! unsorted; }, frame() { for ( let i = int( 6 ); i > 0; i -- ) act()(); } };

};
