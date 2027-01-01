// A toy fast path, to try the draw oracle on: it stands between a WebGPURenderer ( stock's or this tree's ) and the device, and submits other calls than it is
// given for the same picture. Not for use: it only shows what a real one may do, and can be told to do it wrongly. Works on the stub and on a real device.
//   do: batch    neighbours that differ only in their `object` uniform block become one instanced draw; the blocks are copied into a storage buffer
//       gather   as batch, and opaque draws may be moved to get there ( order 'free' )
//       indirect as batch, with the counts in an indirect buffer
//       bundle   draws between two other commands are recorded as a render bundle once, and replayed while they are the same
//   broken: one of BREAKS
import { parse, layout, used, asks } from './wgsl.mjs';

export const BREAKS = [ 'index', 'indexInFragment', 'missing', 'twice', 'staleMatrix', 'staleValue', 'swapTransparent', 'winding', 'staleBundle' ];

export function fastPath( device, { do: what, declare = null, broken = null, did = {} } ) {

	const on = k => what.includes( k ), batches = on( 'batch' ) || on( 'gather' ) || on( 'indirect' ), count = k => { did[ k ] = ( did[ k ] ?? 0 ) + 1; };
	const meta = new WeakMap(), ids = new WeakMap(), bundles = new Map(), history = new Map(); let next = 0;
	const id = o => { if ( o === null || typeof o !== 'object' ) return String( o ); let n = ids.get( o ); if ( n === undefined ) ids.set( o, n = '#' + ++ next ); return n; };
	const over = ( o, m, f ) => { const was = o[ m ]; o[ m ] = ( ...a ) => f( ( ...b ) => was.apply( o, b ), ...a ); };
	const known = v => ids.has( v ) || meta.has( v ), copy = v => v === null || typeof v !== 'object' || known( v ) ? v : Symbol.iterator in v ? Array.from( v, copy ) : Object.fromEntries( Object.entries( v ).filter( e => e[ 1 ] !== undefined ).map( ( [ k, x ] ) => [ k, copy( x ) ] ) ); // three uses its descriptors again
	const remember = ( m, of = copy ) => over( device, m, ( real, d ) => { const r = real( d ); id( r ); meta.set( r, of( d ) ); return r; } );

	over( device, 'createBuffer', ( real, d ) => { const r = real( ( d.usage & 64 ) ? { ...d, usage: d.usage | 4 } : d ); id( r ); return r; } );
	over( device, 'createTexture', ( real, d ) => { const t = real( d ); id( t ); over( t, 'createView', ( real, d ) => { const v = real( d ); id( v ); return v; } ); return t; } );
	over( device, 'createSampler', ( real, d ) => { const r = real( d ); id( r ); return r; } );
	for ( const m of [ 'createShaderModule', 'createBindGroupLayout', 'createPipelineLayout', 'createBindGroup' ] ) remember( m );
	remember( 'createRenderPipeline', d => ( { d: copy( d ), many: null } ) );

	// ---- the shader for many, made from the text for one

	const rewrite = ( code, stage, location ) => {

		const head = new RegExp( `@${stage}\\s*fn main\\(([^{]*)\\{` ); if ( ! head.test( code ) ) return null;
		let out = code.replace( 'var<uniform> object : objectStruct;', 'var<storage, read> objects : array<objectStruct>;' ).replace( /\bobject\./g, 'objects[ batchItem ].' );
		const at = stage === 'vertex' ? broken === 'index' ? 'batchInstance / 2u' : 'batchInstance' : 'v_batchItem';
		out = out.replace( head, ( _, rest ) => stage === 'vertex' ? `@vertex\nfn main( @builtin( instance_index ) batchInstance : u32,${rest}{\n\tbatchItem = ${at};\n\tvaryings.v_batchItem = ${broken === 'indexInFragment' ? 'batchInstance ^ 1u' : 'batchItem'};` : `@fragment\nfn main( @location( ${location} ) @interpolate( flat, either ) v_batchItem : u32,${rest}{\n\tbatchItem = ${at};` );
		if ( stage === 'vertex' ) out = out.replace( 'struct VaryingsStruct {', `struct VaryingsStruct {\n\t@location( ${location} ) @interpolate( flat, either ) v_batchItem : u32,` );
		return out + '\nvar<private> batchItem : u32;\n';

	};

	const many = P => { // the pipeline for many objects, or false

		if ( P.many !== null ) return P.many; P.many = false;
		const { d } = P, v = meta.get( d.vertex.module ).code, f = d.fragment && meta.get( d.fragment.module ).code, V = parse( v ), F = f && parse( f ), g = V.globals.get( 'object' ), h = F?.globals.get( 'object' );
		if ( ! g || g.space !== 'uniform' || g.type.k !== 'struct' || ( h && ( h.group !== g.group || h.binding !== g.binding ) ) || asks( V, 'instance_index' ) || ! V.structs.has( 'VaryingsStruct' ) || used( V ).get( g ) === null || ( h && used( F ).get( h ) === null ) || d.vertex.buffers.some( b => b.stepMode === 'instance' ) ) return false;
		const location = V.structs.get( 'VaryingsStruct' ).filter( m => m.at.location !== undefined ).length; if ( location > 15 ) return false;
		const stages = [ [ 'vertex', v, V, g ], ...( f ? [ [ 'fragment', f, F, h ] ] : [] ) ], texts = stages.map( ( [ s, code ] ) => rewrite( code, s, location ) ); if ( texts.includes( null ) ) return false;
		const reads = Object.fromEntries( stages.map( ( [ s, , M, r ] ) => [ s, Object.fromEntries( [ ...( used( M ).get( r ) ?? [] ) ].map( m => [ 'object.' + m, `objects[ batchItem ].${m}` ] ) ) ] ) );
		const groups = meta.get( d.layout ).bindGroupLayouts.slice(), entries = meta.get( groups[ g.group ] ).entries.map( e => e.binding === g.binding ? { binding: e.binding, visibility: 3, buffer: { type: 'read-only-storage' } } : e );
		groups[ g.group ] = device.createBindGroupLayout( { entries } );
		const [ vm, fm ] = texts.map( code => device.createShaderModule( { code } ) ), pipeline = device.createRenderPipeline( { ...d, layout: device.createPipelineLayout( { bindGroupLayouts: groups } ), vertex: { ...d.vertex, module: vm }, ...( f ? { fragment: { ...d.fragment, module: fm } } : {} ) } );
		declare?.( pipeline, { vertex: v, fragment: f, reads } );
		const at = T => { const m = g.type.members.find( m => m.type.k === T ); return m && [ layout( g.type ).offsets.get( m.name ), layout( m.type ).size ]; };
		return P.many = { pipeline, group: g.group, binding: g.binding, layout: groups[ g.group ], stride: layout( g.type ).size, matrix: at( 'mat' ) && ( m => [ layout( g.type ).offsets.get( m.name ), 64 ] )( g.type.members.find( m => m.type.k === 'mat' && m.type.c === 4 ) ?? g.type.members[ 0 ] ), color: at( 'vec' ) };

	};

	// ---- what is drawn together

	const isFree = P => { const { depthStencil: z, fragment: f } = P.d; return z !== undefined && z.depthWriteEnabled === true && /^(less|greater)/.test( z.depthCompare ) && ! f?.targets.some( t => t.blend ) && ! z.stencilFront?.compare; };
	const entryOf = ( x, m ) => meta.get( x.groups[ m.group ] ).entries.find( e => e.binding === m.binding ).resource;
	const same = x => { // equal for two draws that can be one

		if ( x.key !== undefined ) return x.key; const P = meta.get( x.pipeline ), m = many( P ); if ( m === false || x.args[ 1 ] !== 1 || x.args.at( - 1 ) !== 0 ) return x.key = null;
		const state = broken === 'winding' ? JSON.stringify( P.d, ( k, v ) => k === 'frontFace' || k === 'label' || k === 'layout' ? undefined : known( v ) ? id( v ) : v ) : id( x.pipeline );
		return x.key = [ state, x.what, x.args, x.index?.map( id ), x.vertex.map( v => v.map( id ) ), x.groups.map( ( g, i ) => i === m.group ? meta.get( g ).entries.map( e => e.binding === m.binding ? '' : id( e.resource ) ) : id( g ) ) ].join( '|' );

	};

	const units = items => {

		if ( ! batches ) return items.map( x => [ x ] );
		const out = []; let run = [];
		for ( const x of items ) { const k = same( x ), free = isFree( meta.get( x.pipeline ) ); if ( ! free ) run = []; const u = k === null ? undefined : on( 'gather' ) && free ? run.find( u => same( u[ 0 ] ) === k ) : out.length && same( out.at( - 1 )[ 0 ] ) === k ? out.at( - 1 ) : undefined; if ( u ) u.push( x ); else { const n = [ x ]; out.push( n ); if ( free ) run.push( n ); } }
		return out;

	};

	const batch = ( list, copies ) => {

		const P = meta.get( list[ 0 ].pipeline ), m = many( P ), items = list.slice(); count( 'batches' );
		if ( broken === 'swapTransparent' && ! isFree( P ) ) items.unshift( items.pop() );
		if ( broken === 'twice' ) items.push( items[ 0 ] );
		const size = items.length * m.stride, buffer = device.createBuffer( { size, usage: 128 | 8 } );
		items.forEach( ( x, i ) => {

			const e = entryOf( x, m ), from = e.offset ?? 0, n = Math.min( m.stride, e.size ?? e.buffer.size ); copies.push( [ e.buffer, from, buffer, i * m.stride, n ] );
			const part = broken === 'staleMatrix' ? m.matrix : broken === 'staleValue' ? m.color : undefined; if ( ! part ) return;
			const k = id( e.buffer ) + from; let h = history.get( k ); // what it was a submit ago
			if ( h ) copies.push( [ h.buffer, part[ 0 ], buffer, i * m.stride + part[ 0 ], part[ 1 ] & ~ 3 ] ); else history.set( k, h = { buffer: device.createBuffer( { size: n, usage: 4 | 8 } ), copy: [ e.buffer, from, null, 0, n ] } );
			h.copy[ 2 ] = h.buffer;

		} );
		const first = meta.get( list[ 0 ].groups[ m.group ] ), groups = list[ 0 ].groups.slice(); groups[ m.group ] = device.createBindGroup( { layout: m.layout, entries: first.entries.map( e => e.binding === m.binding ? { binding: e.binding, resource: { buffer } } : e ) } );
		const args = list[ 0 ].args.slice(); args[ 1 ] = items.length - ( broken === 'missing' ? 1 : 0 );
		if ( ! on( 'indirect' ) ) return { ...list[ 0 ], pipeline: m.pipeline, groups, args };
		const counts = device.createBuffer( { size: args.length * 4, usage: 256 | 8 } ); device.queue.writeBuffer( counts, 0, new Uint32Array( args ) );
		return { ...list[ 0 ], pipeline: m.pipeline, groups, what: list[ 0 ].what + 'Indirect', args: [ counts, 0 ] };

	};

	const play = ( to, now, x ) => {

		if ( now.pipeline !== x.pipeline ) to( 'setPipeline', now.pipeline = x.pipeline );
		x.groups.forEach( ( g, i ) => { if ( now.groups[ i ] !== g ) to( 'setBindGroup', i, now.groups[ i ] = g ); } );
		if ( x.index && now.index !== x.index ) to( 'setIndexBuffer', ...( now.index = x.index ) );
		x.vertex.forEach( ( v, i ) => { if ( now.vertex[ i ] !== v ) to( 'setVertexBuffer', i, ...( now.vertex[ i ] = v ) ); } );
		to( x.what, ...x.args );

	};

	const empty = () => ( { pipeline: null, groups: [], vertex: [], index: null } );

	// stands in for a pass or bundle encoder
	const record = ( p, inBundle ) => {

		const real = {}, set = empty(), now = empty(), copies = []; let items = [];
		const to = ( m, ...a ) => real[ m ]( ...a ), reset = () => Object.assign( now, empty() );
		const flush = () => {

			if ( items.length === 0 ) return; const list = items; items = [];
			const all = ( to, now, copies ) => { for ( const u of units( list ) ) play( to, now, u.length > 1 ? batch( u, copies ) : u[ 0 ] ); };
			if ( inBundle || ! on( 'bundle' ) || list.length < 2 ) return all( to, now, copies );
			const key = list.map( x => [ x.what, id( x.pipeline ), ...x.groups.map( id ), ...( broken === 'staleBundle' ? [] : [ x.args, x.index?.map( id ), x.vertex.map( v => v.map( id ) ) ] ) ].join() ).join( ';' ); let b = bundles.get( key );
			if ( b === undefined ) { const { d } = meta.get( list[ 0 ].pipeline ), e = make( { colorFormats: d.fragment ? d.fragment.targets.map( t => t.format ) : [], depthStencilFormat: d.depthStencil?.format, sampleCount: d.multisample?.count ?? 1 } ); b = { copies: [] }; all( ( m, ...a ) => e[ m ]( ...a ), empty(), b.copies ); b.bundle = e.finish(); bundles.set( key, b ); count( 'bundles' ); } else count( 'replays' );
			copies.push( ...b.copies ); to( 'executeBundles', [ b.bundle ] ); reset();

		};

		for ( const m of [ 'setPipeline', 'setBindGroup', 'setVertexBuffer', 'setIndexBuffer', 'draw', 'drawIndexed', 'drawIndirect', 'drawIndexedIndirect', 'setViewport', 'setScissorRect', 'setBlendConstant', 'setStencilReference', 'beginOcclusionQuery', 'endOcclusionQuery', 'executeBundles', 'end', 'finish' ] ) if ( p[ m ] ) { const was = p[ m ]; real[ m ] = ( ...a ) => was.apply( p, a ); }
		for ( const m in real ) p[ m ] = ( ...a ) => {

			if ( m === 'setPipeline' ) set.pipeline = a[ 0 ]; else if ( m === 'setBindGroup' ) set.groups[ a[ 0 ] ] = a[ 1 ]; else if ( m === 'setVertexBuffer' ) set.vertex[ a[ 0 ] ] = a.slice( 1 ); else if ( m === 'setIndexBuffer' ) set.index = a;
			else if ( m.startsWith( 'draw' ) ) items.push( { what: m, args: a, pipeline: set.pipeline, groups: set.groups.slice( 0, meta.get( meta.get( set.pipeline ).d.layout )?.bindGroupLayouts.length ), vertex: set.vertex.slice( 0, meta.get( set.pipeline ).d.vertex.buffers?.length ?? 0 ), index: m.includes( 'Indexed' ) ? set.index : null } );
			else { flush(); if ( m === 'executeBundles' ) { for ( const b of a[ 0 ] ) copies.push( ...( meta.get( b )?.copies ?? [] ) ); reset(); Object.assign( set, empty() ); } const r = to( m, ...a ); if ( m === 'finish' ) meta.set( r, { copies } ); return r; }

		};

		return copies;

	};

	const make = device.createRenderBundleEncoder.bind( device );
	over( device, 'createRenderBundleEncoder', ( real, d ) => { const e = real( d ); record( e, true ); return e; } );
	over( device, 'createCommandEncoder', ( real, d ) => {

		const e = real( d ), all = []; over( e, 'beginRenderPass', ( real, d ) => { const p = real( d ); all.push( record( p, false ) ); return p; } );
		over( e, 'finish', real => { const c = real(); meta.set( c, { copies: all } ); return c; } );
		return e;

	} );

	const begin = Object.getPrototypeOf( device ).createCommandEncoder;
	over( device.queue, 'submit', ( real, list ) => {

		const copies = Array.from( list ).flatMap( c => ( meta.get( c )?.copies ?? [] ).flat() ), late = [ ...history.values() ].filter( h => h.copy[ 2 ] ).map( h => h.copy );
		const go = l => { if ( l.length === 0 ) return; const e = begin.call( device ); for ( const c of l ) e.copyBufferToBuffer( ...c ); real( [ e.finish() ] ); };
		go( copies ); real( list ); go( late );

	} );

}
