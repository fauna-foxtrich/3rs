// User code inside a raycast moves the very object that is being asked, or one of its instances: three holds the object's matrixWorld
// through the whole raycast() and reads it again and again, so what comes next goes by the new numbers. This tree against pristine
// stock three, every kind of object, every place where code of the user's can run, every bit of every hit.
//   node 3rs/test/picking/moved.mjs [--always] [--tree DIR] [--list]
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { pristine } from '../../stock.mjs';

const args = process.argv, at = args.indexOf( '--tree' ), tree = at < 0 ? path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '../../..' ) : path.resolve( args[ at + 1 ] );
if ( args.includes( '--always' ) ) globalThis.__3RS = { alwaysWasm: true };
const load = dir => import( pathToFileURL( path.join( dir, 'src/Three.Core.js' ) ).href );
const S = await load( pristine() ), T = await load( tree );

const KINDS = {
	mesh: X => new X.Mesh( new X.BoxGeometry(), new X.MeshBasicMaterial() ),
	instanced: X => { const o = new X.InstancedMesh( new X.BoxGeometry(), new X.MeshBasicMaterial(), 6 ); for ( let i = 0; i < 6; i ++ ) o.setMatrixAt( i, spot( X, i ) ); return o; },
	batched: X => { const o = new X.BatchedMesh( 6, 24, 36, new X.MeshBasicMaterial() ), g = o.addGeometry( new X.BoxGeometry() ); for ( let i = 0; i < 6; i ++ ) o.setMatrixAt( o.addInstance( g ), spot( X, i ) ); return o; },
	line: X => new X.Line( path3( X ) ), segments: X => new X.LineSegments( path3( X ) ), loop: X => new X.LineLoop( path3( X ) ), points: X => new X.Points( path3( X ) ),
	skinned: X => { const g = new X.BoxGeometry(), n = 24; g.setAttribute( 'skinIndex', new X.Uint16BufferAttribute( new Array( n * 4 ).fill( 0 ), 4 ) ); g.setAttribute( 'skinWeight', new X.Float32BufferAttribute( new Array( n * 4 ).fill( 0 ).map( ( x, i ) => i % 4 ? 0 : 1 ), 4 ) ); const o = new X.SkinnedMesh( g, new X.MeshBasicMaterial() ), b = new X.Bone(); o.add( b ); o.bind( new X.Skeleton( [ b ] ) ); return o; },
	sprite: X => new X.Sprite( new X.SpriteMaterial() )
};
const spot = ( X, i ) => new X.Matrix4().makeTranslation( 0.13 * i - 0.3, 0.07 * i, - 1.5 * i ); // all under the ray
const path3 = X => new X.BufferGeometry().setAttribute( 'position', new X.Float32BufferAttribute( new Array( 24 ).fill( 0 ).map( ( x, i ) => i % 3 === 2 ? - i / 9 : Math.sin( i * 7 ) * 0.4 ), 3 ) );

// where the code hangs: ( X, object, f ), returns how to take it down again
const patch = ( P, name, f ) => { const was = P[ name ]; P[ name ] = function ( ...a ) { f(); return was.apply( this, a ); }; return () => { P[ name ] = was; }; };
const after = ( P, name, f ) => { const was = P[ name ]; P[ name ] = function ( ...a ) { const r = was.apply( this, a ); f(); return r; }; return () => { P[ name ] = was; }; };
const getter = ( o, name, f ) => { let v = o[ name ]; Object.defineProperty( o, name, { get() { f(); return v; }, set( x ) { v = x; }, configurable: true, enumerable: true } ); };
const PLACES = {
	'Mesh.prototype.raycast': ( X, o, f ) => patch( X.Mesh.prototype, 'raycast', f ),
	'Mesh.prototype.raycast, afterwards': ( X, o, f ) => after( X.Mesh.prototype, 'raycast', f ),
	'Mesh.prototype.getVertexPosition': ( X, o, f ) => patch( X.Mesh.prototype, 'getVertexPosition', f ),
	'Mesh.prototype.getVertexAttribute': ( X, o, f ) => patch( X.Mesh.prototype, 'getVertexAttribute', f ),
	'Ray.intersectsSphere': ( X, o, f ) => after( X.Ray.prototype, 'intersectsSphere', f ),
	'Ray.intersectSphere': ( X, o, f ) => after( X.Ray.prototype, 'intersectSphere', f ),
	'Ray.intersectsBox': ( X, o, f ) => { o.geometry.computeBoundingBox(); return after( X.Ray.prototype, 'intersectsBox', f ); },
	'Ray.intersectTriangle': ( X, o, f ) => after( X.Ray.prototype, 'intersectTriangle', f ),
	'Sphere.applyMatrix4': ( X, o, f ) => after( X.Sphere.prototype, 'applyMatrix4', f ),
	'Sphere.containsPoint': ( X, o, f ) => after( X.Sphere.prototype, 'containsPoint', f ),
	'getMatrixAt': ( X, o, f ) => { if ( o.getMatrixAt ) after( o, 'getMatrixAt', f ); },
	'computeBoundingSphere': ( X, o, f ) => { after( o.computeBoundingSphere ? o : o.geometry, 'computeBoundingSphere', f ); },
	'the geometry\'s computeBoundingSphere': ( X, o, f ) => { after( o.geometry, 'computeBoundingSphere', f ); },
	'position.getX': ( X, o, f ) => { patch( o.geometry.attributes.position, 'getX', f ); },
	'index.getX': ( X, o, f ) => { if ( o.geometry.index ) patch( o.geometry.index, 'getX', f ); },
	'uv.getX': ( X, o, f ) => { if ( o.geometry.attributes.uv ) patch( o.geometry.attributes.uv, 'getX', f ); },
	'material.side': ( X, o, f ) => { getter( o.material, 'side', f ); },
	'geometry.drawRange': ( X, o, f ) => { getter( o.geometry, 'drawRange', f ); },
	'geometry.boundingBox': ( X, o, f ) => { getter( o.geometry, 'boundingBox', f ); },
	'nothing': () => {}
};
const READ = new Set( [ 'material.side', 'geometry.drawRange', 'geometry.boundingBox' ] ); // when it is first read; how often is not three's promise
const DEEDS = {
	moves: ( X, o ) => { o.position.x += 0.0371; o.rotation.y += 0.013; o.updateMatrixWorld(); },
	'moves away': ( X, o ) => { o.position.x += 40; o.updateMatrixWorld(); },
	'comes under the ray': ( X, o ) => { o.position.x = 0; o.updateMatrixWorld(); }, // from far off
	'moves its parent': ( X, o ) => { o.parent.position.y += 0.0213; o.parent.updateMatrixWorld(); },
	'is attached': ( X, o, s ) => { s.children[ 1 ].attach( o ); },
	'writes an instance': ( X, o ) => { if ( o.setMatrixAt ) for ( let i = 2; i < 6; i ++ ) o.setMatrixAt( i, i === 3 ? spot( X, 90 ) : spot( X, i - 0.1 ) ); },
	'replaces the matrix': ( X, o ) => { o.matrixWorld = new X.Matrix4().makeTranslation( 0.05, 0.02, - 1 ); },
	'writes the matrix': ( X, o ) => { o.matrixWorld.elements[ 12 ] += 0.031; }
};

function play( X, kind, place, deed, when, afar ) {

	const s = new X.Scene(), p = new X.Group(), q = new X.Group(), o = KINDS[ kind ]( X ), out = [];
	s.add( p, q ); p.add( o ); p.position.set( 0.01, 0.02, - 0.3 ); p.rotation.set( 0.1, 0.2, 0.3 ); q.rotation.set( - 0.7, 0.3, 1.1 ); q.position.y = 0.4;
	if ( deed === 'comes under the ray' ) o.position.x = 40;
	if ( afar && o.setMatrixAt ) for ( let i = 1; i < 6; i += 2 ) o.setMatrixAt( i, spot( X, i ).setPosition( - 40, 0, - i ) ); // some instances out of the ray, until the object moves
	s.updateMatrixWorld();
	const camera = new X.PerspectiveCamera(); camera.position.z = 6; camera.updateMatrixWorld();
	const c = new X.Raycaster( new X.Vector3( 0.03, 0.04, 6 ), new X.Vector3( 0, 0, - 1 ) ); c.camera = camera; c.params.Line.threshold = c.params.Points.threshold = 0.5;
	let n = 0, inside = false;
	const f = () => { if ( inside === false && n ++ === when ) { inside = true; try { DEEDS[ deed ]( X, o, s ); } finally { inside = false; } } };
	const down = PLACES[ place ]( X, o, f );
	try {

		for ( let ray = 0; ray < 3; ray ++ ) {

			if ( ray === 1 ) n = 0;
			for ( const h of c.intersectObject( s ) ) out.push( JSON.stringify( [ h.distance, h.point.toArray(), h.index, h.instanceId, h.batchId, h.faceIndex, h.uv && h.uv.toArray(), h.normal && h.normal.toArray(), h.barycoord && h.barycoord.toArray(), h.distanceToRay, h.pointOnLine && h.pointOnLine.toArray() ] ) );
			out.push( '-' );

		}

	} catch ( e ) { out.push( e.constructor.name + ' ' + e.message ); } finally { if ( down ) down(); }

	out.push( JSON.stringify( Array.from( o.matrixWorld.elements ) ) );
	return { out, ran: n > when };

}

let cases = 0, ran = 0, bad = 0; const lost = {};
for ( const kind in KINDS ) for ( const place in PLACES ) for ( const deed in DEEDS ) for ( const when of [ 0, 1, 2, 5, 9 ] ) for ( const afar of [ false, true ] ) {

	if ( when > 0 && READ.has( place ) ) continue;
	const a = play( S, kind, place, deed, when, afar ), b = play( T, kind, place, deed, when, afar );
	cases ++; if ( a.ran ) ran ++;
	const i = a.out.findIndex( ( x, k ) => x !== b.out[ k ] );
	if ( i < 0 && a.out.length === b.out.length ) continue;
	bad ++; const k = kind + ': ' + place; ( lost[ k ] = lost[ k ] || new Set() ).add( deed );
	if ( args.includes( '--list' ) ) console.log( `  ${ k }, ${ deed }, ${ when } ${ afar }\n    three ${ String( a.out[ i ] ).slice( 0, 200 ) }\n    here  ${ String( b.out[ i ] ).slice( 0, 200 ) }` );

}
for ( const k in lost ) console.log( '  ' + k + ' (' + [ ...lost[ k ] ].join( ', ' ) + ')' );
console.log( `${ cases } cases, in ${ ran } of them the user's code ran, ${ bad } different` );
console.log( bad || ran < cases / 5 ? 'FAIL' : 'PASS' );
process.exit( bad || ran < cases / 5 ? 1 : 0 );
