import { Earcut } from './Earcut.js';
import earcut from './lib/earcut.js';
import { triangulateRings } from '../wasm/shape.js';

/**
 * A class containing utility functions for shapes.
 *
 * @hideconstructor
 */
class ShapeUtils {

	/**
	 * Calculate the signed area of a ( 2D ) contour polygon. The result is
	 * negative for a clockwise winding order.
	 *
	 * @param {Array<Vector2>} contour - An array of 2D points.
	 * @return {number} The signed area.
	 */
	static area( contour ) {

		const n = contour.length;
		let a = 0.0;

		for ( let p = n - 1, q = 0; q < n; p = q ++ ) {

			a += contour[ p ].x * contour[ q ].y - contour[ q ].x * contour[ p ].y;

		}

		return a * 0.5;

	}

	/**
	 * Returns `true` if the given contour uses a clockwise winding order.
	 *
	 * @param {Array<Vector2>} pts - An array of 2D points defining a polygon.
	 * @return {boolean} Whether the given contour uses a clockwise winding order or not.
	 */
	static isClockWise( pts ) {

		return ShapeUtils.area( pts ) < 0;

	}

	/**
	 * Triangulates the given shape definition.
	 *
	 * @param {Array<Vector2>} contour - An array of 2D points defining the contour.
	 * @param {Array<Array<Vector2>>} holes - An array that holds arrays of 2D points defining the holes.
	 * @return {Array<Array<number>>} An array that holds for each face definition an array with three indices.
	 */
	static triangulateShape( contour, holes ) {

		const vertices = []; // flat array of vertices like [ x0,y0, x1,y1, x2,y2, ... ]
		const holeIndices = []; // array of hole indices
		const faces = []; // final array of vertex indices like [ [ a,b,d ], [ b,c,d ] ]

		removeDupEndPts( contour );
		holes.forEach( removeDupEndPts );

		const routed = Earcut.triangulate === _triangulate; // 3rs: not when the user swapped the triangulator

		if ( routed ) {

			const fast = triangulateRings( contour, holes ); // one wasm call; null = stock below
			if ( fast !== null ) return fast;

		}

		addContour( vertices, contour );

		//

		let holeIndex = contour.length;

		for ( let i = 0; i < holes.length; i ++ ) {

			holeIndices.push( holeIndex );
			holeIndex += holes[ i ].length;
			addContour( vertices, holes[ i ] );

		}

		//

		const triangles = routed ? earcut( vertices, holeIndices, 2 ) : Earcut.triangulate( vertices, holeIndices ); // routed: the kernel already declined this input

		//

		for ( let i = 0; i < triangles.length; i += 3 ) {

			faces.push( triangles.slice( i, i + 3 ) );

		}

		return faces;

	}

}

function removeDupEndPts( points ) {

	const l = points.length;

	if ( l > 2 && points[ l - 1 ].equals( points[ 0 ] ) ) {

		points.pop();

	}

}

function addContour( vertices, contour ) {

	for ( let i = 0; i < contour.length; i ++ ) {

		vertices.push( contour[ i ].x );
		vertices.push( contour[ i ].y );

	}

}

const _triangulate = /*@__PURE__*/ ( () => Earcut.triangulate )(); // 3rs: the stock triangulator, to tell when the user swapped it

export { ShapeUtils };
