// node --expose-gc 3rs/test/picking/lifetime.mjs   Does the picking organ keep a user's object alive after a call?
// Every entry point once, with no minimum sizes, on objects that are then dropped; also calls that throw or go back to
// stock half way. The same with every organ off is the control: what is still alive there is not this organ's doing.
globalThis.__3RS = { alwaysWasm: true };
const T = await import( '../../../src/Three.Core.js' );
const { coverage } = await import( '../../../src/wasm/pickrays.js' );
const turn = () => new Promise( r => setTimeout( r, 1 ) );
const f32 = n => Float32Array.from( { length: n }, ( _, i ) => Math.sin( i * 7.3 ) );
const caster = () => {

	const c = new T.Raycaster( new T.Vector3( 0.1, 0.1, 9 ), new T.Vector3( 0, 0, - 1 ) );
	c.params.Line.threshold = c.params.Points.threshold = 1; return c;

};
const attr = ( K, n ) => new T.BufferAttribute( K.from( f32( 3 * n ), x => K === Float32Array ? x : x * 90 ), 3, K !== Float32Array );
const thing = ( K, A = Float32Array ) => {

	const geometry = new T.BufferGeometry().setAttribute( 'position', attr( A, 60 ) ), object = new K( geometry );
	if ( object.isMesh ) object.material.side = T.DoubleSide;
	object.updateMatrixWorld();
	return { object, geometry, material: object.material, position: geometry.attributes.position, array: geometry.attributes.position.array };

};
const ray = k => {

	const c = k.caster = caster(); k.hits = c.intersectObject( k.object ); return k;

};
const cases = {
	line: () => ray( thing( T.Line ) ), loop: () => ray( thing( T.LineLoop ) ), points: () => ray( thing( T.Points ) ), integers: () => ray( thing( T.Mesh, Int8Array ) ),
	indexed() {

		const k = thing( T.Line ); k.index = new T.BufferAttribute( new Uint16Array( 40 ).map( ( _, i ) => i ), 1 ); k.geometry.setIndex( k.index ); return ray( k );

	},
	morph() {

		const k = thing( T.Mesh ); k.target = attr( Float32Array, 60 ); k.geometry.morphAttributes.position = [ k.target ]; k.object.updateMorphTargets(); k.influences = k.object.morphTargetInfluences; k.influences[ 0 ] = 0.1;
		ray( k ); k.box = new T.Box3().setFromObject( k.object, true ); return k;

	},
	skinned( broken ) {

		const k = thing( T.SkinnedMesh ), bone = k.bone = new T.Bone();
		k.geometry.setAttribute( 'skinIndex', new T.BufferAttribute( new Uint16Array( 240 ).fill( broken === true ? 5 : 0 ), 4 ) );
		k.geometry.setAttribute( 'skinWeight', new T.BufferAttribute( new Float32Array( 240 ).fill( 0.25 ), 4 ) );
		k.object.add( bone ); k.skeleton = new T.Skeleton( [ bone ] ); k.object.bind( k.skeleton );
		if ( broken === true ) k.object.boundingSphere = new T.Sphere( new T.Vector3(), 99 ), k.object.boundingBox = new T.Box3( new T.Vector3( - 9, - 9, - 9 ), new T.Vector3( 9, 9, 9 ) );
		try {

			ray( k );

		} catch ( e ) {

			k.error = e;

		}

		try {

			k.box = new T.Box3().setFromObject( k.object, true );

		} catch ( e ) {}

		return k;

	},
	'missing bone': () => cases.skinned( true ),
	tree( odd ) {

		const root = new T.Group(), k = { root, a: new T.Mesh( new T.BoxGeometry() ), b: new T.Mesh( new T.BoxGeometry() ), group: new T.Group() };
		k.a.geometry.computeBoundingSphere(); k.b.geometry.computeBoundingSphere(); k.geometry = k.a.geometry;
		if ( odd === true ) Object.defineProperty( k.b.material, 'side', { get: () => 2 } );
		k.group.add( k.b ); root.add( k.a, k.group ); root.updateMatrixWorld();
		k.caster = caster(); k.hits = k.caster.intersectObjects( [ root ] ); k.box = new T.Box3().setFromObject( root ); return k;

	},
	'tree set back': () => cases.tree( true ),
	'tree throws'() {

		const k = { root: new T.Group(), a: new T.Mesh( new T.BoxGeometry() ), b: new T.Mesh() };
		k.a.geometry.computeBoundingSphere(); k.b.raycast = () => {

			throw new Error( 'user' );

		};
		k.root.add( k.a, k.b ); k.caster = caster();
		try {

			k.caster.intersectObject( k.root );

		} catch ( e ) {}

		return k;

	},
	bounds() {

		const k = { a: attr( Int16Array, 50 ), b: attr( Uint8Array, 50 ), array: f32( 300 ) }; k.box = new T.Box3().setFromBufferAttribute( k.a ).setFromBufferAttribute( k.b ).setFromArray( k.array );
		k.geometry = new T.BufferGeometry().setAttribute( 'position', k.a ); k.geometry.computeBoundingSphere(); return k;

	},
	distances: () => {

		const k = thing( T.Line ); k.object.computeLineDistances(); k.result = k.geometry.attributes.lineDistance; return k;

	}
};

const alive = async make => {

	const refs = ( () => Object.entries( make() ).map( ( [ n, o ] ) => [ n, new WeakRef( o ) ] ) )();
	for ( let i = 0; i < 12; i ++ ) {

		await turn(); globalThis.gc();

	}

	return refs.filter( r => r[ 1 ].deref() !== undefined ).map( r => r[ 0 ] );

};

// not counted: two throw before the organ gets there; box geometries are too small or the BVH's, volumes and distances are stock's or geom's
const STOCK = [ 'missing bone', 'tree throws', 'tree', 'tree set back', 'bounds', 'distances' ];
let bad = 0;
for ( const [ name, make ] of Object.entries( cases ) ) {

	globalThis.__3RS.off = true; const stock = await alive( make );
	globalThis.__3RS.off = []; const before = coverage.handled, here = await alive( make ), handled = coverage.handled - before;
	const more = here.filter( n => stock.includes( n ) === false );
	if ( more.length > 0 || ( handled === 0 && STOCK.includes( name ) === false ) ) bad ++;
	console.log( `${ more.length ? 'FAIL' : 'ok  ' } ${ name }: ${ handled } handled; kept ${ more.join( ' ' ) || 'nothing' }${ stock.length ? ' (stock keeps ' + stock.join( ' ' ) + ')' : '' }` );

}

// a big mesh whose geometry gets another index and other positions after a ray, and is never raycast again: the old ones go, and so do the
// copies made of them in wasm memory; what was only added later goes when it is replaced in turn, and an array written in place keeps its copies
globalThis.__3RS.off = [];
const keep = [], refs = [], { raycastStats } = await import( '../../../src/wasm/raycast.js' ), before = raycastStats().liveBytes;
const step = async f => { f(); for ( let i = 0; i < 6; i ++ ) { await turn(); globalThis.gc(); } return raycastStats().liveBytes - before; };
const shape = ( n = 32 ) => new T.SphereGeometry( 1, n, 24 ), aim = m => { const c = caster(); return c.intersectObject( m ).length; };
const watch = g => { for ( const a of [ g.index, g.index.array, g.attributes.position, g.attributes.position.array ] ) refs.push( new WeakRef( a ) ); };
const gone = n => refs.slice( 0, n ).every( w => w.deref() === undefined ) && refs.slice( n ).every( w => w.deref() !== undefined );
const steps = [
	[ 'cast', () => { const m = new T.Mesh( shape() ); keep.push( m ); m.updateMatrixWorld(); watch( m.geometry ); if ( aim( m ) === 0 ) bad ++; }, b => b > 1e4 && gone( 0 ) ],
	[ 'cast again, a task later', () => { const n = raycastStats().builds; if ( aim( keep[ 0 ] ) === 0 || raycastStats().builds !== n ) bad ++; }, b => b > 1e4 && gone( 0 ) ],
	[ 'written in place and cast', () => { const g = keep[ 0 ].geometry, n = raycastStats().builds; g.attributes.position.array[ 0 ] += 0.1; if ( aim( keep[ 0 ] ) === 0 || raycastStats().builds !== n + 1 ) bad ++; }, b => b > 1e4 && gone( 0 ) ],
	[ 'replaced and cast', () => { const g = keep[ 0 ].geometry, s = shape( 33 ); g.setIndex( s.index ); g.setAttribute( 'position', s.attributes.position ); watch( g ); if ( aim( keep[ 0 ] ) === 0 ) bad ++; }, b => b > 1e4 && gone( 4 ) ],
	[ 'replaced by equal ones and cast', () => { const g = keep[ 0 ].geometry, s = shape( 33 ); g.setIndex( s.index ); g.setAttribute( 'position', s.attributes.position ); watch( g ); if ( aim( keep[ 0 ] ) === 0 ) bad ++; }, () => gone( 8 ) ],
	[ 'cast again', () => { if ( aim( keep[ 0 ] ) === 0 ) bad ++; }, b => b > 1e4 && gone( 8 ) ],
	[ 'its positions replaced', () => { keep[ 0 ].geometry.setAttribute( 'position', new T.Float32BufferAttribute( 9, 3 ) ); }, b => b === 0 ],
	[ 'replaced directly', () => { const g = keep[ 0 ].geometry; g.index = null; g.attributes.position = new T.Float32BufferAttribute( 9, 3 ); }, b => b === 0 && gone( 12 ) ]
];

for ( const [ name, f, right ] of steps ) {

	const b = await step( f ), ok = right( b );
	if ( ok === false ) bad ++;
	console.log( `${ ok ? 'ok  ' : 'FAIL' } big mesh, ${ name }: ${ b } bytes of copies, still there ${ refs.map( w => w.deref() === undefined ? 0 : 1 ).join( '' ) }` );

}

console.log( bad === 0 ? 'PASS' : `FAIL ${ bad }` );
process.exitCode = bad === 0 ? 0 : 1;
