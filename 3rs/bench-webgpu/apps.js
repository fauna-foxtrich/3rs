// Habits of applications that reach into three, put upon a scene of page.js:   same:3000:moved=1:app=groups+wrap+swap
//
//   groups   the meshes hang in groups of eight, and the groups move
//   wrap     a function of the application's in the place of renderer.renderObject: counts, and calls three's
//   swap     the matrices are brought up to date before render(), and for its length Object3D.prototype.updateMatrixWorld does nothing
//   lists    the scene's list of children is written again in every frame, without what the application takes for hidden
//   own      accessors of the application's over `visible` and `matrixWorld` of the groups
//   reads    the application looks at matrixWorld, parent and children of every mesh, every frame
//   stream   a geometry that all meshes share is written in every frame, so that no draw record is good for long
//
// What they have in common: 3rs can do less for such a scene, or nothing, and must not cost it anything then. Results: 3rs/reports/webgpu-apps.md
export function habits( W, names ) {

	const { T, S, renderer, meshes } = W, has = n => names.includes( n ), groups = [], P = T.Object3D.prototype;
	for ( const n of names ) if ( [ 'groups', 'wrap', 'swap', 'lists', 'own', 'reads', 'stream' ].includes( n ) === false ) throw new Error( 'no such habit: ' + n );

	if ( has( 'groups' ) ) for ( let i = 0; i < meshes.length; i += 8 ) { const g = new T.Group(); S.add( g ); g.add( ...meshes.slice( i, i + 8 ) ); groups.push( g ); }
	if ( has( 'own' ) ) for ( const g of groups ) { let on = true; const m = g.matrixWorld, get = { configurable: true, enumerable: true }; Object.defineProperty( g, 'visible', { ...get, get: () => on, set: v => { on = v; } } ); Object.defineProperty( g, 'matrixWorld', { ...get, get: () => m, set: v => m.copy( v ) } ); }
	if ( has( 'wrap' ) ) { const draw = renderer.renderObject; W.drawn = 0; renderer.renderObject = function ( ...a ) { W.drawn ++; draw.apply( this, a ); }; }

	const { mutate } = W, render = renderer.render, all = S.children.slice(), position = meshes[ 0 ].geometry.attributes.position; let sum = 0;

	W.mutate = function appMutate( f ) {

		mutate( f );
		for ( let i = 0; i < groups.length; i ++ ) groups[ i ].rotation.z = Math.sin( f * 0.03 + i ) * 0.1;
		if ( has( 'stream' ) ) position.needsUpdate = true;
		if ( has( 'lists' ) ) S.children = all.filter( ( o, i ) => i < 8 || ( i + f ) % 64 !== 0 );
		if ( has( 'reads' ) ) for ( const o of meshes ) sum += o.matrixWorld.elements[ 12 ] + o.parent.children.length;

	};

	if ( has( 'swap' ) ) renderer.render = function ( s, c ) {

		if ( s !== S ) return render.call( this, s, c );
		const was = P.updateMatrixWorld;
		s.updateMatrixWorld(); c.updateMatrixWorld();
		P.updateMatrixWorld = function () {};
		try { return render.call( this, s, c ); } finally { P.updateMatrixWorld = was; }

	};

	W.sum = () => sum;

}
