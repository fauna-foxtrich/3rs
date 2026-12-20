// node under.cjs profile ancestorRegex [frames] -> self ms/frame per function for samples under a matching ancestor
const fs = require( 'fs' );
const p = JSON.parse( fs.readFileSync( process.argv[ 2 ] ) );
const re = new RegExp( process.argv[ 3 ] ), frames = Number( process.argv[ 4 ] || 120 );
const nodes = new Map( p.nodes.map( x => [ x.id, x ] ) ), parent = new Map();
for ( const x of p.nodes ) for ( const c of x.children || [] ) parent.set( c, x.id );
const key = x => `${x.callFrame.functionName || '(anon)'} ${x.callFrame.url.split( '/' ).pop()}:${x.callFrame.lineNumber + 1}`;
const self = new Map(); let tot = 0;
for ( let i = 0; i < p.samples.length; i ++ ) {
	const d = ( p.timeDeltas[ i + 1 ] || 0 ) / 1000; let x = nodes.get( p.samples[ i ] ), hit = false;
	for ( let id = x.id; id !== undefined; id = parent.get( id ) ) if ( re.test( key( nodes.get( id ) ) ) ) { hit = true; break; }
	if ( ! hit ) continue; tot += d; self.set( key( x ), ( self.get( key( x ) ) || 0 ) + d );
}
console.log( 'total', ( tot / frames ).toFixed( 3 ) );
for ( const [ k, v ] of [ ...self ].sort( ( a, b ) => b[ 1 ] - a[ 1 ] ).slice( 0, 28 ) ) console.log( ( v / frames ).toFixed( 3 ).padStart( 7 ), k );
