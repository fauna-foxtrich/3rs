import earcut from './lib/earcut.js';
import { shapeOn, earcutFlat } from '../wasm/shape.js';

/**
 * An implementation of the earcut polygon triangulation algorithm.
 * The code is a port of [mapbox/earcut](https://github.com/mapbox/earcut).
 *
 * @see https://github.com/mapbox/earcut
 */
class Earcut {

	/**
	 * Triangulates the given shape definition by returning an array of triangles.
	 *
	 * @param {Array<number>} data - An array with 2D points.
	 * @param {Array<number>} holeIndices - An array with indices defining holes.
	 * @param {number} [dim=2] - The number of coordinates per vertex in the input array.
	 * @return {Array<number>} An array representing the triangulated faces. Each face is defined by three consecutive numbers
	 * representing vertex indices.
	 */
	static triangulate( data, holeIndices, dim = 2 ) {

		if ( shapeOn() ) {

			const triangles = earcutFlat( data, holeIndices, dim ); // 3rs: null = not exactly representable, stock below
			if ( triangles !== null ) return triangles;

		}

		return earcut( data, holeIndices, dim );

	}

}

export { Earcut };
