// Plays one program (program.mjs) against one copy of three.js and records everything a page could observe.
// A program is a flat list of ops; { op: 'render' } and { op: 'ray' } are ops like the others, and { op: 'hook' }
// carries a body of ops that runs when three first calls that method, event or callback (at its nth call). So a
// "first touch" can fall anywhere: before a render, inside any callback of it, between two renders.
//
// Rule for this file: recording must not touch. Nothing here reads a matrix, a vector or a sphere of an object
// unless an op says so, because the read itself is the thing under test. What a frame did is seen from outside, in
// the GL calls (gl.mjs), the render lists and the calls into hooks. The program ends with a dump that reads it all.
import { PORT_OPS } from './ports.mjs';
import { NEWS_OPS } from './news.mjs';
import { copyof, fields, proxy, toRaw } from './own.mjs';
import { makeGL, makeCanvas } from './gl.mjs';
import { kids, reaches } from './kids.mjs';
import { grp } from './panes.mjs';
import { muteOp } from './muted.mjs';

const num = v => typeof v === 'number' ? v : v === true ? 1 : v === false ? 0 : v === null ? 'null' : v === undefined ? 'undefined' : String( v );
const nums = v => v === null || v === undefined || typeof v !== 'object' ? [ num( v ) ] : v.elements !== undefined ? Array.from( v.elements ) : typeof v.toArray === 'function' ? v.toArray().map( num ) : v.isSphere ? [ ...v.center.toArray(), v.radius ] : v.isBox3 ? [ ...v.min.toArray(), ...v.max.toArray() ] : v.mask !== undefined ? [ v.mask ] : ArrayBuffer.isView( v ) || Array.isArray( v ) ? Array.from( v, num ) : [ 'object' ];

export class World {

	constructor( T, program ) {

		this.T = T;
		this.log = [];
		this.things = new Map(); // id -> object, geometry, material, mixer ...
		this.names = new WeakMap(); // the way back, without writing on user objects
		this.refs = []; // what `read` ops kept
		this.hooks = new Map(); // target -> Map( method -> [ { nth, n, when, body } ] )
		this.undo = [];
		this.depth = 0;
		this.culling = 0; // inside how many intersectsFrustum hooks
		const p = program.cfg;
		this.cfg = p;
		for ( let k = 0; k < ( p.renderers || 1 ); k ++ ) this.newRenderer( k );
		this.renderer = this.get( 'renderer' );
		this.sort = p.sort;
		this.ray = new T.Raycaster();

	}

	newRenderer( k ) {

		const T = this.T, p = this.cfg, canvas = makeCanvas();
		const r = new T.WebGLRenderer( { canvas, context: makeGL( this.log, canvas ) } );
		r.shadowMap.enabled = p.shadows > 0;
		r.shadowMap.type = [ T.PCFShadowMap, T.PCFShadowMap, T.BasicShadowMap, T.VSMShadowMap ][ p.shadows ];
		r.sortObjects = p.sort;
		r.localClippingEnabled = p.clip;
		this.name( k === 0 ? 'renderer' : 'renderer' + k, r );
		this.made = ( this.made || [] ).concat( r );
		return r;

	}

	name( id, o ) { this.things.set( id, o ); if ( o !== null && typeof o === 'object' ) this.names.set( o, id ); if ( o && o.isObject3D ) o.name = id; return o; }
	id( o ) { return o === null || o === undefined ? '-' : this.names.get( o ) || this.names.get( toRaw( o ) ) || '?'; }
	get( id ) { return this.things.get( id ); }
	rec( ...a ) { this.log.push( a ); }

	rest() { for ( const f of this.tasks.splice( 0 ) ) f(); }

	run( ops ) {

		for ( const op of ops ) {

			const f = OPS[ op.op ];
			if ( f === undefined ) throw new Error( 'first-touch: no op ' + op.op );
			let t = op.on === undefined ? undefined : this.get( op.on );
			if ( op.op === 'hook' ) t = toRaw( t );
			if ( op.on !== undefined && ( t === undefined || t === null ) ) continue; // its target was shrunk away
			try { f( this, op, t ); } catch ( e ) { if ( String( e.message ).startsWith( 'first-touch' ) ) throw e; this.rec( 'threw', op.op, e.constructor.name, e.message.replace( /\(reading .*/, '' ) ); if ( op.op === 'render' && this.culling > 0 ) this.log.broken ??= this.log.length; if ( this.trace ) this.trace( op, e ); }

		}

	}

	// three has called a hooked method, callback or event
	fire( target, method, when ) {

		target = toRaw( target );
		const list = this.hooks.get( target )?.get( method );
		if ( list === undefined ) return;
		for ( const h of list ) {

			if ( h.when !== when || ++ h.n !== h.nth || this.depth > 2 ) continue;
			const c = method === 'intersectsFrustum' ? 1 : 0;
			this.depth ++; this.culling += c;
			try { this.run( h.body ); } finally { this.depth --; this.culling -= c; }

		}

	}

	addHook( target, method, h ) {

		let m = this.hooks.get( target );
		if ( m === undefined ) this.hooks.set( target, m = new Map() );
		const fresh = ! m.has( method );
		if ( fresh ) m.set( method, [] );
		m.get( method ).push( h );
		return fresh;

	}

	wrap( target, method, label ) {

		const W = this, orig = target[ method ];
		return function ( ...a ) {

			W.rec( 'call', label, method, W.id( this ) );
			W.fire( target, method, 'pre' );
			const r = typeof orig === 'function' ? orig.apply( this, a ) : undefined;
			W.fire( target, method, 'post' );
			if ( method === 'updateWorldMatrix' ) W.rec( 'returned', W.id( this ), num( a[ 0 ] ), num( a[ 1 ] ), num( a[ 2 ] ), num( r ) );
			return r;

		};

	}

	subclass( Base, methods ) {

		const W = this, C = class extends Base {};
		for ( const m of methods ) C.prototype[ m ] = function ( ...a ) {

			if ( W.names.has( toRaw( this ) ) ) W.rec( 'call', 'class', m, W.id( this ) );
			W.fire( this, m, 'pre' );
			const r = super_( Base, m ).apply( this, a );
			W.fire( this, m, 'post' );
			return r;

		};
		return C;

	}

	lists( scene, renderer ) {

		if ( renderer.renderLists === undefined || ! scene.isScene ) return;
		const l = renderer.renderLists.get( scene, 0 );
		for ( const k of [ 'opaque', 'transmissive', 'transparent' ] ) for ( const it of l[ k ] ) this.rec( 'item', k, this.id( it.object ), this.id( it.geometry ), this.id( it.material ), num( it.groupOrder ), num( it.renderOrder ), this.sort ? num( it.z ) : 0, it.group ? it.group.start : '-' );

	}

	dump() {

		const r = this.rec.bind( this );
		for ( let [ id, o ] of this.things ) {

			o = toRaw( o );
			if ( o === null || typeof o !== 'object' ) continue;
			if ( o.isObject3D ) {

				r( 'dump', id, 'parent', this.id( o.parent ), ...o.children.map( c => this.id( c ) ) );
				for ( const k of [ 'matrixWorld', 'matrix', 'position', 'quaternion', 'scale', 'modelViewMatrix', 'normalMatrix', 'visible', 'layers' ] ) r( 'dump', id, k, ...nums( o[ k ] ) );
				r( 'dump', id, 'rotation', o.rotation.x, o.rotation.y, o.rotation.z );
				if ( o.boundingSphere !== undefined ) r( 'dump', id, 'boundingSphere', ...nums( o.boundingSphere ) );
				if ( o.isLOD ) r( 'dump', id, 'level', o.getCurrentLevel(), o.getTransitionProgress() );
				if ( o.isCamera ) r( 'dump', id, 'inverse', ...nums( o.matrixWorldInverse ) );
				if ( o.skeleton ) r( 'dump', id, 'boneMatrices', ...nums( o.skeleton.boneMatrices ) );
				if ( o.morphTargetInfluences ) r( 'dump', id, 'morph', ...nums( o.morphTargetInfluences ) );
				if ( o.shadow && o.shadow.matrix ) r( 'dump', id, 'shadow', ...nums( o.shadow.matrix ) );

			} else if ( o.isBufferGeometry ) { r( 'dump', id, 'sphere', ...nums( o.boundingSphere ) ); r( 'dump', id, 'box', ...nums( o.boundingBox ) ); }

		}

	}

	end() {

		for ( const f of this.undo.reverse() ) f();
		for ( const r of this.made ) r.dispose();

	}

}

const super_ = ( Base, m ) => Base.prototype[ m ];

function isAbove( a, b ) { a = toRaw( a ); for ( let n = b; n; n = n.parent ) if ( toRaw( n ) === a ) return true; return reaches( a, b ); } // (by the arrays too: kids.mjs)

// ---- making things ----------------------------------------------------------------------------------

function geometry( T, op ) {

	const g = ( () => {

		switch ( op.shape ) {

			case 'box': return new T.BoxGeometry( 1, 1, 1 );
			case 'ball': return new T.SphereGeometry( 0.7, 6, 5 );
			case 'plane': return new T.PlaneGeometry( 1.5, 1.5, 2, 2 );
			case 'soup': return new T.IcosahedronGeometry( 0.8, 1 );
			case 'morph': {

				const b = new T.BoxGeometry( 1, 1, 1 ), a = b.attributes.position.array;
				b.morphAttributes.position = [ new T.Float32BufferAttribute( Array.from( a, v => v * 1.5 ), 3 ), new T.Float32BufferAttribute( Array.from( a, ( v, i ) => v + ( i % 3 ) ), 3 ) ];
				return b;

			}

			case 'morphall': { // positions, normals and uvs, every vertex of a target one way

				const b = new T.BoxGeometry( 1, 1, 1, 2, 1, 1 ), t = ( name, f ) => { const a = b.attributes[ name ]; return new T.Float32BufferAttribute( Array.from( a.array, ( v, i ) => f( v, i % a.itemSize, i ) ), a.itemSize ); }, base = v => op.rel ? 0 : v;
				b.morphAttributes.position = [ t( 'position', ( v, k ) => base( v ) + op.v[ k ] ), t( 'position', ( v, k, i ) => base( v ) + Math.sin( i ) ), t( 'position', v => base( v ) + v ) ];
				b.morphAttributes.normal = [ t( 'normal', ( v, k ) => base( v ) + op.v[ k ] / 4 ), t( 'normal', v => base( v ) - v ), t( 'normal', base ) ];
				b.morphAttributes.uv = [ t( 'uv', ( v, k ) => base( v ) + op.v[ k ] ), t( 'uv', base ), t( 'uv', ( v, k, i ) => base( v ) + Math.cos( i ) ) ];
				b.setAttribute( 'uv1', b.attributes.uv.clone() );
				b.morphTargetsRelative = op.rel;
				return b;

			}

			case 'skin': {

				const b = new T.BoxGeometry( 0.6, 3, 0.6, 1, 4, 1 ), n = b.attributes.position.count, ix = [], w = [];
				if ( op.morph ) b.morphAttributes.position = [ new T.Float32BufferAttribute( Array.from( b.attributes.position.array, v => v * 1.4 ), 3 ) ];
				for ( let i = 0; i < n; i ++ ) { const y = b.attributes.position.getY( i ); const k = Math.min( 1, Math.max( 0, Math.floor( ( y + 1.5 ) / 1.5 ) ) ), f = ( ( y + 1.5 ) % 1.5 ) / 1.5; ix.push( k, k + 1, 0, 0 ); w.push( 1 - f, f, 0, 0 ); }
				b.setAttribute( 'skinIndex', new T.Uint16BufferAttribute( ix, 4 ) ); b.setAttribute( 'skinWeight', new T.Float32BufferAttribute( w, 4 ) );
				return b;

			}

		}

	} )();
	return g;

}

// a user's own shader; `extra` is an attribute no built-in material reads
function shader( T, op ) {

	const raw = op.type === 'raw', u = raw ? 'precision highp float;\nuniform mat4 projectionMatrix; uniform mat4 modelViewMatrix;\nattribute vec3 position;\n' : '';
	return new ( raw ? T.RawShaderMaterial : T.ShaderMaterial )( {
		uniforms: { tint: { value: op.c } },
		vertexShader: u + ( op.map ? 'attribute vec3 extra;\nvoid main() { gl_Position = projectionMatrix * modelViewMatrix * vec4( position + extra, 1.0 ); }' : 'void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }' ),
		fragmentShader: ( raw ? 'precision highp float;\n' : '' ) + 'uniform float tint;\nvoid main() { gl_FragColor = vec4( tint ); }'
	} );

}

function material( T, op ) {

	const M = { basic: T.MeshBasicMaterial, lambert: T.MeshLambertMaterial, phong: T.MeshPhongMaterial, normal: T.MeshNormalMaterial, standard: T.MeshStandardMaterial, line: T.LineBasicMaterial, points: T.PointsMaterial, sprite: T.SpriteMaterial, depth: T.MeshDepthMaterial }[ op.type ];
	const m = M ? new M() : shader( T, op );
	if ( m.color ) m.color.setRGB( op.c, 0.5, 0.25 );
	if ( op.transparent ) { m.transparent = true; m.opacity = 0.5; }
	if ( op.side ) m.side = op.side;
	if ( op.map && 'map' in m ) { m.map = new T.DataTexture( new Uint8Array( 16 ).fill( 90 ), 2, 2 ); m.map.needsUpdate = true; }
	return m;

}

const mats = ( W, ids ) => { const a = ids.map( i => W.get( i ) ).filter( Boolean ); return a.length === 0 ? undefined : ids.length === 1 ? a[ 0 ] : a; };

function object( W, op ) {

	const T = W.T, g = op.geo && W.get( op.geo ), m = op.mat && mats( W, op.mat );
	const C = K => op.sub && op.sub.length > 0 ? W.subclass( K, op.sub ) : K;
	switch ( op.kind ) {

		case 'scene': return new ( C( T.Scene ) )();
		case 'object': return new ( C( T.Object3D ) )();
		case 'group': return new ( C( T.Group ) )();
		case 'mesh': return new ( C( T.Mesh ) )( g, m );
		case 'line': return new ( C( T.Line ) )( g, m );
		case 'points': return new ( C( T.Points ) )( g, m );
		case 'sprite': return new ( C( T.Sprite ) )( m );
		case 'lod': return new ( C( T.LOD ) )();
		case 'instanced': { const o = new ( C( T.InstancedMesh ) )( g, m, 4 ); const mm = new T.Matrix4(); for ( let i = 0; i < 4; i ++ ) o.setMatrixAt( i, mm.makeTranslation( op.v[ i ], op.v[ i + 1 ], op.v[ i + 2 ] ) ); return o; }
		case 'batched': {

			const o = new ( C( T.BatchedMesh ) )( 6, 200, 400, m );
			o.addGeometry( new T.BoxGeometry( 1, 1, 1 ) ); o.addGeometry( new T.SphereGeometry( 0.6, 5, 4 ) );
			const mm = new T.Matrix4();
			for ( let i = 0; i < 4; i ++ ) o.setMatrixAt( o.addInstance( i & 1 ), mm.makeTranslation( op.v[ i ], op.v[ i + 1 ], op.v[ i + 2 ] ) );
			return o;

		}

		case 'skinned': {

			const o = new ( C( T.SkinnedMesh ) )( g, m ), bones = [];
			for ( let i = 0; i < 3; i ++ ) { const b = new T.Bone(); W.name( op.id + 'b' + i, b ); b.position.y = i === 0 ? - 1.5 : 1.5; if ( i > 0 ) bones[ i - 1 ].add( b ); bones.push( b ); }
			if ( op.fields ) fields( T, o, op.fields ); // where a class has them: before bind(), which updates the tree
			if ( op.unbound ) return o;
			o.add( bones[ 0 ] );
			o.bind( W.name( op.id + 'k', new T.Skeleton( bones ) ) );
			return o;

		}

		case 'ambient': return new T.AmbientLight( 0xffffff, 0.3 );
		case 'dir': case 'spot': case 'point': {

			const l = new ( op.kind === 'dir' ? C( T.DirectionalLight ) : op.kind === 'spot' ? C( T.SpotLight ) : C( T.PointLight ) )( 0xffffff, 1 );
			l.castShadow = op.cast; l.shadow.mapSize.set( 32, 32 );
			W.name( op.id + 's', l.shadow ); if ( l.target ) W.name( op.id + 't', l.target );
			return l;

		}

		case 'camera': { const c = new ( C( T.PerspectiveCamera ) )( 60, 1.6, 0.1, 100 ); return c; }
		case 'ortho': return new ( C( T.OrthographicCamera ) )( - 6, 6, 4, - 4, 0.1, 100 );

	}

}

function place( o, op ) {

	if ( op.p ) o.position.set( ...op.p );
	if ( op.r ) o.rotation.set( ...op.r );
	if ( op.s ) o.scale.set( ...op.s );

}

// ---- hook points ---------------------------------------------------------------------------------------

const EVENTS = { dispose: 1, added: 1, removed: 1, childadded: 1, childremoved: 1, loop: 1, finished: 1 };

function hook( W, op, t ) {

	const h = { nth: op.nth, n: 0, when: op.when, body: op.body };
	const label = op.on;
	let target = t, method = op.point;

	if ( EVENTS[ method ] === 1 ) {

		h.when = 'post';
		if ( W.addHook( target, method, h ) && target.addEventListener ) target.addEventListener( method, () => { W.rec( 'event', label, method ); W.fire( target, method, 'post' ); } );
		return;

	}

	if ( method === 'upload' ) { // an attribute's onUploadCallback

		target = t.attributes.position; h.when = 'post';
		if ( target !== undefined && W.addHook( target, method, h ) && target.onUpload ) target.onUpload( () => { W.rec( 'call', label, 'upload' ); W.fire( target, method, 'post' ); } );
		return;

	}

	if ( method === 'indexupload' ) {

		target = t.index; h.when = 'post';
		if ( target && W.addHook( target, method, h ) ) target.onUpload( () => { W.rec( 'call', label, 'indexupload' ); W.fire( target, method, 'post' ); } );
		return;

	}

	if ( method === 'texture' ) {

		target = t.map; h.when = 'post';
		if ( target && W.addHook( target, method, h ) ) target.onUpdate = () => { W.rec( 'call', label, 'texture' ); W.fire( target, method, 'post' ); };
		return;

	}

	if ( method === 'bindcopy' ) { target = t.bindMatrixInverse; method = 'copy'; }
	else if ( method === 'shadowMap' ) { target = t.shadowMap; method = 'render'; }
	else if ( method === 'sort' ) {

		h.when = 'post';
		if ( W.addHook( t, 'sort', h ) ) { let on = true; const cmp = ( a, b ) => { if ( on ) { on = false; W.fire( t, 'sort', 'post' ); on = true; } return a.id - b.id; }; t.setOpaqueSort( cmp ); }
		return;

	} else if ( method === 'interpolant' ) { target = t._interpolants[ op.k % t._interpolants.length ]; method = 'evaluate'; }
	else if ( method === 'binding' ) { target = t._propertyBindings[ op.k % t._propertyBindings.length ].binding; method = 'setValue'; }
	else if ( method === 'mixerApply' ) { target = t._propertyBindings[ op.k % t._propertyBindings.length ]; method = 'apply'; }

	if ( target === undefined || target === null ) return;
	const has = W.hooks.get( target )?.has( method );
	const own = op.classHook === true || ( W.subOf && W.subOf.get( target )?.includes( method ) );
	W.addHook( target, method, h );
	if ( ! has && ! own ) target[ method ] = W.wrap( target, method, label );

}

// ---- the ops -----------------------------------------------------------------------------------------------

const _hit = h => [ h.distance, h.point.x, h.point.y, h.point.z, num( h.faceIndex ), num( h.instanceId ), num( h.batchId ), num( h.index ), ...[ h.uv, h.uv1, h.normal, h.barycoord ].flatMap( v => v ? v.toArray() : '-' ), h.face ? h.face.materialIndex : '-' ];

export const OPS = {

	geo( W, op ) { W.name( op.id, geometry( W.T, op ) ); },
	mat( W, op ) { W.name( op.id, material( W.T, op ) ); },

	obj( W, op ) {

		if ( op.geo && W.get( op.geo ) === undefined || op.mat && mats( W, op.mat ) === undefined ) return;
		const o = object( W, op );
		W.name( op.id, o );
		if ( op.fields && op.kind !== 'skinned' ) fields( W.T, o, op.fields );
		if ( op.sub ) { W.subOf = W.subOf || new Map(); W.subOf.set( o, op.sub ); }
		place( o, op );
		if ( op.cast && ! o.isLight ) o.castShadow = o.receiveShadow = true;
		const p = op.parent && W.get( op.parent );
		if ( p ) { if ( p.isLOD && op.d !== undefined ) p.addLevel( o, op.d, op.hy ); else p.add( o ); }

	},

	...PORT_OPS,
	...NEWS_OPS,
	copyof,
	proxy,
	hook,

	// a method of a class replaced late, for every object of it (taken back at the end of the case)
	classhook( W, op ) {

		const C = W.T[ op.cls ].prototype, m = op.point, had = Object.getOwnPropertyDescriptor( C, m );
		if ( W.hooks.get( C )?.has( m ) ) { W.addHook( C, m, { nth: op.nth, n: 0, when: op.when, body: op.body } ); return; }
		W.addHook( C, m, { nth: op.nth, n: 0, when: op.when, body: op.body } );
		const f = W.wrap( C, m, op.cls );
		C[ m ] = f;
		W.undo.push( () => { if ( had ) Object.defineProperty( C, m, had ); else delete C[ m ]; } );

	},

	// ---- reading and writing through what was read
	read( W, op, t ) {

		const v = op.what.split( '.' ).reduce( ( o, k ) => o === null || o === undefined ? undefined : o[ k ], t );
		W.rec( 'read', op.on, op.what, ...( op.what === 'rotation' ? [ v.x, v.y, v.z ] : nums( v ) ) );
		if ( op.keep !== undefined ) W.refs[ op.keep ] = v;

	},
	poke( W, op ) { // write into something kept earlier

		const v = W.refs[ op.ref ];
		if ( v === undefined || v === null || typeof v !== 'object' ) return;
		if ( v.elements ) { if ( v.elements.length === 16 ) { if ( op.k === 0 ) v.makeTranslation( ...op.v ); else v.elements[ 12 + op.k % 3 ] = op.v[ 0 ]; } else v.elements[ op.k % 9 ] = op.v[ 0 ]; }
		else if ( v.isSphere ) { if ( op.k & 1 ) v.radius = Math.abs( op.v[ 0 ] ); else v.center.set( ...op.v ); }
		else if ( v.isQuaternion ) v.setFromAxisAngle( new W.T.Vector3( 0, 1, 0 ), op.v[ 0 ] );
		else if ( v.mask !== undefined ) v.set( op.k & 3 );
		else if ( v.set ) v.set( ...op.v );

	},
	peek( W, op ) { const v = W.refs[ op.ref ]; if ( v !== undefined ) W.rec( 'peek', op.ref, ...nums( v ) ); },
	ask( W, op, t ) { // reads through methods, which do not hand a matrix out

		const v = new W.T.Vector3( ...op.v );
		if ( op.what === 'pos' ) t.getWorldPosition( v ); else if ( op.what === 'l2w' ) t.localToWorld( v ); else if ( op.what === 'w2l' ) t.worldToLocal( v ); else if ( op.what === 'dir' ) t.getWorldDirection( v ); else t.getWorldScale( v );
		W.rec( 'ask', op.on, op.what, v.x, v.y, v.z );

	},

	// ---- transforms
	move( W, op, t ) { t.position.set( ...op.v ); },
	turn( W, op, t ) { t.rotation.set( ...op.v ); },
	size( W, op, t ) { t.scale.set( ...op.v ); },
	euler( W, op, t ) { // the angles and the quaternion follow each other; 3rs computes stale angles late

		const r = op.ref === undefined ? t.rotation : W.refs[ op.ref ], q = t.quaternion, Q = new W.T.Quaternion().setFromAxisAngle( new W.T.Vector3( 0.6, 0, 0.8 ), op.v[ 1 ] ), log = k => W.rec( 'changed', op.on, k );
		if ( r === undefined || r === null || r.isEuler !== true ) return;
		if ( op.how === 'axis' ) r[ 'xyz'[ op.k % 3 ] ] += op.v[ 0 ]; else if ( op.how === 'order' ) r.order = [ 'YXZ', 'ZXY', 'XYZ' ][ op.k % 3 ]; else if ( op.how === 'reorder' ) r.reorder( 'ZYX' );
		else if ( op.how === 'quat' ) q.copy( Q ); else if ( op.how === 'qy' ) q.y = op.v[ 2 ] / 4; else if ( op.how === 'mul' ) q.multiply( Q ); else if ( op.how === 'slerp' ) q.slerp( Q, 0.3 );
		else if ( op.how === 'copy' ) r.copy( new W.T.Euler( ...op.v, 'YZX' ) ); else if ( op.how === 'fromq' ) r.setFromQuaternion( Q, undefined, op.k % 2 === 0 ); else if ( op.how === 'frome' ) q.setFromEuler( new W.T.Euler( ...op.v ), op.k % 2 === 0 );
		else if ( op.how === 'rot' ) t.rotateX( op.v[ 0 ] ); else if ( op.how === 'flat' ) q.fromArray( [ 0, op.v[ 0 ], 0, 1 ] ); else if ( op.how === 'rcb' ) r._onChange( () => log( 'rotation' ) ); else q._onChange( () => log( 'quaternion' ) );
		if ( op.see ) W.rec( 'euler', op.on, r.x, r.y, r.z, r.order, q.x, q.y, q.z, q.w );

	},
	own( W, op, t ) { // the user's own vector, or another object's, in place of the object's

		const o = op.to === undefined ? undefined : W.get( op.to );
		const v = o !== undefined && o !== t && o[ op.prop ] ? o[ op.prop ] : op.prop === 'quaternion' ? new W.T.Quaternion( 0, 0.6, 0, 0.8 ) : new W.T.Vector3( ...op.v );
		Object.defineProperty( t, op.prop, { value: v, configurable: true, enumerable: true, writable: true } );
		if ( op.keep !== undefined ) W.refs[ op.keep ] = v;

	},
	flag( W, op, t ) { t[ op.prop ] = op.v; },
	// a property of the object, geometry or material becomes the user's accessor: the body runs at its nth read from here on
	getter( W, op, t ) {

		let v = t[ op.prop ], n = 0;
		Object.defineProperty( t, op.prop, { configurable: true, enumerable: true, get() { if ( ++ n === op.nth ) W.run( op.body ); return v; }, set( x ) { v = x; } } );

	},
	mask( W, op, t ) { t.layers.mask = op.v; },
	layers( W, op, t ) { if ( op.v === null ) { t.layers = null; return; } const l = new W.T.Layers(); l.mask = op.v; t.layers = l; },
	pivot( W, op, t ) { t.pivot = op.v === null ? null : new W.T.Vector3( ...op.v ); },
	setmatrix( W, op, t ) { t[ op.prop ].makeTranslation( ...op.v ); if ( op.needs ) t.matrixWorldNeedsUpdate = true; },
	newmatrix( W, op, t ) { const m = new W.T.Matrix4().makeTranslation( ...op.v ); t[ op.prop ] = m; if ( op.keep !== undefined ) W.refs[ op.keep ] = m; },
	alias( W, op, t ) { const o = W.get( op.to ); if ( o && o !== t ) { t.matrix = o.matrixWorld; t.matrixAutoUpdate = false; } },
	compose( W, op, t ) { t.updateMatrix(); },
	update( W, op, t ) { t.updateMatrixWorld( op.force ); },
	updatew( W, op, t ) { t.updateWorldMatrix( op.up, op.down ); },
	applym( W, op, t ) { t.applyMatrix4( new W.T.Matrix4().makeTranslation( ...op.v ) ); },
	look( W, op, t ) { t.lookAt( ...op.v ); },

	// ---- the graph
	add( W, op, t ) { const c = W.get( op.child ); if ( c && ! isAbove( c, t ) ) t.add( c ); },
	attach( W, op, t ) { const c = W.get( op.child ); if ( c && ! isAbove( c, t ) ) t.attach( c ); },
	remove( W, op, t ) { t.removeFromParent(); },
	kids, grp, mute: muteOp,
	clear( W, op, t ) { t.clear(); },
	clone( W, op, t ) { const c = t.clone( op.deep ); W.name( op.id, c ); const p = W.get( op.parent ); if ( p ) p.add( c ); },
	copy( W, op, t ) { const s = W.get( op.from ); if ( s && s !== t && s.type === t.type ) t.copy( s, false ); W.name( op.on, t ); },
	reorder( W, op, t ) { if ( t.children.length > 1 ) { const c = t.children[ 0 ]; t.remove( c ); t.add( c ); } },

	// ---- geometry
	setgeo( W, op, t ) { const g = W.get( op.geo ); if ( g && t.geometry ) { t.geometry = g; if ( op.um && t.updateMorphTargets ) t.updateMorphTargets(); } },
	newattr( W, op, t ) { const a = t.attributes.position; if ( a === undefined ) return; const n = a.clone(); for ( let i = 0; i < n.count; i ++ ) n.setX( i, n.getX( i ) * op.v[ 0 ] ); t.setAttribute( 'position', n ); },
	pokeattr( W, op, t ) { const a = t.attributes[ op.attr ]; if ( a === undefined ) return; a.setX( op.k % a.count, op.v[ 0 ] ); if ( op.range ) a.addUpdateRange( 0, 3 ); if ( ! op.quiet ) a.needsUpdate = true; }, // (quiet: a raycast sees the write, WebGL does not)
	delattr( W, op, t ) { t.deleteAttribute( op.attr ); },
	color( W, op, t ) { const n = t.attributes.position.count; t.setAttribute( 'color', new W.T.Float32BufferAttribute( new Float32Array( n * 3 ).fill( 0.5 ), 3 ) ); },
	index( W, op, t ) {

		if ( op.how === 'null' ) t.setIndex( null );
		else if ( op.how === 'new' ) { const n = t.attributes.position.count - t.attributes.position.count % 3; t.setIndex( Array.from( { length: n }, ( _, i ) => n - 1 - i ) ); }
		else if ( t.index !== null ) { t.index.setX( op.k % t.index.count, op.k % 7 ); t.index.needsUpdate = true; }

	},
	range( W, op, t ) { t.setDrawRange( op.a, op.n === 0 ? Infinity : op.n ); },
	group( W, op, t ) { if ( op.n === 0 ) t.clearGroups(); else t.addGroup( op.a, op.n, op.m ); },
	sphere( W, op, t ) { if ( op.how === 'null' ) t.boundingSphere = null; else if ( op.how === 'new' ) t.boundingSphere = new W.T.Sphere( new W.T.Vector3( ...op.v ), op.r ); else if ( op.how === 'compute' ) t.computeBoundingSphere(); else if ( t.boundingSphere ) t.boundingSphere.radius = op.r; },
	box( W, op, t ) { t.computeBoundingBox(); },
	gmove( W, op, t ) { if ( op.how === 'scale' ) t.scale( ...op.v ); else t.translate( ...op.v ); },
	normals( W, op, t ) { t.computeVertexNormals(); },
	morphs( W, op, t ) { if ( op.how === 'del' ) t.morphAttributes = {}; else if ( op.how === 'rel' ) t.morphTargetsRelative = ! t.morphTargetsRelative; else if ( t.morphAttributes.position ) { t.morphAttributes.position[ 0 ].setX( 0, op.v[ 0 ] ); t.morphAttributes.position[ 0 ].needsUpdate = true; } },
	influence( W, op, t ) { if ( op.how === 'update' ) { if ( t.updateMorphTargets ) t.updateMorphTargets(); } else if ( t.morphTargetInfluences && t.morphTargetInfluences.length > 0 ) t.morphTargetInfluences[ op.k % t.morphTargetInfluences.length ] = op.v[ 0 ]; },
	// attributes shared, swapped and swapped back, interleaved, their buffers replaced
	attr( W, op, t ) {

		const T = W.T, A = t.attributes, a = A[ op.attr ], g = W.get( op.from ), key = op.on + op.attr, s = W.stash = W.stash || new Map();
		if ( op.how === 'share' ) { if ( g && g.attributes[ op.attr ] ) t.setAttribute( op.attr, g.attributes[ op.attr ] ); }
		else if ( op.how === 'shareindex' ) { if ( g ) t.setIndex( g.index ); }
		else if ( op.how === 'out' ) { if ( a ) { s.set( key, a ); const c = a.clone(); c.setX( op.k % c.count, 0.1 ); t.setAttribute( op.attr, c ); } }
		else if ( op.how === 'back' ) { if ( s.has( key ) ) t.setAttribute( op.attr, s.get( key ) ); }
		else if ( op.how === 'iout' ) { if ( t.index ) { s.set( op.on, t.index ); const c = t.index.clone(); c.setX( op.k % c.count, op.k % 5 ); t.setIndex( c ); } }
		else if ( op.how === 'iback' ) { if ( s.has( op.on ) ) t.setIndex( s.get( op.on ) ); }
		else if ( op.how === 'iarray' ) { if ( t.index ) { t.index.array = t.index.array.slice(); t.index.array[ op.k % t.index.count ] = op.k % 5; t.index.needsUpdate = op.v; } }
		else if ( op.how === 'array' ) { if ( a && a.array && ! a.isInterleavedBufferAttribute ) { a.array = a.array.slice(); a.array[ op.k % a.array.length ] = 0.3; a.needsUpdate = op.v; } }
		else if ( op.how === 'dict' ) t.attributes = { ...A };
		else if ( op.how === 'named' ) { if ( a ) t.setAttribute( [ 'uv1', 'uv2', 'tangent', 'extra' ][ op.k % 4 ], op.v ? a : a.clone() ); }
		else if ( op.how === 'grow' ) { if ( a && ! a.isInterleavedBufferAttribute ) { const n = new T.BufferAttribute( new Float32Array( a.array.length * 2 ), a.itemSize ); n.array.set( a.array ); t.setAttribute( op.attr, n ); } }
		else if ( op.how === 'inter' ) { if ( a && ! a.isInterleavedBufferAttribute ) { const b = new T.InterleavedBuffer( new Float32Array( a.array ), a.itemSize ); t.setAttribute( op.attr, new T.InterleavedBufferAttribute( b, a.itemSize, 0 ) ); } }
		else if ( a && a.isInterleavedBufferAttribute ) { // data: another buffer under the same attribute; poke: the same one written

			if ( op.how === 'data' ) { s.set( key + 'd', a.data ); a.data = new T.InterleavedBuffer( a.data.array.slice(), a.data.stride ); }
			else if ( op.how === 'databack' ) { if ( s.has( key + 'd' ) ) a.data = s.get( key + 'd' ); }
			else if ( op.how === 'poke' ) { a.data.array[ op.k % a.data.array.length ] = 0.4; a.data.needsUpdate = op.v; }

		}

	},
	matval( W, op, t ) { // a colour of a material: one component, another Color, none, the first one again, a getter

		const T = W.T, k = op.key, c = t[ k ], s = W.stash = W.stash || new Map(), key = op.on + k;
		if ( c === undefined ) return;
		if ( ! s.has( key ) && c ) s.set( key, c );
		if ( op.how === 'r' ) { if ( c ) c.r = op.v; } else if ( op.how === 'new' ) t[ k ] = new T.Color( op.v, 0.2, 0.7 ); else if ( op.how === 'null' ) t[ k ] = null; else if ( op.how === 'back' ) { if ( s.has( key ) ) t[ k ] = s.get( key ); }
		else { let v = c; Object.defineProperty( t, k, { get() { W.rec( 'get', op.on, k ); return v; }, set( x ) { v = x; }, configurable: true, enumerable: true } ); }

	},
	matmap( W, op, t ) { if ( ! ( 'map' in t ) ) return; if ( op.v ) { t.map = new W.T.DataTexture( new Uint8Array( 16 ).fill( 70 ), 2, 2 ); t.map.needsUpdate = true; } else t.map = null; if ( op.needs ) t.needsUpdate = true; },
	matcopy( W, op, t ) { const s = W.get( op.from ); if ( s && s !== t && s.type === t.type && ! s.isShaderMaterial ) t.copy( s ); },
	output( W, op, t ) { t[ op.prop ] = op.v; },
	fogset( W, op, t ) {

		const f = t.fog, T = W.T, s = W.stash = W.stash || new Map();
		if ( op.how === 'exp' ) t.fog = new T.FogExp2( 0x00ff00, op.v / 10 ); else if ( op.how === 'lin' ) t.fog = new T.Fog( 0x0000ff, op.v, 20 ); else if ( op.how === 'none' ) t.fog = null; else if ( op.how === 'back' ) { if ( s.has( 'fog' ) ) t.fog = s.get( 'fog' ); }
		else if ( f ) { if ( op.how === 'color' ) f.color.g = op.v; else if ( op.how === 'out' ) { s.set( 'fog', f ); t.fog = f.clone(); } else if ( op.how in f ) f[ op.how ] = op.how === 'far' ? 10 + op.v : op.v / 5; }

	},
	light( W, op, t ) {

		if ( op.how === 'color' ) t.color.b = op.v; else if ( op.how === 'intensity' ) t.intensity = op.v; else if ( op.how === 'visible' ) t.visible = op.v > 0.4; else if ( op.how === 'cast' ) t.castShadow = op.v > 0.5;
		else if ( op.how === 'out' ) t.removeFromParent(); else W.get( 's0' ).add( t );

	},
	// another program for a material, and back
	prog( W, op, t ) {

		if ( op.how === 'define' ) t.defines = { ...t.defines, FT: op.k % 3 }; else if ( op.how === 'undefine' ) { if ( t.defines ) delete t.defines.FT; }
		else { const k = op.k % 3; t.onBeforeCompile = s => { W.rec( 'call', op.on, 'compile', k ); s.vertexShader = '#define FTB ' + k + '\n' + s.vertexShader; }; t.customProgramCacheKey = () => 'ft' + k; }
		t.needsUpdate = true;

	},
	ctx( W, op, t ) { // the context lost, restored; a renderer thrown away for a new one

		const c = t.domElement, send = k => { const f = c.on.get( k ); if ( f ) f( { preventDefault() {}, type: k } ); };
		if ( op.how === 'lose' ) { if ( ! c.lost ) { c.lost = true; send( 'webglcontextlost' ); } }
		else if ( op.how === 'restore' ) { if ( c.lost ) { c.lost = false; send( 'webglcontextrestored' ); } }
		else { t.dispose(); const n = W.newRenderer( op.on === 'renderer' ? 0 : 1 ); if ( op.on === 'renderer' ) W.renderer = n; }

	},
	dispose( W, op, t ) { if ( t.dispose ) t.dispose(); },

	// ---- material
	setmat( W, op, t ) { const m = mats( W, op.mat ); if ( m && t.material ) t.material = m; },
	matslot( W, op, t ) { if ( Array.isArray( t.material ) ) { const m = W.get( op.mat[ 0 ] ); if ( m ) t.material[ op.k % 2 ] = m; } },
	matprop( W, op, t ) { t[ op.prop ] = op.v; if ( op.needs ) t.needsUpdate = true; },
	colorset( W, op, t ) { if ( t.color ) t.color.setRGB( ...op.v ); },
	clip( W, op, t ) { t[ op.which ] = op.n === 0 ? ( t.isMaterial ? null : [] ) : [ new W.T.Plane( new W.T.Vector3( 1, 0, 0 ), op.v[ 0 ] ) ]; if ( op.sh ) t.clipShadows = true; },
	clipon( W, op, t ) { t.localClippingEnabled = op.v; },
	depthmat( W, op, t ) { const m = op.how === 'dist' ? new W.T.MeshDistanceMaterial() : new W.T.MeshDepthMaterial(); if ( op.id ) W.name( op.id, m ); if ( op.k ) m.defines = { K: op.k }; if ( op.how === 'dist' ) t.customDistanceMaterial = m; else t.customDepthMaterial = op.how === 'null' ? undefined : m; },
	override( W, op, t ) { t.overrideMaterial = op.mat === null ? null : W.get( op.mat ) || null; },
	background( W, op, t ) { t.background = op.v === null ? null : new W.T.Color( op.v ); },
	fog( W, op, t ) { t.fog = op.v === null ? null : new W.T.Fog( 0xff0000, 1, op.v ); },

	// ---- instances, batches, skeletons, levels
	inst( W, op, t ) {

		if ( ! t.isInstancedMesh ) return;
		const m = new W.T.Matrix4();
		if ( op.how === 'set' ) { t.setMatrixAt( op.k % 4, m.makeTranslation( ...op.v ) ); if ( op.needs ) t.instanceMatrix.needsUpdate = true; }
		else if ( op.how === 'count' ) t.count = op.k % 5;
		else if ( op.how === 'color' ) { t.setColorAt( op.k % 4, new W.T.Color( 0.1, 0.2, 0.3 ) ); t.instanceColor.needsUpdate = true; }
		else if ( op.how === 'sphere' ) t.computeBoundingSphere(); else if ( op.how === 'nosphere' ) t.boundingSphere = null;
		else if ( op.how === 'array' ) t.instanceMatrix = t.instanceMatrix.clone();
		else { t.getMatrixAt( op.k % 4, m ); W.rec( 'inst', op.on, ...m.elements ); }

	},
	batch( W, op, t ) {

		if ( ! t.isBatchedMesh ) return;
		const m = new W.T.Matrix4(), k = op.k % 4;
		if ( op.how === 'set' ) t.setMatrixAt( k, m.makeTranslation( ...op.v ) );
		else if ( op.how === 'visible' ) t.setVisibleAt( k, op.needs );
		else if ( op.how === 'add' ) { const id = t.addInstance( op.k & 1 ); W.rec( 'added', id ); t.setMatrixAt( id, m.makeTranslation( ...op.v ) ); }
		else if ( op.how === 'del' ) t.deleteInstance( k );
		else if ( op.how === 'geo' ) t.setGeometryIdAt( k, op.k & 1 );
		else if ( op.how === 'color' ) t.setColorAt( k, new W.T.Color( 0.1, 0.2, 0.3 ) );
		else if ( op.how === 'sort' ) t.sortObjects = op.needs; else if ( op.how === 'cull' ) t.perObjectFrustumCulled = op.needs;
		else if ( op.how === 'usersort' ) t.setCustomSort( list => { W.rec( 'call', op.on, 'customSort', list.length ); list.sort( ( a, b ) => b.z - a.z ); } );
		else if ( op.how === 'sphere' ) t.computeBoundingSphere(); else if ( op.how === 'nosphere' ) t.boundingSphere = null;
		else if ( op.how === 'optimize' ) t.optimize();
		else if ( op.how === 'newgeo' ) t.setGeometryIdAt( k, t.addGeometry( new W.T.PlaneGeometry( 1, 1 + k ) ) ); else if ( op.how === 'delgeo' ) t.deleteGeometry( op.k & 1 );
		else if ( op.how === 'setgeo' ) t.setGeometryAt( op.k & 1, new W.T.PlaneGeometry( 2 + k, 0.5, 1 + ( k & 1 ) ).translate( op.v[ 0 ], 0, 0 ) ); // (fits in what is reserved for either)
		else if ( op.how === 'extent' ) W.rec( 'extent', op.on, t.getGeometryRangeAt( op.k & 1 ).count, t.getBoundingSphereAt( op.k & 1, new W.T.Sphere() ).radius );
		else { t.getMatrixAt( k, m ); W.rec( 'batch', op.on, num( t.getVisibleAt( k ) ), t.getGeometryIdAt( k ), ...m.elements ); }

	},
	skel( W, op, t ) {

		if ( ! t.isSkinnedMesh ) return;
		if ( op.how === 'pose' ) t.pose(); else if ( op.how === 'inverses' ) t.skeleton.calculateInverses(); else if ( op.how === 'update' ) t.skeleton.update();
		else if ( op.how === 'rebind' ) t.bind( t.skeleton ); else if ( op.how === 'new' ) t.bind( W.name( op.on + 'k', new W.T.Skeleton( t.skeleton.bones.slice() ) ), t.bindMatrix );
		else if ( op.how === 'mode' ) t.bindMode = t.bindMode === 'attached' ? 'detached' : 'attached';
		else if ( op.how === 'sphere' ) t.computeBoundingSphere(); else if ( op.how === 'nosphere' ) t.boundingSphere = null;
		else if ( op.how === 'inverse' ) t.skeleton.boneInverses[ op.k % 3 ].makeTranslation( ...op.v );
		else if ( op.how === 'bone' ) { const o = W.get( op.to ); if ( o && o.isObject3D ) t.skeleton.bones[ op.k % 3 ] = o; }

	},
	lod( W, op, t ) {

		if ( ! t.isLOD ) return;
		if ( op.how === 'auto' ) t.autoUpdate = op.needs; else if ( op.how === 'update' ) { const c = W.get( op.cam ); if ( c ) t.update( c ); }
		else if ( op.how === 'dist' ) { if ( t.levels.length > 0 ) t.levels[ op.k % t.levels.length ].distance = Math.abs( op.v[ 0 ] ) * 4; }
		else if ( op.how === 'level' ) { const c = W.get( op.child ); if ( c && ! isAbove( c, t ) ) t.addLevel( c, Math.abs( op.v[ 0 ] ) * 4 ); } else if ( op.how === 'del' ) { if ( t.levels.length > 0 ) t.removeLevel( t.levels[ 0 ].distance ); }
		W.rec( 'lod', op.on, t.getCurrentLevel(), t.levels.length );

	},

	// ---- lights and shadows
	shadow( W, op, t ) {

		if ( op.how === 'auto' ) t.shadowMap.autoUpdate = op.v; else if ( op.how === 'needs' ) t.shadowMap.needsUpdate = true; else if ( op.how === 'enabled' ) t.shadowMap.enabled = op.v; else t.shadowMap.type = op.v ? W.T.VSMShadowMap : W.T.PCFShadowMap;

	},
	lightshadow( W, op, t ) { if ( ! t.camera ) return; if ( op.how === 'auto' ) t.autoUpdate = op.v; else if ( op.how === 'needs' ) t.needsUpdate = true; else if ( op.how === 'bias' ) t.bias = 0.01;
		else if ( op.how === 'frustum' ) { const f = t.getFrustum(), test = f.intersectsObject; f.intersectsObject = function ( o ) { return test.call( this, o ); }; } // (this light's walks are then three's own)
		else { t.camera.far = 50; t.camera.updateProjectionMatrix(); } },

	oops( W, op, t ) { t.onAfterRender = () => { delete t.onAfterRender; throw new Error( 'oops' ); }; }, // the next render stops in the middle of its list

	// ---- animation
	mixer( W, op, t ) {

		const T = W.T, make = tracks => tracks.map( k => {

			const ts = [ 0, 0.5, 1 ], v = op.v, at = k.node + '.' + k.path;
			if ( k.path === 'quaternion' ) return new T.QuaternionKeyframeTrack( at, ts, [ 0, 0, 0, 1, 0, 0.6, 0, 0.8, 0.6, 0, 0, 0.8 ] );
			if ( k.path === 'visible' ) return new T.BooleanKeyframeTrack( at, ts, [ true, false, true ] );
			if ( k.path === 'material.opacity' ) return new T.NumberKeyframeTrack( at, ts, [ 1, 0.2, 0.7 ] );
			if ( k.path === 'material.color' ) return new T.ColorKeyframeTrack( at, ts, [ 0, 0.2, 1, 0.5, 0, 0.1, 1, 1, 0 ], k.smooth ? T.InterpolateSmooth : undefined );
			if ( ! [ 'position', 'scale', 'morphTargetInfluences' ].includes( k.path ) ) return new T.NumberKeyframeTrack( at, ts, [ 0.1, v[ 1 ], v[ 2 ] ], k.smooth ? T.InterpolateSmooth : undefined ); // one component, or what cannot be bound
			if ( k.path === 'morphTargetInfluences' ) return new T.NumberKeyframeTrack( at, ts, [ 0, 0, 1, 0.5, 0, 1 ] );
			return new T.VectorKeyframeTrack( at, ts, [ v[ 0 ], v[ 1 ], v[ 2 ], 1, 2, v[ 0 ], v[ 2 ], 1, 0.5 ], k.smooth ? T.InterpolateSmooth : undefined );

		} );
		const x = W.name( op.id, new T.AnimationMixer( t ) );
		const a = W.name( op.id + 'a', x.clipAction( new T.AnimationClip( op.id, - 1, make( op.tracks ) ) ) );
		if ( op.once ) a.setLoop( T.LoopOnce );
		const b = op.second && W.name( op.id + 'b', x.clipAction( new T.AnimationClip( op.id + 'b', - 1, make( op.second ) ) ) );
		if ( op.play ) a.play();
		if ( op.halt ) for ( const y of [ a, b ] ) if ( y ) y.play().stop(); // its bindings are bound, and in no table yet

	},
	mix( W, op, t ) { t.update( op.dt ); },
	act( W, op, t ) {

		if ( op.how === 'play' ) t.play(); else if ( op.how === 'stop' ) t.stop(); else if ( op.how === 'pause' ) t.paused = ! t.paused; else if ( op.how === 'weight' ) t.setEffectiveWeight( Math.abs( op.v[ 0 ] ) % 1 ); else if ( op.how === 'time' ) t.time = Math.abs( op.v[ 0 ] ) % 1;
		else if ( op.how === 'scale' ) t.timeScale = op.v[ 0 ]; else if ( op.how === 'fade' ) t.fadeOut( 0.5 ); else if ( op.how === 'reset' ) t.reset(); else if ( op.how === 'additive' ) t.blendMode = W.T.AdditiveAnimationBlendMode; else { const x = t.getMixer(); x.stopAllAction(); if ( op.how === 'uncache' ) x.uncacheRoot( x.getRoot() ); }

	},

	// ---- the frame
	render( W, op, t ) {

		const c = W.get( op.cam );
		if ( ! c ) return;
		const R = W.get( op.by ) || W.renderer, rt = op.by || 'rt';
		W.rec( 'render', op.on, op.cam );
		try {

			if ( op.rt ) { W[ rt ] = W[ rt ] || new W.T.WebGLRenderTarget( 64, 64 ); R.setRenderTarget( W[ rt ] ); }
			R.render( t, c );

		} finally {

			if ( op.rt && W.depth === 0 ) R.setRenderTarget( null );
			W.rec( 'rendered', R.info.render.calls, R.info.render.triangles, R.info.memory.geometries, R.info.memory.textures );
			if ( W.depth === 0 ) W.lists( t, R );

		}

	},
	compile( W, op, t ) { const c = W.get( op.cam ); if ( c ) W.renderer.compile( t, c ); },
	ray( W, op, t ) {

		const r = W.ray, T = W.T;
		r.set( new T.Vector3( ...op.v ), new T.Vector3( ...op.d ).normalize() );
		r.camera = W.get( op.cam ) || null;
		r.layers.mask = op.mask;
		r.params.Line.threshold = r.params.Points.threshold = op.wide || 1;
		let hits;
		try { hits = r.intersectObject( t, true ); } catch ( e ) { flushRay( T ); throw e; }
		W.rec( 'ray', op.on, hits.length );
		for ( const h of hits ) W.rec( 'hit', W.id( h.object ), ..._hit( h ) );

	},
	rest( W ) { W.rest(); }, // the code returns to the event loop: 3rs has work queued for then
	dump( W ) { W.dump(); }

};

// InstancedMesh and BatchedMesh collect an instance's hits in a module-wide array. A raycast that throws half way leaves
// some behind, in r187 too, and the next one that tests any instance reports them as its own. 3rs tests fewer instances
// (those whose sphere is hit), so it can report them later. Not compared: the arrays are emptied here.
function flushRay( T ) {

	const g = new T.BoxGeometry(), m = new T.MeshBasicMaterial(), r = new T.Raycaster( new T.Vector3( 0.1, 0.2, 5 ), new T.Vector3( 0, 0, - 1 ) );
	const a = new T.InstancedMesh( g, m, 1 ), b = new T.BatchedMesh( 1, 24, 36, m );
	a.setMatrixAt( 0, new T.Matrix4() ); b.addInstance( b.addGeometry( g ) );
	for ( const o of [ a, b ] ) if ( ! r.intersectObject( o ).length ) throw new Error( 'first-touch: flushRay' );

}

/** Runs a program on one copy of three and returns its log. */
export function play( T, program, trace ) {

	const W = new World( T, program );
	W.trace = trace;
	W.tasks = [];
	const later = globalThis.queueMicrotask;
	globalThis.queueMicrotask = f => { W.tasks.push( f ); }; // a program runs in one go; its `rest` ops stand for the ends of tasks
	const { warn, error, log } = console;
	console.log = () => {}; // context lost, restored
	console.warn = console.error = ( ...a ) => W.rec( 'console', String( a[ 0 ] ).slice( 0, 200 ) );
	try { W.run( program.ops ); } finally { console.warn = warn; console.error = error; console.log = log; try { W.end(); } catch ( e ) { W.rec( 'threw', 'end', e.message ); } W.rest(); globalThis.queueMicrotask = later; }
	return W.log;

}

/** Index of the first record in which two logs differ, or -1. */
export function differ( a, b ) {

	const n = Math.min( a.length, b.length );
	for ( let i = 0; i < n; i ++ ) {

		const x = a[ i ], y = b[ i ];
		if ( x.length !== y.length ) return i;
		for ( let j = 0; j < x.length; j ++ ) if ( ! Object.is( x[ j ], y[ j ] ) ) return i;

	}

	return a.length === b.length ? - 1 : n;

}
