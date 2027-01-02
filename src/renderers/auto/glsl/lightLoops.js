// three repeats the text of its loops over lights once for each light, as a texture can not be chosen by a variable. 64 lights are 64 copies. Here only the first lights, those with a shadow or a
// picture ( the loop asks `UNROLLED_LOOP_INDEX < n` for them ), get copies; the rest stay one loop.

const LOOP = /#pragma unroll_loop_start\s+for\s*\(\s*int\s+i\s*=\s*(\d+)\s*;\s*i\s*<\s*(\d+)\s*;\s*i\s*\+\+\s*\)\s*{([\s\S]+?)}\s+#pragma unroll_loop_end/g, FEW = 3;

export function expandLoops( text, all = false ) {

	return text.replace( LOOP, ( _, start, end, body ) => {

		start = Number( start ); end = Number( end );
		let single = start; // the first that needs no copy of its own
		for ( const [ , n ] of body.matchAll( /UNROLLED_LOOP_INDEX\s*[<>=!]+\s*([^)&|\n]+)/g ) ) single = Math.max( single, /^\s*\d+\s*$/.test( n ) ? Number( n ) : end );
		if ( all || end - single <= FEW ) single = end;
		let out = ''; for ( let i = start; i < Math.min( single, end ); i ++ ) out += body.replace( /\[\s*i\s*\]/g, `[ ${ i } ]` ).replace( /UNROLLED_LOOP_INDEX/g, i );
		if ( single < end ) out += `for ( int i = ${ single }; i < ${ end }; i ++ ) {${ body.replace( /UNROLLED_LOOP_INDEX/g, single ) }}\n`;
		return out;

	} );

}
