// node lines.cjs profile fnRegex [ancestorRegex] [frames] -> self ms/frame per source line of matching functions
const fs = require( 'fs' );
const p = JSON.parse( fs.readFileSync( process.argv[ 2 ] ) );
const re = new RegExp( process.argv[ 3 ] ), anc = process.argv[ 4 ] ? new RegExp( process.argv[ 4 ] ) : null, frames = Number( process.argv[ 5 ] || 120 );
const avg = ( p.endTime - p.startTime ) / p.samples.length / 1000;
const nodes = new Map( p.nodes.map( x => [ x.id, x ] ) ), parent = new Map();
for ( const x of p.nodes ) for ( const c of x.children || [] ) parent.set( c, x.id );
const key = x => `${x.callFrame.functionName || '(anon)'} ${x.callFrame.url.split( '/' ).pop()}:${x.callFrame.lineNumber + 1}`;
const lines = new Map();
for ( const n of p.nodes ) {
	if ( ! re.test( key( n ) ) ) continue;
	if ( anc ) { let hit = false; for ( let id = n.id; id !== undefined; id = parent.get( id ) ) if ( anc.test( key( nodes.get( id ) ) ) ) { hit = true; break; } if ( ! hit ) continue; }
	for ( const t of n.positionTicks || [] ) { const kk = `${n.callFrame.url.split( '/' ).pop()}:${t.line}`; lines.set( kk, ( lines.get( kk ) || 0 ) + t.ticks ); }
}
for ( const [ k, v ] of [ ...lines ].sort( ( a, b ) => b[ 1 ] - a[ 1 ] ).slice( 0, 20 ) ) console.log( ( v * avg / frames ).toFixed( 3 ).padStart( 7 ), k );
