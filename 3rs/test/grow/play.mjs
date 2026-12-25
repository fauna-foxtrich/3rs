// Scenes that grow and shrink across the size tests of the organs (cull's TINY, submit's MIN_ITEMS, the childless root), between
// renders and in the middle of one, played on a stand-in for WebGL that records every call. run.mjs plays this on pristine three
// and on this tree and compares frame by frame. argv: the tree, the mode.
// Mode wasm (the default): every play, with __3RS.alwaysWasm, so cull's TINY is 4 and these small scenes go through the organ.
// Mode shipped: TINY as shipped (24), only the plays across it (edge ...), where a scene that leaves the organ and comes back
// could find a stale record. Either way the organ's crossings go to stderr as CROSSINGS n (none on pristine three): run.mjs
// holds them to a floor, so that a play which no longer reaches the organ fails rather than comparing stock with stock.
const MODE = process.argv[ 3 ] || 'wasm';
if ( MODE === 'wasm' ) globalThis.__3RS = { alwaysWasm: true };
const T = await import( process.argv[ 2 ] + '/src/Three.js' );
const CS = await import( process.argv[ 2 ] + '/src/wasm/cull.js' ).then( m => m.cullStats, () => null );
const { makeGL } = await import( '../first-touch/gl.mjs' );
globalThis.self ??= globalThis;
console.warn = () => {};
const HS = x => { let h = 0; for ( let i = 0; i < x.length; i ++ ) h = ( h * 31 + x.charCodeAt( i ) ) | 0; return h; };
const J = v => JSON.stringify( v, ( k, x ) => typeof x === 'number' && Object.is( x, - 0 ) ? '-0' : ( ArrayBuffer.isView( x ) ? [ ...x ].map( String ) : x ) );

function world( shadows = false ) {

	const log = [], canvas = { width: 160, height: 100, clientWidth: 160, clientHeight: 100, style: {}, getContext() { return null; }, addEventListener() {}, removeEventListener() {} };
	const r = new T.WebGLRenderer( { canvas, context: makeGL( log, canvas ) } ); r.shadowMap.enabled = shadows;
	const cam = new T.PerspectiveCamera( 50, 1.6, 0.1, 100 ); cam.position.z = 20;
	const G = [ new T.BoxGeometry(), new T.SphereGeometry( 1, 6, 4 ) ], M = [ new T.MeshBasicMaterial(), new T.MeshStandardMaterial(), new T.MeshLambertMaterial( { transparent: true, opacity: 0.5 } ) ];
	const groups = new T.BoxGeometry(); // two groups, a material array: more items than objects
	groups.clearGroups(); groups.addGroup( 0, 18, 0 ); groups.addGroup( 18, 18, 1 );
	let n = 0;
	const mesh = () => { const k = n ++, o = k % 5 === 4 ? new T.Mesh( groups, [ M[ 0 ], M[ 2 ] ] ) : new T.Mesh( G[ k % 2 ], M[ k % 3 ] ); o.position.set( k % 7 - 3, ( k / 7 | 0 ) - 2, 0 ); o.name = 'm' + k; o.castShadow = shadows && k % 2 === 0; o.receiveShadow = shadows; return o; };
	// each frame: the GL calls (the matrices drawn with are in the uniform uploads) and matrixWorldNeedsUpdate, without reading a matrix:
	// a Matrix4 handed out to user code is watched from then on, and the slab's quiet paths are for objects nobody holds that way
	const frame = ( scene, camera = cam ) => { log.length = 0; r.render( scene, camera ); const objs = []; scene.traverse( o => objs.push( o.name, o.matrixWorldNeedsUpdate ) ); return HS( J( log ) ) + ' ' + HS( J( objs ) ); };
	// at the end of a play: every object's two matrices as well
	frame.last = ( scene, camera = cam ) => { const f = frame( scene, camera ), objs = []; scene.traverse( o => objs.push( o.name, o.matrixWorld.elements, o.modelViewMatrix.elements ) ); return f + ' ' + HS( J( objs ) ); };
	return { r, cam, mesh, frame, M, G };

}

const out = [];
const play = ( name, f ) => { if ( MODE === 'shipped' && ! name.startsWith( 'edge' ) ) return; try { f( ( ...a ) => out.push( name + ' ' + a.join( ' ' ) ) ); } catch ( e ) { out.push( name + ' threw ' + e.message ); } };

// 1. between renders: 0 to 9 children and back, a mesh at a time
play( 'steps', say => { const w = world(), s = new T.Scene(), kids = [];
	for ( let i = 0; i < 10; i ++ ) { s.position.x = i * 0.1; say( i, w.frame( s ) ); const o = w.mesh(); kids.push( o ); s.add( o ); }
	for ( let i = 0; i < 10; i ++ ) { s.rotation.z = i * 0.1; say( 'down', i, w.frame( s ) ); s.remove( kids.pop() ); }
	say( 'end', w.frame.last( s ) ); } );

// 1b. the same with a shadow-casting light (cull's verdicts are kept for the render's shadow pass)
play( 'steps, shadows', say => { const w = world( true ), s = new T.Scene(), kids = [], l = new T.DirectionalLight(); l.castShadow = true; l.shadow.mapSize.set( 16, 16 ); l.position.set( 2, 5, 9 );
	const lone = w.mesh(); lone.add( l ); // the light under a mesh rendered alone, so that a childless root has a shadow pass too
	for ( let i = 0; i < 10; i ++ ) { say( i, w.frame( s ) ); const o = w.mesh(); kids.push( o ); s.add( o ); if ( i === 0 ) s.add( l ); }
	for ( let i = 0; i < 11; i ++ ) { say( 'down', i, w.frame( s ) ); if ( i % 3 === 2 ) say( 'lone', i, w.frame( kids[ 0 ] ?? lone ) ); const o = kids.pop(); if ( o ) s.remove( o ); else s.remove( l ); }
	say( 'end', w.frame.last( s ) ); } );

// 2. the same with jumps: 0, 8, 1, 6, 0, 3, 9, 2
play( 'jumps', say => { const w = world(), s = new T.Scene();
	for ( const k of [ 0, 8, 1, 6, 0, 3, 9, 2, 2, 0 ] ) { while ( s.children.length < k ) s.add( w.mesh() ); while ( s.children.length > k ) s.remove( s.children[ 0 ] ); say( k, w.frame( s ) ); say( k, 'again', w.frame( s ) ); } } );

// 3. in the middle of a render: a mesh's onBeforeRender adds or removes others (three's walk has its array then)
for ( const [ from, to ] of [ [ 2, 7 ], [ 7, 2 ], [ 3, 5 ], [ 5, 3 ], [ 1, 0 ], [ 0, 1 ] ] ) play( `mid ${ from } to ${ to }`, say => {
	const w = world(), s = new T.Scene(), first = w.mesh(); let turn = 0;
	if ( from > 0 ) s.add( first ); while ( s.children.length < from ) s.add( w.mesh() );
	first.onBeforeRender = () => { if ( turn ++ % 2 ) return; while ( s.children.length < to ) s.add( w.mesh() ); while ( s.children.length > to && s.children.length > 1 ) s.remove( s.children.at( - 1 ) ); };
	for ( let i = 0; i < 6; i ++ ) say( i, s.children.length, w.frame( s ) );
	if ( from === 0 ) { s.add( first ); for ( let i = 0; i < 4; i ++ ) say( 'on', i, s.children.length, w.frame( s ) ); } } );

// 4. a lone mesh as the root of a render (a pass's quad) that gains children and loses them, between and during renders
play( 'lone root', say => { const w = world(), q = w.mesh(), kids = [];
	for ( let i = 0; i < 4; i ++ ) { q.rotation.y += 0.1; say( 'turning', i, w.frame( q ) ); } // a root nobody else updates: its own matrices only
	q.matrixAutoUpdate = false; q.position.x = 1; say( 'manual', w.frame( q ) ); q.updateMatrix(); say( 'manual', 'updated', w.frame( q ) ); q.matrixAutoUpdate = true; say( 'auto again', w.frame( q ) );
	q.matrixWorldNeedsUpdate = true; say( 'needs update', w.frame( q ) ); q.matrixWorldAutoUpdate = false; q.position.z = 1; say( 'no world update', w.frame( q ) ); q.matrixWorldAutoUpdate = true; say( 'world update', w.frame( q ) );
	const d = w.mesh(); d.position.x = 2; d.updateMatrix(); d.position.y = 1; say( 'detached', w.frame( d ) ); d.position.z = 3; say( 'detached', 'moved', w.frame( d ) ); // updateMatrix by hand before any pass: its transform lives out of the slab until a pass reaches it
	const held = w.mesh(); held.matrix.makeTranslation( 0, 1, 0 ); say( 'local written', w.frame( held ) ); say( 'local written', 'again', w.frame.last( held ) );
	for ( let i = 0; i < 7; i ++ ) { q.position.y = i * 0.1; say( i, w.frame( q ) ); const k = w.mesh(); kids.push( k ); q.add( k ); }
	q.onBeforeRender = () => { if ( kids.length ) q.remove( kids.pop() ); };
	for ( let i = 0; i < 9; i ++ ) say( 'down', i, w.frame( q ) );
	q.onBeforeRender = () => {}; say( 'end', w.frame.last( q ) ); } );

// 4b. a child of a moved group, taken out and rendered alone: its world is its local now
play( 'taken out', say => { const w = world(), g = new T.Group(), s = new T.Scene(), m = w.mesh(); g.position.set( 3, 1, 0 ); g.rotation.z = 0.5; g.add( m ); s.add( g );
	say( 'in', w.frame( s ) ); g.remove( m ); say( 'alone', w.frame( m ) ); say( 'alone again', w.frame( m ) );
	g.add( m ); say( 'back', w.frame( s ) ); s.remove( g ); say( 'group alone', w.frame( g ) ); m.removeFromParent(); say( 'mesh alone', w.frame.last( m ) ); } );

// 4c. a parent's world moves without its child being updated (updateWorldMatrix without children), then the child is rendered alone
play( 'parent moved', say => { const w = world(), g = new T.Group(), m = w.mesh(); g.add( m ); say( 'group', w.frame( g ) ); say( 'mesh', w.frame( m ) );
	g.position.x = 2; g.updateWorldMatrix( false, false ); say( 'mesh after', w.frame( m ) ); say( 'mesh again', w.frame( m ) );
	m.matrixAutoUpdate = false; say( 'manual', w.frame( m ) ); g.position.x = 3; g.updateWorldMatrix( false, false ); say( 'manual after', w.frame( m ) ); say( 'end', w.frame.last( g ) ); } );

// 5. grandchildren: one child that holds the rest (a scene counted by its children alone would look tiny)
play( 'deep', say => { const w = world(), s = new T.Scene(), g = new T.Group(); s.add( g );
	for ( let i = 0; i < 8; i ++ ) { say( i, w.frame( s ) ); g.add( w.mesh() ); }
	for ( let i = 0; i < 8; i ++ ) { g.remove( g.children[ 0 ] ); say( 'down', i, w.frame( s ) ); } } );

// 6. a small scene rendered inside a large one's render and the other way round, both changing size
play( 'nested', say => { const w = world(), big = new T.Scene(), small = new T.Scene(), rt = new T.WebGLRenderTarget( 8, 8 );
	for ( let i = 0; i < 9; i ++ ) big.add( w.mesh() ); small.add( w.mesh() );
	const hook = big.children[ 3 ]; let k = 0;
	hook.onBeforeRender = ( r ) => { const t = r.getRenderTarget(); r.setRenderTarget( rt ); r.render( small, w.cam ); r.setRenderTarget( t ); if ( k ++ % 3 === 0 ) small.add( w.mesh() ); else if ( small.children.length > 1 ) small.remove( small.children[ 0 ] ); };
	for ( let i = 0; i < 10; i ++ ) { say( i, w.frame( big ) ); if ( i === 4 ) while ( big.children.length > 3 ) big.remove( big.children.at( - 1 ) ); if ( i === 7 ) for ( let j = 0; j < 6; j ++ ) big.add( w.mesh() ); }
	small.onBeforeRender = ( r, s ) => { if ( big.children.length < 12 ) big.add( w.mesh() ); }; // the outer scene grows from inside the inner render
	for ( let i = 0; i < 4; i ++ ) say( 'inner', i, w.frame( big ) ); } );

// 7. one mesh's material array grows the list past MIN_ITEMS while the object count stays below TINY
play( 'items', say => { const w = world(), s = new T.Scene(), g = new T.BoxGeometry(); s.add( new T.Mesh( g, [ w.M[ 0 ] ] ), w.mesh() );
	const o = s.children[ 0 ];
	for ( const k of [ 1, 2, 6, 3, 6, 1 ] ) { g.clearGroups(); for ( let i = 0; i < k; i ++ ) g.addGroup( i * 6, 6, i % 3 ); o.material = Array.from( { length: 3 }, ( _, i ) => w.M[ i ] ); say( k, w.frame( s ) ); say( k, 'again', w.frame( s ) ); } } );

// 8b. material arrays changed in place between renders (cull keeps each group's material and its slot from the last render)
play( 'arrays in place', say => { const w = world(), s = new T.Scene(), arrs = [];
	for ( let i = 0; i < 6; i ++ ) { const g = new T.BoxGeometry(); g.clearGroups(); g.addGroup( 0, 18, 0 ); g.addGroup( 18, 18, 1 ); const a = [ w.M[ i % 3 ], w.M[ ( i + 1 ) % 3 ] ]; arrs.push( a ); const o = new T.Mesh( g, a ); o.position.x = i - 3; s.add( o ); }
	say( 'first', w.frame( s ) ); say( 'again', w.frame( s ) );
	arrs[ 0 ][ 0 ] = w.M[ 2 ]; say( 'swapped', w.frame( s ) ); // the same array, another material at a group
	s.children[ 1 ].geometry.groups[ 0 ].materialIndex = 1; say( 'index', w.frame( s ) );
	arrs[ 2 ].reverse(); say( 'reversed', w.frame( s ) );
	const extra = new T.MeshBasicMaterial(); arrs[ 3 ][ 1 ] = extra; say( 'new material', w.frame( s ) ); extra.visible = false; say( 'new hidden', w.frame( s ) ); extra.visible = true;
	arrs[ 4 ][ 0 ] = null; say( 'null', w.frame( s ) ); arrs[ 4 ][ 0 ] = w.M[ 1 ]; say( 'back', w.frame( s ) );
	w.M[ 0 ].visible = false; say( 'shared hidden', w.frame( s ) ); w.M[ 0 ].visible = true; say( 'end', w.frame.last( s ) ); } );

// 9. records cull keeps of its own (src/wasm/cullkinds.js, the LOD walk in cull.js), changed between renders without a word
play( 'sprite material', say => { const w = world(), s = new T.Scene(), sp = [];
	const M = [ new T.SpriteMaterial( { transparent: false } ), new T.SpriteMaterial( { transparent: false, color: 0xff0000 } ), new T.SpriteMaterial( { transparent: false, color: 0x00ff00 } ), new T.SpriteMaterial() ];
	for ( let i = 0; i < 6; i ++ ) { const x = new T.Sprite( M[ i % 3 ] ); x.position.x = i - 3; sp.push( x ); s.add( x ); } // opaque: three sorts them by material.id
	say( 'first', w.frame( s ) ); sp[ 0 ].material = M[ 2 ]; say( 'swapped', w.frame( s ) ); say( 'again', w.frame( s ) );
	sp[ 4 ].material = M[ 3 ]; say( 'transparent', w.frame( s ) ); sp[ 4 ].material = M[ 0 ]; say( 'back', w.frame( s ) ); sp[ 0 ].material = M[ 0 ]; say( 'end', w.frame.last( s ) ); } );
play( 'lod levels', say => { const w = world(), s = new T.Scene(), lods = [];
	const vis = () => lods.map( l => l.levels.map( v => String( v.object.visible ) ).join( ',' ) + ' ' + l.getCurrentLevel() + ' ' + ( l.calls || 0 ) ).join( ' | ' );
	for ( let i = 0; i < 3; i ++ ) { const l = new T.LOD(); l.addLevel( w.mesh(), 0 ); l.addLevel( w.mesh(), 15 ); l.addLevel( w.mesh(), 30 ); l.position.x = i * 2 - 2; lods.push( l ); s.add( l ); }
	for ( let i = 0; i < 3; i ++ ) s.add( w.mesh() );
	for ( const z of [ 5, 20, 40, 5 ] ) { w.cam.position.z = z; say( z, w.frame( s ), vis() ); } // (a LOD.update of the user's would send the whole scene to stock)
	lods[ 2 ].levels[ 0 ].object.visible = 1; lods[ 2 ].levels[ 2 ].object.visible = 0; // not booleans, at the level as it is: three's update writes booleans over them
	for ( const z of [ 5, 20, 40, 20 ] ) { w.cam.position.z = z; say( 'odd', z, w.frame( s ), vis() ); }
	lods[ 1 ].update = function ( c ) { this.calls = ( this.calls || 0 ) + 1; T.LOD.prototype.update.call( this, c ); }; // the user's own: stock's walk from here
	for ( const z of [ 40, 5 ] ) { w.cam.position.z = z; say( 'own update', z, w.frame( s ), vis() ); }
	w.cam.position.z = 20; say( 'end', w.frame.last( s ), vis() ); } );

// 10. across the shipped TINY ( 24 nodes: the scene and its descendants ), in shipped mode. While a scene is at 24 or under, three's
// walk draws it and cull keeps its records from the last crossing; whatever changes then must be seen when it comes back at 25.
play( 'edge steps', say => { const w = world(), s = new T.Scene(), kids = [];
	const to = n => { while ( kids.length + 1 < n ) { const o = w.mesh(); kids.push( o ); s.add( o ); } while ( kids.length + 1 > n ) s.remove( kids.pop() ); };
	for ( const n of [ 22, 23, 24, 25, 26, 27, 26, 25, 24, 23, 25, 21, 27 ] ) { to( n ); say( n, w.frame( s ) ); }
	const arr = [ w.M[ 0 ], w.M[ 1 ] ], gg = new T.BoxGeometry(); gg.clearGroups(); gg.addGroup( 0, 18, 0 ); gg.addGroup( 18, 18, 1 ); kids[ 13 ].geometry = gg; kids[ 13 ].material = arr; say( 'array', w.frame( s ) );
	to( 24 ); say( 'away', w.frame( s ) ); // in stock's hands: changes cull has not seen
	arr[ 0 ] = w.M[ 2 ]; gg.groups[ 1 ].materialIndex = 0;
	kids[ 0 ].material = w.M[ 2 ]; kids[ 5 ].visible = false; kids[ 7 ].position.y = 4; kids[ 9 ].geometry = w.G[ 1 ]; kids[ 11 ].material = [ w.M[ 1 ], w.M[ 0 ] ]; kids[ 11 ].geometry = new T.BoxGeometry(); kids[ 11 ].geometry.clearGroups(); kids[ 11 ].geometry.addGroup( 0, 18, 0 ); kids[ 11 ].geometry.addGroup( 18, 18, 1 );
	w.M[ 1 ].transparent = true; w.M[ 1 ].needsUpdate = true; kids[ 3 ].renderOrder = 2;
	say( 'away', 'changed', w.frame( s ) ); to( 25 ); say( 'back', w.frame( s ) ); say( 'back', 'again', w.frame( s ) );
	kids[ 5 ].visible = true; to( 24 ); kids[ 0 ].material = w.M[ 0 ]; to( 26 ); say( 'back twice', w.frame( s ) ); w.M[ 1 ].transparent = false; w.M[ 1 ].needsUpdate = true; say( 'end', w.frame.last( s ) ); } );
play( 'edge mid', say => { const w = world(), s = new T.Scene(), first = w.mesh(); let turn = 0; s.add( first ); while ( s.children.length < 22 ) s.add( w.mesh() ); // 23 nodes
	first.onBeforeRender = () => { const n = turn ++ % 4; if ( n === 0 ) while ( s.children.length < 25 ) s.add( w.mesh() ); else if ( n === 2 ) while ( s.children.length > 22 ) s.remove( s.children.at( - 1 ) ); };
	for ( let i = 0; i < 8; i ++ ) say( i, s.children.length, w.frame( s ) ); } );
play( 'edge deep', say => { const w = world(), s = new T.Scene(), g = new T.Group(), h = new T.Group(); s.add( g ); g.add( h ); // a group's grandchildren tip it
	for ( let i = 0; i < 19; i ++ ) h.add( w.mesh() ); for ( let i = 0; i < 2; i ++ ) s.add( w.mesh() ); // 1 + 2 + 19 + 2 = 24
	for ( const k of [ 0, 1, 2, 1, 0, 3, 0 ] ) { while ( g.children.length - 1 < k ) g.add( w.mesh() ); while ( g.children.length - 1 > k ) g.remove( g.children.at( - 1 ) ); g.rotation.z += 0.1; say( k, w.frame( s ) ); }
	h.visible = false; g.add( w.mesh() ); say( 'hidden', w.frame( s ) ); g.remove( g.children.at( - 1 ) ); h.visible = true; h.position.x = 1; say( 'shown', w.frame( s ) ); g.add( w.mesh() ); say( 'end', w.frame.last( s ) ); } );
play( 'edge shadows', say => { const w = world( true ), s = new T.Scene(), l = new T.DirectionalLight(); l.castShadow = true; l.shadow.mapSize.set( 16, 16 ); l.position.set( 2, 5, 9 ); s.add( l );
	while ( s.children.length < 23 ) s.add( w.mesh() ); // 24 nodes
	for ( const k of [ 0, 1, 2, 0, 1 ] ) { while ( s.children.length < 23 + k ) s.add( w.mesh() ); while ( s.children.length > 23 + k ) s.remove( s.children.at( - 1 ) ); s.children[ 4 ].castShadow = k % 2 === 1; say( k, w.frame( s ) ); }
	s.remove( s.children.at( - 1 ) ); l.position.x = - 3; s.children[ 6 ].position.z = 1; say( 'away', w.frame( s ) ); s.add( w.mesh() ); s.add( w.mesh() ); say( 'end', w.frame.last( s ) ); } );
play( 'edge nested', say => { const w = world(), big = new T.Scene(), small = new T.Scene(), rt = new T.WebGLRenderTarget( 8, 8 ); let k = 0;
	for ( let i = 0; i < 30; i ++ ) big.add( w.mesh() ); while ( small.children.length < 23 ) small.add( w.mesh() ); // 31 and 24 nodes
	big.children[ 2 ].onBeforeRender = r => { const t = r.getRenderTarget(); r.setRenderTarget( rt ); r.render( small, w.cam ); r.setRenderTarget( t ); if ( k ++ % 2 === 0 ) small.add( w.mesh() ); else small.remove( small.children.at( - 1 ) ); small.children[ 1 ].position.x = k * 0.1; };
	for ( let i = 0; i < 6; i ++ ) say( i, w.frame( big ) );
	while ( big.children.length > 24 ) big.remove( big.children.at( - 1 ) ); say( 'big at 25', w.frame( big ) ); big.remove( big.children.at( - 1 ) ); say( 'big at 24', w.frame( big ) ); big.add( w.mesh() ); say( 'end', w.frame.last( big ) ); } );

console.log( out.join( '\n' ) );
if ( CS !== null ) console.error( 'CROSSINGS ' + CS.crossings );
