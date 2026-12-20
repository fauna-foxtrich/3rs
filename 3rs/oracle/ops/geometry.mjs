// Geometry.build: construct a core *Geometry and dump every buffer.
//   inputs   = { class, args }            (see lib/build.mjs for structured args)
//   expected = { attributes: { name: { itemSize, array } }, index: [..] | null, groups, boundingBox, boundingSphere }
// Attribute arrays are Float32 in three; each element is written as the exact double value of that float32.
import { buildGeometry, a3 } from '../lib/build.mjs';

const PI = Math.PI;

export function dumpGeometry( g ) {

	g.computeBoundingBox(); g.computeBoundingSphere();
	const attributes = {};
	for ( const name of Object.keys( g.attributes ) ) attributes[ name ] = { itemSize: g.attributes[ name ].itemSize, array: Array.from( g.attributes[ name ].array ) };
	return {
		attributes,
		index: g.index ? Array.from( g.index.array ) : null,
		groups: g.groups.map( x => ( { start: x.start, count: x.count, materialIndex: x.materialIndex } ) ),
		boundingBox: { min: a3( g.boundingBox.min ), max: a3( g.boundingBox.max ) },
		boundingSphere: { center: a3( g.boundingSphere.center ), radius: g.boundingSphere.radius },
	};

}

export const ops = {
	'Geometry.build': { tol: 'f32', sig: { kind: 'custom', inputs: '{class: str, args: [...]}', expected: '{attributes, index, groups, boundingBox, boundingSphere}' },
		run: inputs => dumpGeometry( buildGeometry( inputs ) ) },
};

// ---- shared shape / curve / profile descriptions (also used by the raycasting fixtures)
export const SHAPES = {
	square: { points: [ [ - 1, - 1 ], [ 1, - 1 ], [ 1, 1 ], [ - 1, 1 ] ] },
	triangle: { points: [ [ 0, 1.5 ], [ - 1, - 0.5 ], [ 1.25, - 0.75 ] ] },
	holed: { points: [ [ - 2, - 2 ], [ 2, - 2 ], [ 2, 2 ], [ - 2, 2 ] ], holes: [ { points: [ [ - 1, - 1 ], [ - 1, 1 ], [ 1, 1 ], [ 1, - 1 ] ] } ] },
	ell: { points: [ [ 0, 0 ], [ 3, 0 ], [ 3, 1 ], [ 1, 1 ], [ 1, 3 ], [ 0, 3 ] ] },
	curved: { ops: [ [ 'moveTo', 0, 0 ], [ 'lineTo', 2, 0 ], [ 'quadraticCurveTo', 3, 1, 2, 2 ], [ 'bezierCurveTo', 1.5, 3, 0.5, 3, 0, 2 ], [ 'lineTo', 0, 0 ] ],
		holes: [ { ops: [ [ 'absarc', 1, 1, 0.4, 0, PI * 2, true ] ] } ] },
};
export const CURVES = {
	catmull: { type: 'CatmullRomCurve3', points: [ [ - 2, 0, 0 ], [ - 1, 1.5, 0.5 ], [ 1, - 1, 1 ], [ 2, 0.5, - 1 ] ] },
	loop: { type: 'CatmullRomCurve3', points: [ [ 2, 0, 0 ], [ 0, 1, 2 ], [ - 2, 0, 0 ], [ 0, - 1, - 2 ] ], closed: true, curveType: 'catmullrom', tension: 0.5 },
	quad: { type: 'QuadraticBezierCurve3', v0: [ - 1, - 1, 0 ], v1: [ - 1, 1, 0 ], v2: [ 1, 1, 0 ] },
	cubic: { type: 'CubicBezierCurve3', v0: [ 0, 0, 0 ], v1: [ 1, 2, 0 ], v2: [ 2, - 2, 1 ], v3: [ 3, 0, 2 ] },
	line: { type: 'LineCurve3', v1: [ 0, 0, 0 ], v2: [ 0, 3, 0 ] },
};
export const PROFILE = [ [ 0, - 1 ], [ 0.8, - 0.6 ], [ 0.5, 0 ], [ 1, 0.7 ], [ 0.2, 1.2 ] ];
const BOX = { class: 'BoxGeometry', args: [] }, SPH = { class: 'SphereGeometry', args: [ 1, 6, 4 ] };
const TETRA = [ [ 1, 1, 1, - 1, - 1, 1, - 1, 1, - 1, 1, - 1, - 1 ], [ 2, 1, 0, 0, 3, 2, 1, 3, 0, 2, 3, 1 ] ];
const OCTA = [ [ 1, 0, 0, - 1, 0, 0, 0, 1, 0, 0, - 1, 0, 0, 0, 1, 0, 0, - 1 ], [ 0, 2, 4, 0, 4, 3, 0, 3, 5, 0, 5, 2, 1, 2, 5, 1, 5, 3, 1, 3, 4, 1, 4, 2 ] ];

// First entry of every class is the all-defaults constructor call.
export const PARAMS = {
	BoxGeometry: [ [], [ 2, 3, 4 ], [ 1, 2, 3, 2, 3, 4 ], [ 0.5, 0.5, 0.5, 1, 1, 3 ], [ 1, 1, 0, 2, 2, 1 ], [ 1, 1, 1, 2.7, 1.2, 3.9 ] ],
	CapsuleGeometry: [ [], [ 0.5, 2, 2, 6, 1 ], [ 1, 0, 3, 5, 1 ], [ 2, 3, 1, 3, 2 ] ],
	CircleGeometry: [ [], [ 2, 8 ], [ 1, 5, 0.5, PI ], [ 1, 1 ], [ 3, 6, - 1, 7 ] ],
	ConeGeometry: [ [], [ 1, 2, 8 ], [ 1, 2, 6, 3, true ], [ 0.5, 1, 5, 2, false, 1, PI ] ],
	CylinderGeometry: [ [], [ 1, 2, 3, 8, 2 ], [ 0, 1, 2, 6, 1 ], [ 1, 1, 2, 5, 3, true ], [ 1, 0.5, 2, 7, 1, false, 0.5, 4 ] ],
	DodecahedronGeometry: [ [], [ 2, 1 ], [ 0.5, 2 ] ],
	IcosahedronGeometry: [ [], [ 2, 1 ], [ 0.5, 2 ] ],
	OctahedronGeometry: [ [], [ 2, 1 ], [ 0.5, 2 ], [ 1, 3 ] ],
	TetrahedronGeometry: [ [], [ 2, 1 ], [ 0.5, 2 ], [ 1, 3 ] ],
	PolyhedronGeometry: [ [ ...TETRA ], [ ...TETRA, 2, 1 ], [ ...OCTA, 1.5, 0 ], [ ...OCTA, 1, 2 ] ],
	PlaneGeometry: [ [], [ 2, 3 ], [ 4, 2, 3, 2 ], [ 1, 1, 1, 4 ] ],
	RingGeometry: [ [], [ 1, 2, 8, 2 ], [ 0.2, 3, 5, 3, 1, PI ], [ 0, 1, 6, 1 ] ],
	SphereGeometry: [ [], [ 2, 8, 6 ], [ 1, 6, 4, 0, PI ], [ 1, 5, 5, 1, 2, 0.5, 1.5 ], [ 1, 3, 2 ] ],
	TorusGeometry: [ [], [ 2, 0.5, 6, 8 ], [ 1, 0.3, 4, 6, PI ], [ 1, 0.4, 5, 7, PI * 2, 1, 2 ] ],
	TorusKnotGeometry: [ [], [ 2, 0.5, 16, 4 ], [ 1, 0.2, 20, 5, 3, 2 ], [ 1, 0.3, 12, 3, 1, 4 ] ],
	LatheGeometry: [ [], [ PROFILE, 6 ], [ PROFILE, 8, 0, PI ], [ PROFILE.slice( 0, 3 ), 4, 1, 2 ] ],
	TubeGeometry: [ [], [ CURVES.catmull, 8, 0.3, 5, false ], [ CURVES.loop, 12, 0.2, 4, true ], [ CURVES.quad, 6, 0.5, 3 ], [ CURVES.line, 2, 1, 4 ], [ CURVES.cubic, 7, 0.25, 6, false ] ],
	ShapeGeometry: [ [], [ SHAPES.square ], [ SHAPES.triangle, 4 ], [ SHAPES.holed ], [ SHAPES.curved, 6 ], [ SHAPES.ell ], [ [ SHAPES.square, SHAPES.triangle ] ] ],
	ExtrudeGeometry: [ [], [ SHAPES.square, { depth: 2, bevelEnabled: false } ],
		[ SHAPES.triangle, { depth: 1, steps: 2, bevelEnabled: true, bevelThickness: 0.2, bevelSize: 0.1, bevelSegments: 2 } ],
		[ SHAPES.holed, { depth: 0.5, steps: 1, bevelEnabled: false } ],
		[ SHAPES.ell, { curveSegments: 4, depth: 1, bevelEnabled: true, bevelThickness: 0.1, bevelSize: 0.1, bevelOffset: - 0.05, bevelSegments: 1 } ],
		[ SHAPES.square, { steps: 6, bevelEnabled: false, extrudePath: CURVES.catmull } ] ],
	EdgesGeometry: [ [ BOX ], [ SPH, 20 ], [ { class: 'CylinderGeometry', args: [ 1, 1, 2, 8, 1 ] }, 1 ], [ { class: 'IcosahedronGeometry', args: [ 1, 1 ] }, 0.5 ] ],
	WireframeGeometry: [ [ BOX ], [ SPH ], [ { class: 'PlaneGeometry', args: [ 1, 1, 2, 2 ] } ], [ { class: 'TetrahedronGeometry', args: [] } ] ],
};

export function generate() {

	return Object.entries( PARAMS ).map( ( [ cls, sets ] ) => ( { area: 'geometry', file: cls,
		cases: sets.map( ( args, i ) => ( { op: 'Geometry.build', inputs: { class: cls, args }, tags: [ args.length === 0 ? 'defaults' : 'hand' ] } ) ) } ) );

}
