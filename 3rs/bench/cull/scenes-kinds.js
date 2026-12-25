// Seeded scenes for the kinds the cull organ decides from records of their own (src/wasm/cullkinds.js): Sprites,
// objects with a sphere of their own (SkinnedMesh, InstancedMesh, BatchedMesh, a Mesh born with one), material arrays,
// mixed with everything else that shares their lists. diffScene (scenes.js) keeps its seeds; this is a second generator.
// Many objects sit at the same place with the same material and order, so ties are common.
import { prng } from './scenes.js';

// options: n, seed, only (one kind and plain meshes), calm (no user code, no odd classes), ortho, extent, transmission,
//   nan, upload (attributes with an onUpload callback that changes other objects), heavy (bones: many nodes, few items)
export function kindsScene( T, o ) {

	const R = prng( o.seed );
	const pick = a => a[ Math.floor( R() * a.length ) ];
	const extent = o.extent || 50;
	const log = []; // calls into user code, in order

	const scene = new T.Scene();
	const camera = o.ortho ? new T.OrthographicCamera( - 25, 25, 25, - 25, 0.1, 150 ) : new T.PerspectiveCamera( 55, 1, 0.1, 200 );
	camera.position.set( 0, 0, 35 );
	if ( o.reversed ) camera._reversedDepth = true;

	const all = [], own = [], sprites = [], arrays = [], lods = [], skinned = [], bones = [], parents = [ scene ];

	// ---- geometries and materials
	const geoms = [ new T.BoxGeometry( 1, 2, 1 ), new T.PlaneGeometry( 2, 2 ), new T.ConeGeometry( 1, 2, 5 ), new T.BoxGeometry( 3, 1, 1 ) ];
	geoms[ 1 ].translate( 1, 2, 0 );
	geoms[ 2 ].addGroup( 0, 6, 0 ); geoms[ 2 ].addGroup( 6, 6, 3 ); geoms[ 2 ].addGroup( 12, 3, 9 ); // more groups: one names no material
	const skinGeoms = [];

	for ( let k = 0; k < 3; k ++ ) {

		const g = new T.BoxGeometry( 1, 2 + k, 1 ), count = g.attributes.position.count, si = [], sw = [];
		for ( let i = 0; i < count; i ++ ) { si.push( i % 4, ( i + 1 ) % 4, 0, 0 ); sw.push( 0.6, 0.4, 0, 0 ); }
		g.setAttribute( 'skinIndex', new T.Uint16BufferAttribute( si, 4 ) );
		g.setAttribute( 'skinWeight', new T.Float32BufferAttribute( sw, 4 ) );
		skinGeoms.push( g );

	}

	const mats = [];
	for ( let i = 0; i < 4; i ++ ) mats.push( new T.MeshBasicMaterial() );
	for ( let i = 0; i < 3; i ++ ) mats.push( new T.MeshBasicMaterial( { transparent: true, opacity: 0.5 } ) );
	mats.push( new T.MeshBasicMaterial( { visible: false } ) );
	if ( o.transmission ) mats.push( new T.MeshPhysicalMaterial( { transmission: 0.5 } ), new T.MeshPhysicalMaterial( { transmission: 0.7 } ) );
	const spriteMats = [ new T.SpriteMaterial(), new T.SpriteMaterial(), new T.SpriteMaterial( { transparent: false } ), new T.SpriteMaterial( { transparent: false } ), new T.SpriteMaterial( { visible: false } ) ];
	const spriteGeom = new T.PlaneGeometry( 3, 3 );
	const matArrays = [];
	for ( let i = 0; i < 5; i ++ ) { const a = []; const l = 1 + Math.floor( R() * 6 ); for ( let j = 0; j < l; j ++ ) a.push( R() < 0.1 ? null : pick( mats ) ); matArrays.push( a ); }
	const lineGeom = new T.BufferGeometry().setFromPoints( [ new T.Vector3( - 1, 0, 0 ), new T.Vector3( 1, 1, 0 ) ] );
	const lineMat = new T.LineBasicMaterial( { transparent: true } ), pointMat = new T.PointsMaterial();
	const spots = []; for ( let i = 0; i < 12; i ++ ) spots.push( new T.Vector3( ( R() - 0.5 ) * 20, ( R() - 0.5 ) * 20, ( R() - 0.5 ) * 20 ) );

	// ---- user classes: each must be left to three
	class LoudSprite extends T.Sprite { intersectsFrustum( f ) { log.push( 'sprite', this.id ); return super.intersectsFrustum ? super.intersectsFrustum( f ) : f.intersectsSprite( this ); } }
	class CenterSprite extends T.Sprite { constructor( m ) { super( m ); let c = this.center; Object.defineProperty( this, 'center', { get() { log.push( 'center', this.id ); return c; }, set( v ) { c = v; } } ); } }
	class PickySkin extends T.SkinnedMesh { computeBoundingSphere() { log.push( 'skin', this.id ); super.computeBoundingSphere(); this.boundingSphere.radius *= 3; } }
	class OwnSkin extends T.SkinnedMesh { intersectsFrustum( f ) { log.push( 'ownskin', this.id ); return super.intersectsFrustum( f ); } }
	class PickyInst extends T.InstancedMesh { intersectsFrustum() { log.push( 'inst', this.id ); return this.position.y > 0; } }

	function place( x ) {

		const r = R();
		if ( r < 0.3 ) x.position.copy( pick( spots ) );
		else x.position.set( ( R() - 0.5 ) * extent, ( R() - 0.5 ) * extent, ( R() - 0.5 ) * extent );
		if ( R() < 0.3 ) x.rotation.set( R() * 6, R() * 6, R() * 6 );
		if ( R() < 0.3 ) x.scale.set( 0.3 + R() * 3, 0.3 + R() * 2, 0.3 + R() );

	}

	const material = () => R() < 0.3 && ( o.only === undefined || o.only === 'arrays' ) ? pick( matArrays ) : pick( mats );

	function skeletonOf() {

		if ( skinned.length > 0 && R() < 0.3 ) return pick( skinned ).skeleton; // several meshes, one skeleton
		const b = [];
		for ( let i = 0; i < ( o.heavy ? 40 : 4 ); i ++ ) { const x = new T.Bone(); x.position.y = 0.5; if ( i > 0 ) b[ i - 1 ].add( x ); b.push( x ); }
		scene.add( b[ 0 ] );
		bones.push( b );
		const s = new T.Skeleton( b );
		if ( ! o.calm && R() < 0.2 ) { const u = s.update, quiet = R() < 0.5; s.update = function () { log.push( 'skeleton ' + s.bones.length ); if ( ! quiet ) u.call( this ); if ( quiet || log.length % 3 === 0 ) { for ( const y of own ) if ( y.boundingSphere ) y.boundingSphere.radius = ( y.boundingSphere.radius * 3 ) % 20; } else if ( all.length > 5 ) { const x = all[ log.length * 3 % all.length ]; if ( ! x.isGroup && ! x.isLOD ) x.visible = ! x.visible; /* not above a LOD: the organ runs every LOD.update of the walk first, so one hidden by such code has already chosen its level (trunk too) */ } }; }
		return s;

	}

	const kinds = {

		sprite: () => {

			const C = o.calm || R() < 0.9 ? T.Sprite : ( R() < 0.5 ? LoudSprite : CenterSprite );
			const x = new C( pick( spriteMats ) );
			if ( R() < 0.3 ) x.center.set( R() * 4 - 1, R() * 4 - 1 );
			if ( R() < 0.1 ) x.geometry = spriteGeom;
			sprites.push( x );
			return x;

		},
		skinned: () => {

			const C = o.calm || R() < 0.7 ? T.SkinnedMesh : ( R() < 0.5 ? PickySkin : OwnSkin );
			const x = new C( pick( skinGeoms ), material() );
			x.bind( skeletonOf(), new T.Matrix4() );
			if ( R() < 0.5 ) x.computeBoundingSphere();
			skinned.push( x ); own.push( x );
			return x;

		},
		instanced: () => {

			const C = o.calm || R() < 0.9 ? T.InstancedMesh : PickyInst;
			const x = new C( pick( geoms ), material(), 3 );
			for ( let i = 0; i < 3; i ++ ) x.setMatrixAt( i, new T.Matrix4().makeTranslation( R() * 6, R() * 6, R() * 6 ) );
			if ( R() < 0.5 ) x.computeBoundingSphere();
			own.push( x );
			return x;

		},
		batched: () => {

			const x = new T.BatchedMesh( 4, 200, 400, pick( mats ) );
			for ( let i = 0; i < 2; i ++ ) { const id = x.addInstance( x.addGeometry( geoms[ i ] ) ); x.setMatrixAt( id, new T.Matrix4().makeTranslation( R() * 6, R() * 6, 0 ) ); }
			own.push( x );
			return x;

		},
		arrays: () => { const x = new T.Mesh( pick( geoms ), pick( matArrays ) ); arrays.push( x ); return x; },
		born: () => {

			const x = new T.Mesh( pick( geoms ), material() );
			x.boundingSphere = R() < 0.2 ? null : new T.Sphere( new T.Vector3( R() * 4, 0, 0 ), R() * 6 );
			x.computeBoundingSphere = function () { log.push( 'born', this.id ); this.boundingSphere = new T.Sphere( new T.Vector3(), 2 ); };
			if ( ! o.calm && R() < 0.1 ) { let b = x.boundingSphere; Object.defineProperty( x, 'boundingSphere', { get() { return b && new T.Sphere( b.center, Math.abs( x.position.x ) % 5 ); }, set( v ) { b = v; } } ); }
			own.push( x );
			return x;

		},
		lod: () => {

			const x = new T.LOD();
			x.addLevel( R() < 0.5 ? new T.Mesh( pick( geoms ), pick( mats ) ) : kinds.arrays(), 0 );
			x.addLevel( R() < 0.5 ? kinds.sprite() : kinds.instanced(), 30 );
			x.addLevel( new T.Group().add( kinds.arrays(), kinds.sprite() ), 60 );
			if ( R() < 0.2 ) x.autoUpdate = false;
			const q = R();
			if ( q < 0.2 ) for ( const l of x.levels ) l.hysteresis = 0.4;
			else if ( q < 0.25 ) { x.addLevel( x.levels[ 0 ].object, 29 ); for ( const l of x.levels ) l.hysteresis = 0.4; } // one object, two levels
			else if ( q < 0.3 ) for ( let i = 0; i < 8; i ++ ) x.addLevel( new T.Mesh( geoms[ 0 ], mats[ i % 4 ] ), 10 * i );
			else if ( q < 0.35 ) x.levels[ 1 ].object.removeFromParent();
			else if ( q < 0.4 ) x.update = function ( c ) { this.calls = ( this.calls || 0 ) + 1; /* when: the organ runs all of them before the walk (trunk too) */ T.LOD.prototype.update.call( this, c ); this.levels[ 0 ].object.visible = true; };
			else if ( q < 0.5 ) { const y = kinds.mesh(); x.levels[ 2 ].object.add( new T.LOD().addLevel( y, 0 ).addLevel( kinds.sprite(), 20 ) ); lods.push( y.parent ); }
			lods.push( x );
			return x;

		},
		line: () => new T.Line( lineGeom, lineMat ),
		points: () => new T.Points( lineGeom, pointMat ),
		mesh: () => new T.Mesh( pick( geoms ), pick( mats ) )

	};

	const names = o.only === 'levels' ? [ 'mesh' ] : o.only ? [ o.only, o.only, 'mesh' ] : [ 'sprite', 'sprite', 'skinned', 'instanced', 'arrays', 'born', 'line', 'points', 'mesh', 'mesh', 'mesh', 'lod', 'batched' ];
	const counts = {};

	function make() {

		if ( R() < 0.08 ) { const g = new T.Group(); if ( R() < 0.6 ) g.renderOrder = Math.floor( R() * 4 ) - 1; parents.push( g ); return g; }
		const k = pick( names );
		counts[ k ] = ( counts[ k ] || 0 ) + 1;
		if ( k === 'batched' && counts[ k ] > 6 ) return kinds.mesh();
		const x = kinds[ k ]();
		place( x );
		if ( R() < 0.15 ) x.renderOrder = Math.floor( R() * 4 ) - 1;
		if ( R() < 0.05 ) x.visible = false;
		if ( R() < 0.08 ) x.frustumCulled = false;
		if ( R() < 0.05 ) x.layers.set( 1 );
		return x;

	}

	const uploads = []; // re-uploaded in mutate: a callback then fires at an upload of a geometry the organ knows already
	if ( o.upload ) {

		// objects.update uploads an attribute at its first use, and three then calls the callback: from inside
		// projectObject, before the rest of the scene is looked at. Nothing it changes reports itself.
		for ( let i = 0; i < 4; i ++ ) {

			const g = new T.BoxGeometry(), x = kinds.instanced();
			uploads.push( g );
			x.geometry = g; x.boundingSphere = new T.Sphere( new T.Vector3(), 1e6 );
			g.attributes.position.onUpload( () => {

				log.push( 'upload ' + i );
				for ( const s of own ) if ( s.boundingSphere ) s.boundingSphere.radius *= i % 2 ? 0.2 : 4;
				for ( const p of sprites ) p.center.set( i * 5, 9 );
				if ( arrays.length > 0 ) arrays[ 0 ].geometry.groups.splice( 2 );

			} );
			place( x ); x.visible = i !== 2; scene.add( x ); all.push( x );

		}

	}

	for ( let i = 0; i < o.n; i ++ ) { const p = pick( parents ), x = make(); p.add( x ); all.push( x ); }

	let many = null;

	// more levels than the organ keeps. In 'levels' it is the only LOD and no user code runs: nothing repairs a wrong update
	if ( o.only === 'lod' || o.only === 'levels' ) {

		const x = many = new T.LOD();
		for ( let i = 0; i < 11; i ++ ) x.addLevel( new T.Mesh( geoms[ 0 ], mats[ i % 4 ] ), 5 * i );
		scene.add( x ); all.push( x ); lods.push( x );

	}

	if ( o.nan === 'stock' ) { // the only NaN keys are on items stock code builds; most are always visible

		for ( let i = 0; i < 8; i ++ ) { const x = new PickyInst( geoms[ 0 ], mats[ i % 4 ], 1 ); x.frustumCulled = false; x.position.x = NaN; ( i < 5 ? scene : pick( parents ) ).add( x ); }

	} else if ( o.nan ) for ( let i = 0; i < 4; i ++ ) {

		const x = kinds[ [ 'sprite', 'born', 'arrays', 'skinned' ][ i ] ]();
		x.frustumCulled = false;
		x.position.x = NaN; pick( parents ).add( x );
		const y = pick( own ); if ( y && y.boundingSphere ) y.boundingSphere.radius = NaN;

	}

	// world matrices user code holds: written by hand after the matrix pass, or replaced with a Matrix4 of its own
	const held = all.filter( x => ! x.isGroup && R() < 0.06 );
	for ( const x of held ) if ( R() < 0.2 && ! x.isLOD ) { x.matrixWorld = new T.Matrix4(); x.matrixWorldAutoUpdate = R() < 0.5; }
	const R2 = prng( o.seed + 5 );
	scene.onBeforeRender = () => { for ( const x of held ) if ( R2() < 0.4 ) { const e = x.matrixWorld.elements; e[ 12 ] += R2() * 30 - 15; e[ 14 ] += R2() * 9; } };

	// ---- one step of changes; nothing here tells the organ about itself
	function mutate( step ) {

		for ( const b of bones ) if ( R() < 0.7 ) b[ 1 ].rotation.z = R() * 2; // the pose moves, the sphere stays
		if ( uploads.length > 0 ) uploads[ step % uploads.length ].attributes.position.needsUpdate = true; // (no R(): the seeded scenes stay as they were)

		if ( o.only === 'levels' ) { many.position.copy( camera.position ); many.position.z -= step % 2 === 0 ? 70 : 1; } // its last level, its first

		const quiet = step % 2 === 1 && o.seed % 2 === 0; // only plain data changes: nothing the organ is told of

		for ( let i = 0, k = Math.max( 6, o.n / ( quiet ? 4 : 15 ) ); i < k; i ++ ) {

			let r = R(); const x = pick( all );
			if ( quiet ) r = [ 0.4, 0.6, 0.6, 0.75, 0.8, 0.85 ][ Math.floor( r * 6 ) ];
			if ( r < 0.1 ) x.visible = ! x.visible;
			else if ( r < 0.25 ) place( x );
			else if ( r < 0.3 ) x.renderOrder = Math.floor( R() * 4 ) - 1;
			else if ( r < 0.34 ) x.frustumCulled = ! x.frustumCulled;
			else if ( r < 0.5 && own.length > 0 ) {

				const y = pick( own ), q = R();
				if ( q < 0.3 ) y.boundingSphere = null;
				else if ( q < 0.55 && y.boundingSphere ) y.boundingSphere.radius = R() * 8;
				else if ( q < 0.75 && y.boundingSphere ) y.boundingSphere.center.set( R() * 9, R() * 9, 0 );
				else if ( q < 0.9 ) y.boundingSphere = new T.Sphere( new T.Vector3( R(), R(), R() ), R() * 5 );
				else y.computeBoundingSphere();

			} else if ( r < 0.65 && sprites.length > 0 ) {

				const y = pick( sprites ), q = R();
				if ( q < 0.4 ) y.center.set( R() * 6 - 2, R() * 6 - 2 );
				else if ( q < 0.7 ) y.material = pick( spriteMats );
				else if ( q < 0.8 ) y.geometry = spriteGeom;
				else if ( q < 0.9 ) y.center = new T.Vector2( R() * 9, 0.5 );
				else y.scale.setScalar( R() * 6 );

			} else if ( r < 0.72 && arrays.length > 0 ) {

				const y = pick( arrays ); y.material = R() < 0.2 ? pick( mats ) : pick( matArrays ); if ( R() < 0.3 ) y.geometry = pick( geoms );

			} else if ( r < 0.78 ) { const a = pick( matArrays ); a[ Math.floor( R() * 6 ) ] = R() < 0.2 ? undefined : pick( mats ); }
			else if ( r < 0.82 ) { const g = pick( geoms ), l = g.groups.length, q = R(), i = Math.floor( R() * 9 ); if ( l > 0 && q < 0.5 ) g.groups[ i % l ].materialIndex = Math.floor( R() * 7 ); else if ( g.groups.length < 9 ) g.addGroup( 0, 3, Math.floor( R() * 4 ) ); else g.clearGroups(); }
			else if ( r < 0.87 ) { const m = pick( R() < 0.5 ? mats : spriteMats ), q = R(); if ( q < 0.5 ) m.transparent = ! m.transparent; else m.visible = ! m.visible; }
			else if ( r < 0.875 ) { if ( ! x.isGroup && ! x.isLOD ) { x.matrixWorld = new T.Matrix4(); x.matrixWorld.makeTranslation( R() * 9, 0, 0 ); x.matrixWorldAutoUpdate = R() < 0.5; } }
			else if ( r < 0.92 ) { const p = pick( parents ), y = make(); p.add( y ); all.push( y ); }
			else if ( r < 0.96 ) { if ( x.parent && ! x.isGroup ) x.removeFromParent(); }
			else if ( r < 0.975 ) { if ( x.parent === null ) scene.add( x ); }
			else if ( lods.length > 0 ) {

				const y = pick( lods ), l = pick( y.levels ), q = R();
				if ( q < 0.3 ) l.distance = R() * 60;
				else if ( q < 0.4 ) l.object.visible = [ 0, 1, null, undefined ][ Math.floor( R() * 4 ) ];
				else if ( q < 0.6 ) l.object.visible = R() < 0.5;
				else if ( q < 0.7 ) { const m = kinds.mesh(); y.remove( l.object ); l.object = m; y.add( m ); }
				else if ( q < 0.8 ) y.removeLevel( l.distance );
				else if ( q < 0.9 ) y.update( camera );
				else y.visible = ! y.visible;
				if ( y.levels.length === 0 ) y.addLevel( kinds.mesh(), 0 );

			}

		}

		camera.position.set( ( R() - 0.5 ) * 20, ( R() - 0.5 ) * 20, 20 + R() * 25 );
		camera.rotation.set( ( R() - 0.5 ) * 0.5, ( R() - 0.5 ) * 0.5, 0 );
		if ( step % 2 === 1 ) { camera.zoom = 0.7 + R(); camera.updateProjectionMatrix(); }
		if ( step % 3 === 1 ) camera.layers.toggle( 1 );

	}

	// everything three leaves behind that a user can read
	function state() {

		const s = [];
		for ( const x of own ) { const b = x.boundingSphere; if ( b ) s.push( b.center.x, b.center.y, b.center.z, b.radius ); else s.push( b === null ? 'null' : 'none' ); }
		for ( const l of lods ) { s.push( l._currentLevel, l.calls || 0 ); for ( const c of l.levels ) s.push( c.object.visible === undefined ? 'undefined' : c.object.visible ); }
		for ( const x of skinned ) s.push( x.skeleton.boneMatrices[ 17 ] );
		return s;

	}

	return { scene, camera, mutate, state, log, own, sprites, arrays };

}

/** Every field of every render item, list by list, in order: what WebGLRenderLists holds after a render. */
export function listsOf( renderer, scene, out ) {

	const l = renderer.renderLists.get( scene, 0 );

	for ( const list of [ l.opaque, l.transmissive, l.transparent ] ) {

		out.push( list.length );
		for ( const i of list ) out.push( [ i.id, i.object.id, i.geometry.id, i.material ? i.material.id : - 9, i.materialVariant, i.groupOrder, i.renderOrder, i.z, i.group ? i.geometry.groups.indexOf( i.group ) : - 1 ] );

	}

	return out;

}

export function kindsConfigs( base, many ) {

	const out = [];
	for ( let k = 0; k < many; k ++ ) {

		out.push( { n: 40, frames: 5, only: 'levels', calm: true } );
		for ( const only of [ 'sprite', 'skinned', 'instanced', 'arrays', 'born', 'lod' ] ) out.push( { n: 150, frames: 5, only, calm: k % 2 === 0, transmission: k % 3 === 0 } );
		out.push( { n: 400, frames: 7, calm: true }, { n: 400, frames: 7, calm: true, transmission: true, ortho: true }, { n: 400, frames: 6 }, { n: 400, frames: 6, transmission: true } );
		out.push( { n: 300, frames: 5, sort: false }, { n: 300, frames: 5, custom: true, calm: true, transmission: true }, { n: 300, frames: 5, custom: true } );
		out.push( { n: 300, frames: 5, reversed: true, calm: true, transmission: true }, { n: 300, frames: 5, nan: true }, { n: 300, frames: 5, nan: 'stock', calm: true }, { n: 300, frames: 5, nan: true, calm: true, transmission: true } );
		out.push( { n: 200, frames: 4, upload: true, calm: true }, { n: 200, frames: 4, upload: true, transmission: true }, { n: 40, frames: 5, only: 'skinned', heavy: true, calm: k % 2 === 1 } );
		out.push( { n: 1500, frames: 4, calm: true, extent: 25, transmission: true } ); // most of it visible

	}

	out.forEach( ( c, i ) => { c.seed = base + i; } );
	return out;

}
