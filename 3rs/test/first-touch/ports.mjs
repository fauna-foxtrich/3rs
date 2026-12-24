// More post-passes for the first-touch programs, as own.mjs:
//   --depth   user code between the draws of one shadow map: customDepthMaterials that are compiled there, objects in arrays by hand
//   --ports   what the shapes, clips, picking and data organs do: solids, curves, tracks, bounds, attributes of every type
import { rngOf } from './program.mjs';

const tools = ( p, salt ) => { const rng = rngOf( p.seed ^ salt ); return { int: n => Math.floor( rng() * n ), coin: ( q = 0.5 ) => rng() < q, pick: a => a[ Math.floor( rng() * a.length ) ], num: s => Math.round( ( rng() - 0.5 ) * 2000 * s ) / 1000 }; };
const idsOf = ( p, f ) => p.ops.filter( f ).map( o => o.id );

export function addDepth( p ) {

	const { int, coin, pick, num } = tools( p, 0xde9780 );
	const first = p.ops.findIndex( o => o.op === 'render' ), meshes = idsOf( p, o => o.op === 'obj' && o.kind === 'mesh' );
	if ( first < 0 || meshes.length < 3 ) return p;
	const l = [];
	if ( p.cfg.shadows === 0 ) { p.cfg.shadows = 1 + int( 3 ); l.push( { op: 'obj', id: 'lx', kind: pick( [ 'dir', 'spot', 'point' ] ), cast: true, p: [ num( 5 ), 4, 5 ], parent: 's0' } ); }
	if ( coin( 0.5 ) ) l.push( { op: 'obj', id: 'ox', kind: 'mesh', geo: pick( idsOf( p, o => o.op === 'geo' ) ), mat: [ pick( idsOf( p, o => o.op === 'mat' && [ 'basic', 'lambert' ].includes( o.type ) ).concat( p.ops.find( o => o.op === 'mat' ).id ) ) ], cast: true }, { op: 'kids', on: coin( 0.8 ) ? 's0' : pick( meshes ), how: 'push', child: 'ox', other: 'ox', k: 0, n: 1 } );
	const act = () => pick( [ () => [], () => [], () => [ { op: 'move', on: pick( meshes ), v: [ num( 3 ), num( 3 ), 0 ] } ], () => [ { op: 'flag', on: pick( meshes ), prop: pick( [ 'castShadow', 'visible', 'frustumCulled' ] ), v: coin() } ], () => [ { op: 'remove', on: pick( meshes ) } ], () => [ { op: 'add', on: pick( meshes ), child: pick( meshes ) } ],
		() => [ { op: 'setgeo', on: pick( meshes ), geo: pick( idsOf( p, o => o.op === 'geo' ) ) } ], () => [ { op: 'kids', on: pick( [ 's0', ...meshes ] ), how: pick( [ 'splice', 'flip', 'swap', 'copy' ] ), child: 'ox', other: 'ox', k: int( 4 ), n: 1 } ] ] )();
	for ( let i = 0, k = 2 + int( 4 ); i < k; i ++ ) {

		const on = pick( meshes );
		l.push( { op: 'flag', on, prop: 'castShadow', v: true }, { op: 'depthmat', on, how: coin( 0.85 ) ? 'depth' : 'dist', id: 'd' + i, k: coin( 0.7 ) ? i + 1 : 0 } );
		if ( coin( 0.8 ) ) l.push( { op: 'hook', on: 'd' + i, point: pick( [ 'onBeforeCompile', 'onBeforeCompile', 'customProgramCacheKey' ] ), nth: 1 + int( 2 ), when: 'pre', body: act() } );
		else l.push( { op: 'hook', on, point: pick( [ 'onBeforeShadow', 'onAfterShadow' ] ), nth: 1 + int( 3 ), when: 'pre', body: act() } );

	}
	// casters with children, which is where a walk interrupted twice lost its place
	for ( let i = int( 3 ); i > 0; i -- ) l.push( { op: 'add', on: pick( meshes ), child: pick( meshes ) } );
	const at = coin( 0.6 ) ? first : first + 1 + int( p.ops.length - first - 1 );
	p.ops.splice( at, 0, ...l );
	return p;

}

const TYPES = [ 'Int8', 'Uint8', 'Uint8Clamped', 'Int16', 'Uint16', 'Int32', 'Uint32', 'Float16', 'Float32', 'Float64' ];
const SOLIDS = [ 'Capsule', 'Circle', 'Cylinder', 'Cone', 'Ring', 'Torus', 'TorusKnot', 'Lathe', 'Dodecahedron', 'Icosahedron', 'Octahedron', 'Tetrahedron', 'Edges', 'Wireframe', 'Shape', 'Extrude', 'Tube', 'Sphere', 'Plane' ];

export function addPorts( p ) {

	const { int, coin, pick, num } = tools( p, 0x90275 );
	const first = p.ops.findIndex( o => o.op === 'render' );
	if ( first < 0 ) return p;
	const geos = idsOf( p, o => o.op === 'geo' ), users = idsOf( p, o => o.op === 'obj' && [ 'mesh', 'line', 'points', 'skinned' ].includes( o.kind ) ), objs = idsOf( p, o => o.op === 'obj' && ! /camera|ortho/.test( o.kind ) );
	const skins = idsOf( p, o => o.op === 'obj' && o.kind === 'skinned' ), curves = [];
	if ( users.length === 0 ) return p;
	const v = () => [ num( 2 ), num( 2 ), num( 2 ) ], attr = () => pick( [ 'position', 'position', 'normal', 'uv', 'color' ] );

	const OPS = [
		[ 4, () => ( { op: 'recast', on: pick( geos ), attr: attr(), as: pick( TYPES ), norm: coin(), inter: coin( 0.35 ), nan: coin( 0.08 ) } ) ],
		[ 6, () => ( { op: 'gop', on: pick( geos ), attr: attr(), how: pick( [ 'matrix4', 'normalMatrix', 'direction', 'matrix3', 'normals', 'unit', 'tangents', 'flat', 'box', 'sphere', 'copyat', 'clone', 'getter', 'ungetter', 'version', 'past' ] ), v: v(), k: int( 9 ) } ) ],
		[ 4, () => ( { op: 'precise', on: pick( objs ), exact: coin( 0.7 ) } ) ],
		[ 2, () => ( { op: 'distances', on: pick( users ) } ) ],
		[ 5, () => { const id = 'gp' + geos.length; const o = { op: 'solid', id, kind: pick( SOLIDS ), k: [ 1 + int( 7 ), 1 + int( 5 ), int( 5 ) ], v: v(), of: pick( geos ), curve: curves.length > 0 ? pick( curves ) : undefined, use: coin( 0.7 ) ? pick( users ) : undefined }; geos.push( id ); return o; } ],
		[ 3, () => { const id = 'cv' + curves.length; curves.push( id ); return { op: 'curve', id, kind: pick( [ 'spline', 'spline2', 'line', 'bezier', 'arc', 'path', 'shape' ] ), pts: Array.from( { length: 4 + int( 4 ) }, v ), closed: coin( 0.3 ) }; } ],
		[ 5, () => curves.length === 0 ? null : { op: 'curveop', on: pick( curves ), how: pick( [ 'points', 'spaced', 'frames', 'length', 'edit', 'divisions', 'update', 'patch', 'edit', 'pointat', 'lengths', 'tension', 'close', 'part', 'part' ] ), k: 1 + int( 9 ), v: v() } ],
		[ 5, () => ( { op: 'track', id: pick( [ 'tr0', 'tr1', 'tr2' ] ), type: pick( [ 'Number', 'Vector', 'Quaternion', 'Color' ] ), how: pick( [ 'make', 'make', 'shift', 'scale', 'trim', 'optimize', 'validate', 'subclip', 'additive', 'clone', 'poke', 'order', 'patch', 'sort' ] ), n: 1 + int( 20 ), v: v(), flat: coin( 0.4 ), smooth: coin( 0.2 ) } ) ],
		[ 3, () => ( { op: 'clipop', how: pick( [ 'shift', 'scale', 'optimize', 'trim', 'subclip' ] ), k: int( 3 ), v: v() } ) ],
		[ 3, () => skins.length === 0 ? null : { op: 'pose', on: pick( skins ), hold: int( 64 ), k: int( 3 ), turn: coin( 0.6 ), leaf: coin( 0.2 ), own: coin( 0.2 ) ? pick( [ 'matrix', 'matrixWorld', 'both' ] ) : undefined } ],
		[ 2, () => skins.length === 0 ? null : { op: 'weights', on: pick( skins ), as: pick( [ null, 'Uint8', 'Uint16' ] ), v: v() } ],
		[ 4, () => ( { op: 'ray', on: coin( 0.6 ) ? 's0' : pick( users ), v: [ num( 2 ), num( 2 ), 12 ], d: [ num( 1 ), num( 1 ), - 11.3 ], cam: 'c0', mask: 1, wide: 0.1 + int( 4 ) / 2 } ) ]
	];
	const total = OPS.reduce( ( s, o ) => s + o[ 0 ], 0 );
	const one = () => { let x = int( total ), k = 0; while ( ( x -= OPS[ k ][ 0 ] ) >= 0 ) k ++; return OPS[ k ][ 1 ](); };

	for ( let i = 6 + int( 14 ), at = int( first + 1 ) + 1; i > 0; i -- ) { // in order: later ones use what earlier ones made

		at = Math.min( p.ops.length, Math.max( at, first ) + int( 4 ) );
		const host = coin( 0.15 ) ? p.ops.slice( at ).find( o => o.op === 'hook' && o.body ) : undefined;
		const o = one();
		if ( o === null ) continue;
		if ( host !== undefined && o.id === undefined ) { host.body.push( o ); continue; }
		p.ops.splice( at, 0, o );
		// what has just changed is used at once, or the organs seldom meet it
		if ( coin( 0.4 ) ) continue;
		if ( ( o.op === 'recast' || o.op === 'gop' && [ 'getter', 'past', 'ungetter' ].includes( o.how ) ) ) p.ops.splice( ++ at, 0, coin( 0.6 ) ?
			{ op: 'solid', id: 'gq' + i, kind: pick( [ 'Edges', 'Wireframe' ] ), k: [ 1 + int( 7 ), 1, 1 ], v: v(), of: o.on } : { op: 'gop', on: o.on, attr: o.attr, how: pick( [ 'matrix4', 'direction', 'normals', 'box', 'sphere', 'flat', 'unit' ] ), v: v(), k: 0 } );
		else if ( o.op === 'curveop' && ! [ 'points', 'spaced', 'frames', 'length' ].includes( o.how ) ) {

			p.ops.splice( at, 0, { op: 'curveop', on: o.on, how: pick( [ 'points', 'spaced', 'length' ] ), k: 5 + int( 9 ), v: v() } ); // before it and after it
			p.ops.splice( at += 2, 0, { op: 'curveop', on: o.on, how: pick( [ 'points', 'spaced', 'spaced', 'frames', 'length' ] ), k: 5 + int( 9 ), v: v() } );

		}

	}

	return p;

}

// ---- the ops

const bits = new DataView( new ArrayBuffer( 8 ) );
function digest( a ) { let h = 2166136261; for ( let i = 0; i < a.length; i ++ ) { const x = a[ i ]; bits.setFloat64( 0, Object.is( x, - 0 ) ? - 0 : x === x ? x : NaN ); h = Math.imul( h ^ bits.getInt32( 0 ), 16777619 ); h = Math.imul( h ^ bits.getInt32( 4 ), 16777619 ); } return a.constructor.name + a.length + ':' + ( h >>> 0 ).toString( 16 ); }
const vectors = l => digest( Float64Array.from( l.flatMap( q => [ q.x, q.y, q.z === undefined ? 0 : q.z ] ) ) );
function see( W, g ) { W.rec( 'geometry', W.id( g ), g.index ? digest( g.index.array ) : '-', ...Object.keys( g.attributes ).sort().map( k => { const a = g.attributes[ k ]; return k + ' ' + digest( a.isInterleavedBufferAttribute ? a.data.array : a.array ) + ' ' + a.itemSize + a.normalized; } ), ...( g.groups || [] ).flatMap( x => [ x.start, x.count, x.materialIndex ] ) ); }

function curveOf( T, op ) {

	const q = op.pts.map( a => new T.Vector3( ...a ) ), f = op.pts.map( a => new T.Vector2( a[ 0 ], a[ 1 ] ) );
	switch ( op.kind ) {

		case 'spline': return new T.CatmullRomCurve3( q, op.closed, [ 'centripetal', 'chordal', 'catmullrom' ][ q.length % 3 ] );
		case 'spline2': return new T.SplineCurve( f );
		case 'line': return new T.LineCurve3( q[ 0 ], q[ 1 ] );
		case 'bezier': return new T.CubicBezierCurve3( ...q.slice( 0, 4 ) );
		case 'arc': return new T.EllipseCurve( 0, 0, 1 + Math.abs( f[ 0 ].x ), 1, 0, f[ 1 ].x * 2, op.closed );
		case 'path': { const c = new T.Path(); c.moveTo( f[ 0 ].x, f[ 0 ].y ); c.lineTo( f[ 1 ].x, f[ 1 ].y ); c.quadraticCurveTo( f[ 2 ].x, f[ 2 ].y, f[ 3 ].x, f[ 3 ].y ); if ( op.closed ) c.closePath(); return c; }
		case 'shape': { const c = new T.Shape(); c.moveTo( - 1, - 1 ); c.lineTo( 1 + Math.abs( f[ 0 ].x ), - 1 ); c.bezierCurveTo( 2, 0, 1.5, 0.5, 1, 1 + Math.abs( f[ 1 ].y ) ); c.lineTo( - 1, 1 ); if ( op.closed ) { const h = new T.Path(); h.absarc( 0, 0, 0.3, 0, Math.PI * 2, true ); c.holes.push( h ); } return c; }

	}

}

function trackOf( T, op ) {

	const size = { Number: 1, Vector: 3, Quaternion: 4, Color: 3 }[ op.type ], times = [], values = [];
	for ( let i = 0; i < op.n; i ++ ) { times.push( i * 0.25 ); for ( let k = 0; k < size; k ++ ) values.push( op.flat && i % 4 !== 0 ? 0.5 : Math.sin( i * ( k + 1 ) + op.v[ 0 ] ) ); }
	return new T[ op.type + 'KeyframeTrack' ]( op.type === 'Quaternion' ? 'x.quaternion' : op.type === 'Vector' ? 'x.position' : 'x.material.opacity', times, values, op.smooth && op.type !== 'Quaternion' ? T.InterpolateSmooth : undefined );

}

function doTrack( T, t, how, v ) {

	if ( how === 'shift' ) t.shift( v[ 0 ] ); else if ( how === 'scale' ) t.scale( Math.abs( v[ 0 ] ) + 0.1 ); else if ( how === 'trim' ) t.trim( 0.3, 2 + v[ 1 ] ); else if ( how === 'optimize' ) t.optimize();

}

export const PORT_OPS = {

	recast( W, op, g ) {

		const T = W.T, a = g.attributes && g.attributes[ op.attr ];
		if ( ! a || a.isInterleavedBufferAttribute ) return;
		const F = op.as === 'Float16', A = F ? Uint16Array : globalThis[ op.as + 'Array' ], n = a.count * a.itemSize, src = a.array, whole = /nt/.test( op.as ), top = { 1: 127, 2: 32767, 4: 2147483647 }[ A.BYTES_PER_ELEMENT ];
		const w = op.inter ? a.itemSize + 1 : a.itemSize, out = new A( a.count * w );
		for ( let i = 0; i < n; i ++ ) { const x = Number.isFinite( src[ i ] ) ? src[ i ] : 0, y = F ? T.DataUtils.toHalfFloat( x ) : whole ? op.norm ? Math.max( - 1, Math.min( 1, x ) ) * top : x * 3 : x; out[ Math.floor( i / a.itemSize ) * w + i % a.itemSize ] = y; }
		if ( op.nan && ! whole && ! F ) out[ 1 ] = NaN;
		const at = g.attributes[ op.attr ] = op.inter ? new T.InterleavedBufferAttribute( new T.InterleavedBuffer( out, w ), a.itemSize, 0, whole && op.norm ) : F ? new T.Float16BufferAttribute( out, a.itemSize ) : new T.BufferAttribute( out, a.itemSize, whole && op.norm );
		W.rec( 'recast', at.count, at.getX( 0 ), at.getY( at.count - 1 ) );

	},

	gop( W, op, g ) {

		const T = W.T, a = g.attributes && g.attributes[ op.attr ], m = new T.Matrix4().makeRotationFromEuler( new T.Euler( ...op.v ) ).setPosition( op.v[ 0 ], op.v[ 1 ], 0 );
		switch ( op.how ) {

			case 'matrix4': if ( a ) a.applyMatrix4( m ); break;
			case 'normalMatrix': if ( a ) a.applyNormalMatrix( new T.Matrix3().getNormalMatrix( m ) ); break;
			case 'direction': if ( a ) a.transformDirection( m ); break;
			case 'matrix3': if ( a && a.applyMatrix3 ) a.applyMatrix3( new T.Matrix3().setFromMatrix4( m ) ); break;
			case 'normals': g.computeVertexNormals(); break;
			case 'unit': g.normalizeNormals(); break;
			case 'tangents': if ( g.index && g.attributes.position && g.attributes.normal && g.attributes.uv ) g.computeTangents(); break;
			case 'flat': if ( g.index ) see( W, g.toNonIndexed() ); break;
			case 'box': g.computeBoundingBox(); W.rec( 'box', ...g.boundingBox.min.toArray(), ...g.boundingBox.max.toArray() ); break;
			case 'sphere': g.computeBoundingSphere(); W.rec( 'sphere', ...g.boundingSphere.center.toArray(), g.boundingSphere.radius ); break;
			case 'copyat': if ( a && a.copyAt ) a.copyAt( op.k % a.count, a, 0 ); break;
			case 'clone': if ( a ) { const c = a.clone(); W.rec( 'clone', digest( c.isInterleavedBufferAttribute ? c.data.array : c.array ) ); } break;
			case 'getter': if ( a ) { const get = a.getX; a.getX = function ( i ) { return get.call( this, i ) + 0.25; }; } break; // seen from here on, by loops that ran before as well
			case 'ungetter': if ( a ) delete a.getX; break;
			case 'version': if ( a ) a.needsUpdate = true; break;
			case 'past': if ( g.index ) { const l = g.index.array; l[ op.k % l.length ] = 9000 + op.k; }

		}

		see( W, g );

	},

	precise( W, op, t ) { const b = new W.T.Box3().setFromObject( t, op.exact ); W.rec( 'bounds', ...b.min.toArray(), ...b.max.toArray() ); },
	distances( W, op, t ) { if ( t.computeLineDistances ) { t.computeLineDistances(); see( W, t.geometry ); } },

	solid( W, op ) {

		const T = W.T, [ a, b, c ] = op.k, src = W.get( op.of ), kept = W.get( op.curve ), P = l => l.map( x => new T.Vector2( x[ 0 ], x[ 1 ] ) );
		const shape = kept && kept.extractPoints ? kept : curveOf( T, { kind: 'shape', pts: [ op.v, op.v, op.v, op.v ], closed: c > 2 } ), curve = kept && kept.isCatmullRomCurve3 ? kept : curveOf( T, { kind: 'spline', pts: [ [ 0, 0, 0 ], op.v, [ 1, 2, 0 ], [ 2, 0, 1 ] ], closed: false } );
		const g = {
			Capsule: () => new T.CapsuleGeometry( 0.5, 1, a, b + 2, b ), Circle: () => new T.CircleGeometry( 1, a + 2, 0, 1 + op.v[ 0 ] ), Cylinder: () => new T.CylinderGeometry( a / 4, b / 4, 1, a + 2, b, c > 2 ), Cone: () => new T.ConeGeometry( 1, 1, a + 2, b ),
			Ring: () => new T.RingGeometry( 0.4, 1, a + 2, b ), Torus: () => new T.TorusGeometry( 1, 0.3, a + 1, b + 2 ), TorusKnot: () => new T.TorusKnotGeometry( 1, 0.3, a * 3, b + 2, 1 + a % 3, 2 + c % 3 ), Lathe: () => new T.LatheGeometry( P( [ [ 0.1, - 1 ], [ 1 + op.v[ 1 ] / 4, 0 ], [ 0.5, 1 ] ] ), a + 2, 0, 5 ),
			Dodecahedron: () => new T.DodecahedronGeometry( 1, c % 3 ), Icosahedron: () => new T.IcosahedronGeometry( 1, c % 3 ), Octahedron: () => new T.OctahedronGeometry( 1, c % 3 ), Tetrahedron: () => new T.TetrahedronGeometry( 1, c % 3 ),
			Edges: () => new T.EdgesGeometry( src, 1 + a * 10 ), Wireframe: () => new T.WireframeGeometry( src ), Shape: () => new T.ShapeGeometry( shape, a + 1 ), Extrude: () => new T.ExtrudeGeometry( shape, { depth: 1, steps: a, curveSegments: b, bevelEnabled: c > 2, bevelSegments: 2, extrudePath: c === 1 ? curve : undefined } ),
			Tube: () => new T.TubeGeometry( curve, a * 2, 0.2, b + 2, c > 3 ), Sphere: () => new T.SphereGeometry( 1, a + 2, b + 1 ), Plane: () => new T.PlaneGeometry( 1, 2, a, b )
		}[ op.kind ]();
		W.name( op.id, g ); see( W, g );
		const t = op.use && W.get( op.use );
		if ( t && ! t.isSkinnedMesh && g.attributes.position ) t.geometry = g;

	},

	curve( W, op ) { W.name( op.id, curveOf( W.T, op ) ); },

	curveop( W, op, c ) {

		switch ( op.how ) {

			case 'points': W.rec( 'points', vectors( c.getPoints( op.k ) ) ); break;
			case 'spaced': W.rec( 'spaced', vectors( c.getSpacedPoints( op.k ) ) ); break;
			case 'frames': if ( c.isCatmullRomCurve3 || c.isLineCurve3 || c.isCubicBezierCurve3 ) { const f = c.computeFrenetFrames( op.k, op.v[ 0 ] > 0 ); W.rec( 'frames', vectors( f.tangents ), vectors( f.normals ), vectors( f.binormals ) ); } break;
			case 'length': W.rec( 'length', c.getLength(), digest( Float64Array.from( c.getLengths( op.k ) ) ) ); break;
			case 'edit': { const q = c.points ? c.points[ op.k % c.points.length ] : c.v1 || ( c.curves && c.curves[ 0 ] && c.curves[ 0 ].v2 ); if ( q ) q.x += op.v[ 0 ]; else if ( c.xRadius ) c.xRadius += 0.3; break; } // the lengths three keeps are now old, until updateArcLengths()
			case 'divisions': c.arcLengthDivisions = 5 * op.k; break;
			case 'update': c.updateArcLengths(); break;
			case 'part': if ( c.curves ) { const q = c.curves[ op.k % c.curves.length ]; if ( op.v[ 0 ] > 0 ) q.needsUpdate = true; else q.arcLengthDivisions = 10 * op.k; if ( q.v2 ) q.v2.x += op.v[ 1 ]; } break; // one curve of a path that has been measured
			case 'pointat': { const f = c.getPointAt; c.getPointAt = function ( u, o ) { return f.call( this, u * u, o ); }; break; }
			case 'lengths': { const f = c.getLengths; c.getLengths = function ( n ) { return f.call( this, n ).map( ( x, i ) => x * ( 1 + i / 100 ) ); }; break; }
			case 'tension': if ( c.tension !== undefined ) { c.tension = Math.abs( op.v[ 0 ] ); c.curveType = 'catmullrom'; c.needsUpdate = true; } break;
			case 'close': c.closed = ! c.closed; c.needsUpdate = op.k > 4; break;
			case 'patch': { const f = c.getPoint; c.getPoint = function ( t, o ) { const q = f.call( this, t, o ); q.y += 0.5; return q; }; }

		}

	},

	track( W, op ) {

		const T = W.T;
		let t = W.get( op.id );
		if ( op.how === 'make' || t === undefined ) W.name( op.id, t = trackOf( T, op ) );
		doTrack( T, t, op.how, op.v );
		if ( op.how === 'validate' ) W.rec( 'valid', t.validate() );
		else if ( op.how === 'subclip' ) { const c = T.AnimationUtils.subclip( new T.AnimationClip( 'c', - 1, [ t ] ), 's', 1, 2 + op.n, 8 ); for ( const x of c.tracks ) W.rec( 'subclip', digest( x.times ), digest( x.values ) ); } else if ( op.how === 'additive' ) { const c = new T.AnimationClip( 'c', - 1, [ t ] ); T.AnimationUtils.makeClipAdditive( c, op.n % 3, c, 8 ); } else if ( op.how === 'clone' ) W.name( op.id, t = t.clone() );
		else if ( op.how === 'poke' ) t.values[ op.n % t.values.length ] = op.v[ 0 ]; else if ( op.how === 'order' ) W.rec( 'order', ...T.AnimationUtils.getKeyframeOrder( t.times ) ); else if ( op.how === 'patch' ) { const f = t.getValueSize; t.getValueSize = function () { W.rec( 'call', 'getValueSize' ); return f.call( this ); }; } else if ( op.how === 'sort' ) t.times.reverse();
		W.rec( 'track', digest( t.times ), digest( t.values ) );

	},

	// on the clip of an action that may be playing: its interpolants read the arrays the clip had, or the ones it has
	clipop( W, op ) {

		const actions = [ ...W.things.values() ].filter( x => x && typeof x.getClip === 'function' );
		if ( actions.length === 0 ) return;
		const c = actions[ op.k % actions.length ].getClip();
		if ( op.how === 'subclip' ) W.T.AnimationUtils.subclip( c, 's', 0, 5, 10 ); else for ( const t of c.tracks ) doTrack( W.T, t, op.how, op.v );
		for ( const t of c.tracks ) W.rec( 'track', digest( t.times ), digest( t.values ) );

	},

	// pose(), with some of the bones' matrices in the user's hands
	pose( W, op, t ) {

		if ( ! t.isSkinnedMesh ) return;
		const l = t.skeleton.bones, o = l[ op.k % l.length ], held = [];
		if ( op.leaf ) { const b = new W.T.Bone(), up = o.parent; if ( up ) { up.add( b ); b.add( o ); b.position.y = 0.5; b.updateMatrixWorld(); b.matrixWorld.elements[ 12 ] += 1; } } // a parent the skeleton does not know
		l.forEach( ( b, i ) => { if ( ! b ) return; if ( op.hold >> i & 1 ) held.push( b.matrixWorld ); if ( op.hold >> i + 3 & 1 ) held.push( b.matrix ); if ( op.leaf && b.parent && b.parent.isBone ) held.push( b.parent.matrixWorld ); } );
		if ( op.own ) for ( const k of op.own === 'both' ? [ 'matrix', 'matrixWorld' ] : [ op.own ] ) held.push( o[ k ] = o[ k ].clone() );
		if ( op.turn ) o.rotation.x += 0.4;
		t.skeleton.pose();
		W.rec( 'pose', digest( Float64Array.from( held.flatMap( m => m.elements ) ) ), ...l.flatMap( b => b ? [ b.rotation.x, b.position.y, b.quaternion.x ] : [] ) );

	},

	weights( W, op, t ) {

		const T = W.T, w = t.geometry && t.geometry.attributes.skinWeight;
		if ( ! w || ! t.normalizeSkinWeights ) return;
		if ( op.as && w.array instanceof Float32Array ) { const A = globalThis[ op.as + 'Array' ], top = op.as === 'Uint8' ? 255 : 65535; t.geometry.setAttribute( 'skinWeight', new T.BufferAttribute( A.from( w.array, x => x * top * 0.7 ), 4, true ) ); } else w.setX( 0, Math.abs( op.v[ 0 ] ) );
		t.normalizeSkinWeights();
		W.rec( 'weights', digest( t.geometry.attributes.skinWeight.array ) );

	}

};
