// node 3rs/tools/anim-patch-cases.mjs [scenario export: cases | documented]  -- 3rs/diff/scenarios/anim-patch.js case by case, in Node:
// does the kernel path honour the change stock honours, and does the change do anything in stock at all?
globalThis.__3RS = { off: true };
const THREE = await import( '../../src/Three.Core.js' );
const mod = await import( '../diff/scenarios/anim-patch.js' );
const set = mod[ process.argv[ 2 ] || 'cases' ];
const rngOf = seed => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul( seed ^ seed >>> 15, 1 | seed ); t = t + Math.imul( t ^ t >>> 7, 61 | t ) ^ t; return ( ( t ^ t >>> 14 ) >>> 0 ) / 4294967296; };
const flat = ( v, out = [] ) => { if ( Array.isArray( v ) ) for ( const x of v ) flat( x, out ); else out.push( v ); return out; };
const plain = c => ( { before: undefined, init: undefined, change: undefined, each: undefined, additive: c.additive } );
let bad = 0;
for ( const name of Object.keys( set ) ) {

	const runs = [];
	for ( const [ off, s ] of [ [ true, set ], [ [], set ], [ true, { [ name ]: plain( set[ name ] ) } ] ] ) {

		globalThis.__3RS = { off };
		const rec = [];
		try { mod.runCase( THREE, rngOf( 0x3A5 ), ( l, v ) => rec.push( flat( v ) ), name, s ); } catch ( e ) { rec.push( [ String( e ) ] ); }
		runs.push( rec );

	}

	const diff = ( a, b ) => { for ( let i = 0; i < Math.max( a.length, b.length ); i ++ ) { const x = a[ i ] || [], y = b[ i ] || []; if ( x.length !== y.length ) return i; for ( let k = 0; k < x.length; k ++ ) if ( ! Object.is( x[ k ], y[ k ] ) ) return i; } return - 1; };
	const d = diff( runs[ 0 ], runs[ 1 ] );
	if ( d !== - 1 ) bad ++;
	console.log( `${d === - 1 ? 'same   ' : 'DIFFERS'} ${diff( runs[ 0 ], runs[ 2 ] ) === - 1 ? '(no effect in stock)' : ''} ${name}${d === - 1 ? '' : `  [record ${d}] ${runs[ 1 ].at( - 1 ).length === 1 ? runs[ 1 ].at( - 1 )[ 0 ] : ''}`}` );

}

console.log( `${bad} of ${Object.keys( set ).length} differ` );
