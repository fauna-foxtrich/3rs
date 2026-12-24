// Random programs over the same ground: objects are moved, held, written, replaced, hidden, wrapped and handed around, before a frame and from
// callbacks in the middle of it.   program( seed ) gives one for play().
export const program = seed => ( T, { say } ) => {

	let s = ( seed * 2654435761 ) >>> 0 || 1;
	const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }, int = n => Math.floor( rnd() * n ), one = a => a[ int( a.length ) ];
	const { uniform, vec4, objectWorldMatrix } = T.TSL;
	const scene = new T.Scene(), camera = new T.PerspectiveCamera( 50, 16 / 9, 0.1, 100 ); camera.position.z = 16;
	const light = new T.DirectionalLight( 0xffffff, 2 ); light.position.set( 3, 4, 10 ); light.castShadow = rnd() < 0.5; light.shadow.mapSize.set( 128, 128 ); scene.add( light );
	const geos = [ new T.BoxGeometry(), new T.SphereGeometry( 0.6, 6, 4 ) ], objs = [], held = [], own = new T.Matrix4();
	let depth = 0;
	const later = []; // what callbacks do, fixed when they are put in
	const call = i => { if ( depth > 0 ) return; depth ++; try { later[ i ](); } finally { depth --; } };
	const mats = [ new T.MeshStandardMaterial( { color: 0x88aacc } ), new T.MeshBasicMaterial( { color: 0xaa8822 } ), new T.MeshStandardMaterial( { transparent: true, opacity: 0.5, side: T.DoubleSide } ) ];
	const N = 5 + int( 6 );
	for ( let i = 0; i < N; i ++ ) {

		let o; const k = int( 9 );
		if ( k === 0 ) o = new T.Sprite( new T.SpriteMaterial() ); else if ( k === 1 ) { o = new T.InstancedMesh( one( geos ), one( mats ), 2 ); o.setMatrixAt( 1, new T.Matrix4().makeTranslation( 0, 1, 0 ) ); }
		else if ( k === 2 ) o = new T.Group(); else o = new T.Mesh( one( geos ), one( mats ) );
		o.position.set( rnd() * 10 - 5, rnd() * 6 - 3, rnd() * 4 - 2 ); o.castShadow = rnd() < 0.7; o.receiveShadow = rnd() < 0.7;
		( objs.length && rnd() < 0.3 ? one( objs ) : scene ).add( o ); objs.push( o );

	}

	// one change to one object; everything random is drawn now, so that the act is the same whenever it runs
	const act = () => {

		const o = one( objs ), p = one( objs ), v = Math.fround( rnd() * 2 - 1 ), i = int( 3 ), k = int( 18 );
		return () => {

			if ( k < 4 ) o.position.setComponent( i, v * 4 );
			else if ( k === 4 ) o.scale.setComponent( i, v || 1 );
			else if ( k === 5 ) o.rotation.x += v;
			else if ( k === 6 ) { o.position.y += v; o.updateMatrixWorld( true ); }
			else if ( k === 7 ) held.push( o.matrixWorld );
			else if ( k === 8 ) o.matrixWorld.elements[ 12 + i ] += v;
			else if ( k === 9 ) { o.matrixAutoUpdate = ! o.matrixAutoUpdate; o.matrixWorldAutoUpdate = i !== 0; }
			else if ( k === 10 ) o.visible = ! o.visible;
			else if ( k === 11 ) o.layers.mask = i === 0 ? 2 : 1;
			else if ( k === 12 ) { o.receiveShadow = ! o.receiveShadow; o.frustumCulled = i !== 0; }
			else if ( k === 13 ) { if ( o.isMesh && ! o.isInstancedMesh ) o.material = mats[ i ]; o.renderOrder = i; }
			else if ( k === 14 ) { o.matrix.elements[ 13 ] += v; o.matrixWorldNeedsUpdate = true; }
			else if ( k === 15 ) { if ( i === 0 ) { own.makeTranslation( v, v, v ); o.matrixWorld = own; } else own.elements[ 12 ] += v; }
			else if ( k === 16 ) { let a = p; while ( a && a !== o ) a = a.parent; if ( a === null && depth === 0 ) p.add( o ); }
			else { o.updateWorldMatrix( i === 0, i === 1 ); }

		};

	};

	const acts = n => { const a = Array.from( { length: n }, act ); return () => { for ( const f of a ) f(); }; };
	const meshes = objs.filter( o => o.isMesh );
	if ( meshes.length ) for ( let i = int( 4 ); i > 0; i -- ) {

		const o = one( meshes ), id = later.push( acts( 1 + int( 2 ) ) ) - 1, k = int( 5 );
		if ( k < 4 ) o[ [ 'onBeforeRender', 'onAfterRender', 'onBeforeShadow', 'onAfterShadow' ][ k ] ] = () => call( id );
		else { const m = new T.MeshStandardNodeMaterial(), u = vec4( uniform( 0 ).onObjectUpdate( () => { call( id ); return id; } ) ), w = objectWorldMatrix( one( objs ) ).mul( vec4( 1 ) ); m.colorNode = rnd() < 0.5 ? u.add( w ) : w.add( u ); o.material = m; }

	}

	if ( rnd() < 0.25 ) { const i = scene.children.length - 1; scene.children[ i ] = new Proxy( scene.children[ i ], {} ); }

	return { scene, camera, frame() { acts( int( 5 ) )(); }, after() { for ( const m of held ) say( m ); } };

};
