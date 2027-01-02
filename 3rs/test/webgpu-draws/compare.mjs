// Two logs of expand.mjs: are the same things drawn, in the same passes, in an order that gives the same picture?
//   order 'exact': every draw in stock's place. 'free': draws that test and write depth, and do not blend, may change places among their neighbours of the same kind
//   ( never across one that does blend, does not test depth, tests for equal depth, or uses the stencil ). Two of them that lie exactly on each
//   other ( same geometry, same vertex uniforms ) keep their order: at equal depth the order decides.
import { show } from './wgsl.mjs';
import { textOf } from './expand.mjs';

const numbers = ( words, T ) => { const t = T.k === 'scalar' || T.k === 'vec' ? T.t : 'f32', v = t === 'u32' ? words : t === 'i32' ? new Int32Array( words.slice().buffer ) : new Float32Array( words.slice().buffer ); return Array.from( v.subarray( 0, 16 ), x => + x.toPrecision( 7 ) ).join( ' ' ) + ( v.length > 16 ? ' …' : '' ); };

// what two draws differ in, one line each: stock | here
const differences = ( a, b ) => {

	const out = [];
	if ( a.shader !== b.shader ) { const x = textOf( a.shader ).split( '\n' ), y = textOf( b.shader ).split( '\n' ), i = x.findIndex( ( l, i ) => l !== y[ i ] ); out.push( `shader, line ${i}: ${x[ i ]} | ${y[ i ]}` ); }
	for ( const k of [ 'state', 'geometry', 'instances', 'view', 'extra' ] ) if ( a[ k ] !== b[ k ] ) out.push( `${k}: ${a[ k ]} | ${b[ k ]}` );
	for ( let i = 0; i < Math.max( a.values.length, b.values.length ); i ++ ) {

		const x = a.values[ i ], y = b.values[ i ]; if ( x?.hash === y?.hash && x?.name === y?.name ) continue;
		if ( ! x?.parts || ! y?.parts || x.words.length !== y.words.length ) { out.push( `uniforms ${x?.name} | ${y?.name}` ); continue; }
		let at = 0, some = false; for ( const [ name, type, n ] of x.parts ) { const p = x.words.subarray( at, at + n ), q = y.words.subarray( at, at + n ); at += n; if ( p.some( ( w, k ) => w !== q[ k ] ) ) { some = true; out.push( `${x.name}.${name} ( ${show( type )} ): ${numbers( p, type )} | ${numbers( q, type )}` ); } }
		if ( ! some ) out.push( `uniforms ${x.name}: written by the GPU` );

	}

	a.others.forEach( ( o, i ) => { if ( o !== b.others[ i ] ) out.push( `${o} | ${b.others[ i ]}` ); } );
	return out;

};

const nearest = ( d, list ) => { let best = null, least = Infinity; for ( const e of list ) { const x = differences( e, d ); if ( x.length < least ) { least = x.length; best = x; } } return best; };
const label = ( d, i ) => `draw ${i}${d.how ? ' ( ' + d.how + ' )' : ''}`;
// where the vertices go, as far as it can be told: the positions and every mat4 the vertex shader reads. Two draws with the same lie exactly on each other
const place = d => { const m = []; for ( const v of d.values ) { let at = 0; for ( const [ , type, n, inVertex ] of v.parts ?? [] ) { if ( inVertex && show( type ) === 'mat4x4<f32>' ) m.push( v.words.subarray( at, at + n ).join() ); at += n; } } return d.place + ' ' + d.instances + ' ' + m.sort().join( ' ' ); };

const compareDraws = ( a, b, free, tally ) => {

	const A = a.draws, B = b.draws, n = Math.max( A.length, B.length );
	for ( let i = 0; i < n; ) {

		if ( A[ i ]?.key === B[ i ]?.key ) { i ++; continue; }
		let from = i; while ( from > 0 && A[ from - 1 ].free ) from --;
		let j = from, k = from; if ( free ) { while ( A[ j ]?.free ) j ++; while ( B[ k ]?.free ) k ++; }
		if ( j <= i && k <= i ) { const x = A[ i ], y = B[ i ]; return x === undefined ? `one draw too many: ${label( y, i )}, as stock's ${B.slice( 0, i ).some( d => d.key === y.key ) ? 'drawn before, twice' : 'none'}` : y === undefined ? `draw ${i} is missing` : `${label( y, i )}: ${differences( x, y ).join( '\n    ' ) || 'differs'}${A.some( d => d.key === y.key ) && B.some( d => d.key === x.key ) ? '\n    ( both are drawn: the order is another )' : ''}`; }

		const left = new Map(); for ( let q = from; q < j; q ++ ) { const l = left.get( A[ q ].key ); if ( l ) l.push( A[ q ] ); else left.set( A[ q ].key, [ A[ q ] ] ); }
		const more = []; for ( let q = from; q < k; q ++ ) { const l = left.get( B[ q ].key ); if ( l?.length ) l.pop(); else more.push( q ); }
		const gone = [ ...left.values() ].flat();
		if ( more.length || gone.length ) { const q = more[ 0 ]; return q === undefined ? `missing in an opaque run of ${j - from}: draw ${A.indexOf( gone[ 0 ] )}${gone.length > 1 ? ` and ${gone.length - 1} more` : ''}` : gone.length === 0 ? `one draw too many: ${label( B[ q ], q )}${A.some( d => d.key === B[ q ].key ) ? ', drawn twice' : ''}` : `${label( B[ q ], q )} is none of stock's ( ${more.length} of ${k - from} ). The nearest differs in ${nearest( B[ q ], gone ).join( '\n    ' )}`; }

		const order = l => { const m = new Map(); for ( const d of l ) { const p = place( d ); m.set( p, ( m.get( p ) ?? '' ) + '\n' + d.key ); } return m; }, x = order( A.slice( from, j ) ), y = order( B.slice( from, k ) );
		for ( const [ p, keys ] of x ) if ( y.get( p ) !== keys ) return 'two opaque draws that lie exactly on each other have changed places';
		tally.runs ++; for ( let q = from; q < j; q ++ ) if ( A[ q ].key !== B[ q ].key ) tally.moved ++;
		i = j;

	}

	return null;

};

// null, or where and how they differ. tally: { runs: opaque runs in another order, moved: draws in another place, free: draws that could have been, refused: draws that
// WebGPU would have refused in stock only }
export function compare( a, b, { order = 'exact', tally = {} } = {} ) {

	for ( const k of [ 'runs', 'moved', 'free', 'draws', 'refused' ] ) tally[ k ] ??= 0;
	let frame = - 1, pass = 0;
	for ( let i = 0; i < Math.max( a.length, b.length ); i ++ ) {

		const x = a[ i ], y = b[ i ], at = `at ${i} of ${a.length}, frame ${frame}, pass ${pass}: `;
		if ( typeof x === 'string' || typeof y === 'string' || x === undefined || y === undefined ) { if ( x === y ) { if ( x.startsWith( 'frame ' ) ) { frame ++; pass = 0; } continue; } const s = v => v === undefined ? 'nothing' : typeof v === 'string' ? v.slice( 0, 200 ) : v.kind + ' ' + v.where; return at + `\n  stock: ${s( x )}\n  here:  ${s( y )}`; }
		pass ++;
		for ( const [ who, e ] of [ [ 'stock', x ], [ 'here', y ] ] ) { const p = e.problems[ 0 ] ?? e.draws.find( d => d.problems.length )?.problems[ 0 ]; if ( p !== undefined ) return at + who + ': ' + p; }
		if ( x.kind !== y.kind || x.where !== y.where ) return at + `\n  stock: ${x.kind} ${x.where}\n  here:  ${y.kind} ${y.where}`;
		const d = compareDraws( x, y, order === 'free', tally ); if ( d !== null ) return at + d;
		const lost = e => ( e.refused ? 1 : 0 ) + e.draws.filter( d => d.refused ).length, p = lost( x ), q = lost( y ); if ( q > p ) return at + `${q} draws use something destroyed, ${p} in stock`; tally.refused += p - q;
		if ( x.kind === 'pass' ) tally.draws += x.draws.length; for ( const d of x.draws ) if ( d.free ) tally.free ++;

	}

	return null;

}
