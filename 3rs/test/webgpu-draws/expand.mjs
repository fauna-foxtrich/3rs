// The draw oracle ( 3rs/WEBGPU-SEAM.md ): watches every call on the stub device, keeps what the GPU's memory would hold, and turns each submit into what it
// draws: passes, and in each pass one logical draw per object drawn, whether that came from a draw call of its own, from one instanced or
// indirect call for many, or from a render bundle. compare.mjs compares two such logs. Data is looked at when it is submitted, not when it was written.
import { parse, entry, used, asks, places, show, standsFor, value, layout } from './wgsl.mjs';

const U = { MAP_READ: 1 };
const text = new TextEncoder();
export const hash = ( u8, from = 0, n = u8.length - from, h = 2166136261 ) => { // FNV, by words where it can, and a second lane: 64 bits in all

	let g = 0x9e3779b9 ^ n, i = from; const end = from + n;
	if ( ( u8.byteOffset + from ) % 4 === 0 ) { const w = new Uint32Array( u8.buffer, u8.byteOffset + from, n >>> 2 ); for ( let k = 0; k < w.length; k ++ ) { h = Math.imul( h ^ w[ k ], 16777619 ); h ^= h >>> 15; g = Math.imul( g ^ w[ k ], 0x85ebca6b ); g ^= g >>> 13; } i += w.length * 4; }
	for ( ; i < end; i ++ ) { h = Math.imul( h ^ u8[ i ], 16777619 ); g = Math.imul( g ^ u8[ i ], 0x85ebca6b ); g ^= g >>> 13; }
	return ( h >>> 0 ).toString( 36 ) + '.' + ( g >>> 0 ).toString( 36 );

};
const hashText = s => hash( text.encode( s ) );
const raw = d => ArrayBuffer.isView( d ) ? new Uint8Array( d.buffer, d.byteOffset, d.byteLength ) : new Uint8Array( d );
const bySize = { 8: 1, 16: 2, 32: 4 }, formatSize = f => { const m = /^[a-z]+(8|16|32)(?:x([234]))?/.exec( f ); return m === null || f.startsWith( 'unorm10' ) ? 4 : bySize[ m[ 1 ] ] * + ( m[ 2 ] ?? 1 ); };
const extent = s => Symbol.iterator in Object( s ) ? [ s[ 0 ], s[ 1 ] ?? 1, s[ 2 ] ?? 1 ] : [ s.width, s.height ?? 1, s.depthOrArrayLayers ?? 1 ];
const origin = o => o === undefined ? [ 0, 0, 0 ] : Symbol.iterator in Object( o ) ? [ o[ 0 ] ?? 0, o[ 1 ] ?? 0, o[ 2 ] ?? 0 ] : [ o.x ?? 0, o.y ?? 0, o.z ?? 0 ];

// A descriptor as text, members in order, with WebGPU's defaults for what is left out
const DEFAULT = { topology: 'triangle-list', frontFace: 'ccw', cullMode: 'none', unclippedDepth: false, depthBias: 0, depthBiasSlopeScale: 0, depthBiasClamp: 0, stencilReadMask: 4294967295, stencilWriteMask: 4294967295, count: 1, mask: 4294967295, alphaToCoverageEnabled: false, writeMask: 15, compare: 'always', failOp: 'keep', depthFailOp: 'keep', passOp: 'keep', operation: 'add', srcFactor: 'one', dstFactor: 'zero' };
const plain = ( v, skip = '' ) => v === null || typeof v !== 'object' ? String( v ) : Array.isArray( v ) || v[ Symbol.iterator ] ? '[' + Array.from( v, x => plain( x, skip ) ) + ']' : '{' + Object.keys( v ).filter( k => v[ k ] !== undefined && v[ k ] !== DEFAULT[ k ] && ! skip.includes( k ) ).sort().map( k => k + ':' + plain( v[ k ], skip ) ).filter( x => ! x.endsWith( ':{}' ) ) + '}';

const pairs = new Map(); // shaders by their text, the same number in both trees
const number = ( s, m = pairs ) => m.get( s ) ?? ( m.set( s, m.size + 1 ), m.size );
export const textOf = n => [ ...pairs.keys() ][ n - 1 ];

export function makeExpander( log ) {

	const info = new WeakMap(), of = o => info.get( o ), put = ( o, x ) => { info.set( o, x ); return x; };
	let clock = 0, targets = 0, images = 0;
	const stats = { draws: 0, calls: 0, batched: 0, bundled: 0, many: 0, passes: 0 };

	// ---- memory

	const buffer = b => of( b ) ?? put( b, { size: b.size, usage: b.usage, mem: null, version: 0, taint: '', cache: new Map(), gone: false } );
	const mem = B => B.mem ??= new Uint8Array( Math.ceil( B.size / 4 ) * 4 );
	const changed = ( B, all = false ) => { B.version = ++ clock; B.cache.clear(); if ( all ) B.taint = ''; };
	const error = s => { log.push( 'ERROR ' + s ); };
	const write = ( b, at, src ) => {

		const B = buffer( b ); if ( B.gone ) return error( 'writeBuffer to a destroyed buffer' );
		if ( at % 4 || src.length % 4 || at + src.length > B.size ) return error( `writeBuffer ${at}+${src.length} of ${B.size}` );
		mem( B ).set( src, at ); changed( B, src.length === B.size );

	};
	const copyBuffer = ( from, f, to, t, n ) => { const A = buffer( from ), B = buffer( to ); if ( A.gone || B.gone || f + n > A.size || t + n > B.size || f % 4 || t % 4 || n % 4 || ! ( from.usage & 4 ) || ! ( to.usage & 8 ) ) return error( `copy ${f} ${t} ${n}` ); mem( B ).set( mem( A ).subarray( f, f + n ), t ); const whole = n === B.size, old = B.taint; changed( B, whole ); if ( A.taint ) B.taint = hashText( [ whole ? '' : old, A.taint, f, t, n ].join() ); };
	const bytesOf = ( B, at, n ) => { const key = at + '+' + n; let h = B.cache.get( key ); if ( h === undefined ) B.cache.set( key, h = hash( mem( B ), at, n ) + B.taint ); return h; };

	// a texture is known by its size and by what was put into it: for each level and layer a hash
	const texture = t => of( t ) ?? put( t, { size: [ t.width, t.height, t.depthOrArrayLayers ], format: t.format, mips: t.mipLevelCount, samples: t.sampleCount, dim: t.dimension, sub: new Map(), version: 0, name: null, views: new Map(), gone: false } );
	const named = T => T.name ??= 'target' + ++ targets; // in the order in which passes first meet them
	const layersOf = T => T.dim === '3d' ? 1 : T.size[ 2 ];
	const fill = ( T, mip, layer, what, whole ) => { const k = mip + '/' + layer; T.sub.set( k, whole ? what : hashText( ( T.sub.get( k ) ?? '' ) + what ) ); T.version ++; };
	const covers = ( T, mip, [ x, y ], [ w, h ], blocks ) => x === 0 && y === 0 && ( w >= Math.max( 1, T.size[ 0 ] >> mip ) && h >= Math.max( 1, T.size[ 1 ] >> mip ) ) && ( T.dim !== '3d' || blocks >= Math.max( 1, T.size[ 2 ] >> mip ) );
	const intoTexture = ( dst, size, what, whole ) => { const T = texture( dst.texture ), mip = dst.mipLevel ?? 0, o = origin( dst.origin ), s = extent( size ), flat = T.dim === '3d'; for ( let z = 0; z < ( flat ? 1 : s[ 2 ] ); z ++ ) { const full = whole && covers( T, mip, o, s, s[ 2 ] ); fill( T, mip, flat ? 0 : o[ 2 ] + z, what( z ) + ( full ? '' : o + '+' + s ), full ); } };
	const view = v => of( v ), viewText = V => { // what a shader sees through a view

		const { T } = V; if ( V.version === T.version ) return V.text;
		let s = ''; for ( let m = V.mip; m < V.mip + V.mips; m ++ ) for ( let l = V.layer; l < V.layer + V.layers; l ++ ) s += ( T.sub.get( m + '/' + l ) ?? '-' ) + ' ';
		V.version = T.version; return V.text = `${V.how} of ${T.size.join( 'x' )} ${T.format} ${T.samples} ${hashText( s )}`;

	};

	// ---- pipelines and what their shaders read

	const shaderOf = s => s && { module: parse( of( s.module ).code ), code: of( s.module ).code, entry: s.entryPoint, constants: s.constants };
	const resources = ( vertex, fragment ) => { // group/binding -> name, type, and where in a uniform block the words lie that the shaders read

		const all = new Map();
		for ( const s of [ vertex, fragment ] ) if ( s ) for ( const [ g, members ] of used( s.module ) ) {

			const k = g.group + '/' + g.binding, was = all.get( k );
			if ( was === undefined ) all.set( k, { ...g, members, inVertex: s === vertex ? members ?? true : false } ); else if ( was.members !== null ) was.members = members === null ? null : new Set( [ ...was.members, ...members ] );

		}

		const list = [ ...all.values() ].sort( ( a, b ) => a.name < b.name ? - 1 : 1 );
		for ( const r of list ) {

			r.kind = r.space === 'uniform' || r.space === 'storage' ? r.space : /^sampler/.test( r.type.text ) ? 'sampler' : 'texture'; r.written = r.space === 'storage' && r.access !== 'read' || /^texture_storage.*write/.test( r.type.text ?? '' );
			if ( r.kind !== 'uniform' ) continue;
			r.parts = []; r.words = [];
			try { // by member, so that a difference has a name

				const T = r.type; if ( T.k !== 'struct' ) { places( T, 0, r.words ); r.parts.push( [ '', T, r.words.length, r.inVertex !== false ] ); } else for ( const m of T.members ) if ( r.members === null || r.members.has( m.name ) ) { const at = placeOf( T, m.name ), n = r.words.length; places( m.type, at, r.words ); r.parts.push( [ m.name, m.type, r.words.length - n, r.inVertex === true || ( r.inVertex && r.inVertex.has( m.name ) ) ] ); }

			} catch ( e ) { r.words = null; } // a type this does not know: all its bytes

			if ( r.words !== null ) r.words = Uint32Array.from( r.words );

		}

		return list;

	};

	const placeOf = ( T, name ) => layout( T ).offsets.get( name );

	const pipeline = d => {

		const vertex = shaderOf( d.vertex ), fragment = shaderOf( d.fragment ), ds = d.depthStencil, targets = d.fragment ? Array.from( d.fragment.targets ) : [], own = new Map();
		const stencil = ds !== undefined && ( plain( ds.stencilFront ?? {} ) !== '{}' || plain( ds.stencilBack ?? {} ) !== '{}' ), blend = targets.some( t => t?.blend ), inert = targets.every( t => t?.writeMask === 0 ) && /^less(-equal)?$/.test( ds?.depthCompare ), state = plain( { p: d.primitive ?? {}, d: ds ?? {}, m: d.multisample ?? {}, t: targets, c: [ d.vertex.constants ?? {}, d.fragment?.constants ?? {} ] } );
		const slots = Array.from( d.vertex.buffers ?? [], b => b && { stride: b.arrayStride, step: b.stepMode ?? 'vertex', attributes: Array.from( b.attributes, a => ( { location: a.shaderLocation, offset: a.offset, format: a.format, size: formatSize( a.format ) } ) ) } );
		const list = resources( vertex, fragment ), writes = list.some( r => r.written );
		// ( where no colour is written nothing is blended, whatever the state says: three leaves it there for an override material with colorWrite off. Only where the nearest depth is what is left, less or less-equal: that is the same in any order, also where pixels are discarded or depths are equal. The batcher asks for more )
		// order does not matter between draws that do not blend and write the depth they test ( but for two surfaces at the same depth, see compare.mjs )
		const free = ds !== undefined && ds.depthWriteEnabled === true && /^(less|greater)/.test( ds.depthCompare ) && ( ! blend || inert ) && ! stencil && ! writes && ! d.multisample?.alphaToCoverageEnabled;
		return { kind: 'render', vertex, fragment, slots, list, state, free, writes, own, strip: /strip/.test( d.primitive?.topology ), stencil, constant: /constant/.test( plain( targets ) ), index: asks( vertex.module, 'vertex_index' ), instance: asks( vertex.module, 'instance_index' ), position: entry( vertex.module, 'vertex', vertex.entry ).params.find( p => p.name === 'position' )?.at.location, shader: number( vertex.code + '\u0000' + ( fragment?.code ?? '' ) + '\u0000' + vertex.entry + fragment?.entry ), declared: null };

	};

	// The renderer says of a pipeline that draws many objects in one call for which shader it stands: { vertex, fragment: the WGSL for one object,
	// reads: { vertex: { 'object.name': 'expression in its own text' }, fragment: … } }. None of it is believed: standsFor() proves it from the texts.
	const declare = ( p, d ) => {

		const P = of( p ), one = { vertex: parse( d.vertex ), fragment: d.fragment ? parse( d.fragment ) : undefined, vertexEntry: P.vertex.entry, fragmentEntry: P.fragment?.entry }, D = P.declared = { problem: null };
		try {

			const at = new Set( P.slots.filter( s => s?.step === 'instance' ).flatMap( s => s.attributes.map( a => a.location ) ) ), proof = standsFor( { vertex: P.vertex.module, fragment: P.fragment?.module, vertexEntry: P.vertex.entry, fragmentEntry: P.fragment?.entry }, one, d.reads, at );
			D.carried = at; D.list = resources( { module: one.vertex }, one.fragment && { module: one.fragment } );
			D.shader = number( d.vertex + '\u0000' + ( d.fragment ?? '' ) + '\u0000' + P.vertex.entry + P.fragment?.entry );
			for ( const r of D.list ) {

				const from = proof.reads.filter( x => x.name === r.name ), mine = proof.rest.get( r.name );
				if ( r.kind !== 'uniform' ) { if ( mine === undefined || from.length ) throw new Error( `${r.name}: only uniforms can be read from another place` ); r.mine = mine; continue; }
				r.sources = r.parts.map( ( [ name, type ] ) => { const gets = from.filter( x => ( x.member ?? '' ) === name ); const b = name === '' ? '' : proof.memberOf.get( r.name )?.get( name ), m = b === undefined || mine === undefined ? undefined : b === '' ? mine.type : mine.type.members.find( m => m.name === b )?.type; if ( gets.length === 0 && m === undefined ) throw new Error( `where is ${r.name}.${name}?` ); if ( m ) gets.push( { text: mine.name + '.' + b, get: env => b === '' ? { type: m, from: env.resource( mine ), at: 0 } : { type: m, from: env.resource( mine ), at: placeOf( mine.type, b ) } } ); return { name, type, gets }; } );

			}

		} catch ( e ) { D.problem = e.message; }

	};

	// ---- a draw

	const geometry = ( P, s, first, count, base, instances, firstInstance, skip ) => {

		if ( s.index?.missing ) return { text: `${first} ${count} ${base} of an index buffer that is undefined`, place: '' }; // ( stock can do that, and WebGPU throws )
		const I = s.index, parts = [], ib = I && buffer( I.buffer ), key = I ? `${ib.id ??= ++ clock}:${ib.version}:${I.format}:${I.offset}|${first},${count},${base}` : `${first},${count}`;
		const wide = I?.format === 'uint32' ? 4 : 2; let list = null;
		const indices = () => { if ( list ) return list; list = new Float64Array( count ); if ( ! I ) { for ( let i = 0; i < count; i ++ ) list[ i ] = first + i; return list; } const m = mem( ib ), v = wide === 4 ? new Uint32Array( m.buffer ) : new Uint16Array( m.buffer ), at = I.offset / wide + first, end = ( I.offset + I.size ) / wide; for ( let i = 0; i < count; i ++ ) { const x = at + i < end ? v[ at + i ] : NaN; list[ i ] = P.strip && x === ( wide === 4 ? 0xffffffff : 0xffff ) ? - 1e9 : x + base; } return list; };
		if ( ib?.taint ) parts.push( 'index ' + ib.taint );
		P.slots.forEach( ( slot, k ) => {

			if ( ! slot ) return; const V = s.vertex[ k ]; if ( ! V ) { parts.push( 'vertex buffer ' + k + ' is not set' ); return; }
			const B = buffer( V.buffer ); if ( B.gone ) s.refused = true;
			for ( const a of slot.attributes ) {

				if ( skip?.has( a.location ) ) continue;
				const byInstance = slot.step === 'instance', at = `${a.location} ${a.format} ${slot.stride} ${a.offset + V.offset} ${byInstance ? 'i' + firstInstance + ',' + instances : key}`; let h = B.cache.get( at );
				if ( h === undefined ) {

					const m = mem( B ), end = V.offset + V.size, n = byInstance ? instances : count, out = new Uint8Array( n * a.size ), from = byInstance ? null : indices(); let odd = '';
					const put = ( i, v ) => { const p = V.offset + v * slot.stride + a.offset; if ( v === - 1e9 ) odd += 'restart' + i; else if ( ! ( v >= 0 && p + a.size <= end ) ) odd += 'outside' + i; else for ( let j = 0; j < a.size; j ++ ) out[ i * a.size + j ] = m[ p + j ]; };
					for ( let i = 0; i < n; i ++ ) put( i, byInstance ? firstInstance + i : from[ i ] );
					B.cache.set( at, h = `${a.location}:${a.format}${byInstance ? '/instance' : ''}:${hash( out )}${odd && hashText( odd )}` );

				}

				parts.push( h + B.taint );

			}

		} );
		if ( ib?.gone ) s.refused = true;
		if ( P.index ) parts.push( 'indices ' + hash( new Uint8Array( indices().buffer ) ) );
		return { text: count + ' vertices ' + parts.sort().join( ' ' ), place: count + ' ' + parts.filter( p => P.position === undefined || p.startsWith( P.position + ':' ) || p.includes( '/instance' ) ).map( p => p.slice( p.indexOf( ':' ) ) ).join( ' ' ) };

	};

	const bound = ( s, r ) => { const e = of( s.groups[ r.group ] )?.get( r.binding ); return e; };
	const valuesOf = ( s, r, d ) => { // what the shaders read of a uniform buffer

		const e = bound( s, r ); if ( e?.B === undefined ) { d.others.push( r.name + ' is not bound' ); return; }
		const { B, at, size } = e; if ( B.gone ) s.refused = true;
		if ( r.words === null ) { d.values.push( { name: r.name, parts: null, hash: bytesOf( B, at, size ) } ); return; }
		let c = B.cache.get( r ), v; if ( c === undefined ) B.cache.set( r, c = new Map() ); v = c.get( at );
		if ( v === undefined ) { const w = new Uint32Array( mem( B ).buffer ), n = r.words.length, words = new Uint32Array( n ), o = at >>> 2; for ( let i = 0; i < n; i ++ ) words[ i ] = w[ o + r.words[ i ] ]; if ( n > 0 && ( r.words[ n - 1 ] + 1 ) * 4 > size ) d.problems.push( `${r.name} is longer than the ${size} bytes bound` ); c.set( at, v = { name: r.name, parts: r.parts, words, hash: hash( new Uint8Array( words.buffer ) ) + B.taint } ); }
		d.values.push( v );

	};

	const otherOf = ( s, r, d, from = r ) => { // textures, samplers, storage buffers: by what is in them

		const e = bound( s, from ); if ( e === undefined ) { d.others.push( r.name + ' is not bound' ); return; }
		if ( e.B ) { if ( e.B.gone ) s.refused = true; d.others.push( `${r.name} ${e.size} bytes ${bytesOf( e.B, e.at, e.size )}` ); } else if ( e.V ) { if ( e.V.T.gone ) s.refused = true; d.others.push( r.name + ' ' + viewText( e.V ) ); } else d.others.push( r.name + ' ' + e.text );

	};

	const finish = ( P, s, pass, d ) => {

		d.state = P.state; d.free = P.free && s.query === null;
		d.view = s.viewport + ' / ' + s.scissor; d.extra = ( P.constant ? 'blend constant ' + s.blend : '' ) + ( P.stencil ? ' stencil reference ' + s.stencil : '' ) + ( s.query === null ? '' : ' query ' + s.query );
		d.refused = s.refused; d.key = [ d.shader, d.state, d.geometry, d.instances, d.values.map( v => v.hash ).join( ' ' ), d.others.join( ' ' ), d.view, d.extra ].join( ' | ' );
		if ( P.writes ) for ( const r of P.list ) if ( r.written && bound( s, r )?.B ) pass.written.add( bound( s, r ) );
		pass.draws.push( d ); stats.draws ++; if ( s.bundle ) stats.bundled ++;

	};

	const draw = ( s, pass, indexed, count, instances, first, base, firstInstance ) => {

		const P = s.pipeline, mine = s.index; stats.calls ++; s.refused = s.gone === true;
		if ( ! indexed ) s.index = null; else if ( ! mine ) { log.push( 'ERROR drawIndexed without an index buffer' ); return; }
		if ( count > 0 && instances > 0 ) {

			const D = P.declared;
			if ( D === null ) { // one object, as three draws it: its instances, if any, belong to it

				const g = geometry( P, s, first, count, base, instances, firstInstance ), d = { shader: P.shader, geometry: g.text, place: g.place, instances: instances + ( P.instance ? ' from ' + firstInstance : '' ), values: [], others: [], problems: [], how: '' };
				for ( const r of P.list ) if ( r.kind === 'uniform' ) valuesOf( s, r, d ); else otherOf( s, r, d );
				finish( P, s, pass, d );

			} else if ( D.problem !== null ) pass.problems.push( 'a draw of many objects is not what it is said to be: ' + D.problem );
			else {

				const g = geometry( P, s, first, count, base, 1, 0, D.carried ), others = { others: [], problems: [] }; stats.batched ++; stats.many += instances;
				for ( const r of D.list ) if ( r.kind !== 'uniform' ) otherOf( s, r, others, r.mine );
				const open = new Map(), resource = r => { let x = open.get( r ); if ( x === undefined ) { const e = bound( s, r ); if ( e?.B === undefined ) throw new Error( `nothing is bound at ${r.group}/${r.binding} ( ${r.name} )` ); if ( e.B.gone ) s.refused = true; if ( e.B.taint ) throw new Error( `${r.name} was written by the GPU: its values are not known here` ); open.set( r, x = { words: new Uint32Array( mem( e.B ).buffer, e.at, e.size >>> 2 ), size: e.size } ); } return x; };
				const env = { i: 0, resource, attribute( location, type ) { const k = P.slots.findIndex( x => x?.attributes.some( a => a.location === location ) ), slot = P.slots[ k ], a = slot.attributes.find( a => a.location === location ), V = s.vertex[ k ], B = V && buffer( V.buffer ), p = V?.offset + env.i * slot.stride + a.offset, n = places( type, 0 ).length; if ( ! V ) throw new Error( 'vertex buffer ' + k + ' is not set' ); if ( B.gone ) s.refused = true; if ( ! /32/.test( a.format ) || n * 4 !== a.size ) throw new Error( `an attribute by instance as ${a.format}` ); if ( p + a.size > V.offset + V.size || B.taint ) throw new Error( `instance ${env.i} is outside its vertex buffer` ); return Array.from( new Uint32Array( mem( B ).buffer, p, n ) ); } };
				for ( let i = firstInstance; i < firstInstance + instances; i ++ ) {

					env.i = i; const d = { shader: D.shader, geometry: g.text, place: g.place, instances: '1', values: [], others: others.others, problems: [ ...others.problems ], how: `instance ${i} of a draw of ${instances}` };
					for ( const r of D.list ) if ( r.kind === 'uniform' ) {

						const words = [];
						for ( const { name, type, gets } of r.sources ) { let was = null, said = ''; for ( const { get, text } of gets ) try { const v = get( env ), w = value( v ); if ( show( v.type ) !== show( type ) ) throw new Error( `${text} is ${show( v.type )}, ${r.name}.${name} is ${show( type )}` ); if ( was === null ) { was = w; said = text; } else if ( w.some( ( x, k ) => x !== was[ k ] ) ) d.problems.push( `${text} and ${said} differ for instance ${i}` ); } catch ( e ) { d.problems.push( `instance ${i}, ${text}: ${e.message}` ); } words.push( ...( was ?? places( type, 0 ).map( () => 0xdeadbeef ) ) ); }
						const w = Uint32Array.from( words ); d.values.push( { name: r.name, parts: r.parts, words: w, hash: hash( new Uint8Array( w.buffer ) ) } );

					}

					finish( P, s, pass, d );

				}

			}

		}

		s.index = mine;

	};

	const indirect = ( s, pass, indexed, b, at ) => { const B = buffer( b ); if ( B.gone ) s.gone = true; if ( B.taint ) { const P = s.pipeline; if ( P.declared ) { pass.problems.push( 'how many objects are drawn was written by the GPU: not known here' ); return; } const d = { shader: P.shader, geometry: 'indirect ' + B.taint + bytesOf( B, at, indexed ? 20 : 16 ), instances: '?', values: [], others: [], problems: [], how: '' }; for ( const r of P.list ) if ( r.kind === 'uniform' ) valuesOf( s, r, d ); else otherOf( s, r, d ); finish( P, s, pass, d ); return; } const w = new Uint32Array( mem( B ).buffer, at, indexed ? 5 : 4 ); if ( indexed ) draw( s, pass, true, w[ 0 ], w[ 1 ], w[ 2 ], w[ 3 ] | 0, w[ 4 ] ); else draw( s, pass, false, w[ 0 ], w[ 1 ], w[ 2 ], 0, w[ 3 ] ); s.gone = false; };

	// plays the recorded commands of a pass or a bundle
	const fresh = s => { s.pipeline = null; s.groups = []; s.vertex = []; s.index = null; };
	const play = ( cmds, s, pass ) => {

		for ( const [ m, a ] of cmds ) switch ( m ) {

			case 'setPipeline': s.pipeline = of( a[ 0 ] ); break;
			case 'setBindGroup': if ( a[ 2 ]?.length ) pass.problems.push( 'dynamic offsets are not read here' ); s.groups[ a[ 0 ] ] = a[ 1 ]; break;
			case 'setVertexBuffer': s.vertex[ a[ 0 ] ] = a[ 1 ] && { buffer: a[ 1 ], offset: a[ 2 ] ?? 0, size: a[ 3 ] ?? a[ 1 ].size - ( a[ 2 ] ?? 0 ) }; break;
			case 'setIndexBuffer': s.index = ! a[ 0 ] ? { missing: true } : { buffer: a[ 0 ], format: a[ 1 ], offset: a[ 2 ] ?? 0, size: a[ 3 ] ?? a[ 0 ].size - ( a[ 2 ] ?? 0 ) }; break;
			case 'setViewport': s.viewport = a.join(); break;
			case 'setScissorRect': s.scissor = a.join(); break;
			case 'setBlendConstant': s.blend = Symbol.iterator in Object( a[ 0 ] ) ? Array.from( a[ 0 ] ).join() : [ a[ 0 ].r, a[ 0 ].g, a[ 0 ].b, a[ 0 ].a ].join(); break;
			case 'setStencilReference': s.stencil = a[ 0 ]; break;
			case 'beginOcclusionQuery': s.query = a[ 0 ]; break;
			case 'endOcclusionQuery': s.query = null; break;
			case 'draw': draw( s, pass, false, a[ 0 ], a[ 1 ] ?? 1, a[ 2 ] ?? 0, 0, a[ 3 ] ?? 0 ); break;
			case 'drawIndexed': draw( s, pass, true, a[ 0 ], a[ 1 ] ?? 1, a[ 2 ] ?? 0, a[ 3 ] ?? 0, a[ 4 ] ?? 0 ); break;
			case 'drawIndirect': indirect( s, pass, false, a[ 0 ], a[ 1 ] ); break;
			case 'drawIndexedIndirect': indirect( s, pass, true, a[ 0 ], a[ 1 ] ); break;
			case 'executeBundles': for ( const b of a[ 0 ] ) { fresh( s ); s.bundle = true; play( of( b ), s, pass ); } s.bundle = false; fresh( s ); break;

		}

	};

	const RUN = d => d.free; // the draws of a pass in an order that two trees share although theirs differs
	const settled = draws => { const out = []; for ( let i = 0; i < draws.length; ) { let j = i; while ( j < draws.length && RUN( draws[ j ] ) ) j ++; if ( j === i ) out.push( draws[ i ++ ].key ); else { out.push( ...draws.slice( i, j ).map( d => d.key ).sort() ); i = j; } } return out; };

	const renderPass = ( { desc, cmds } ) => {

		const ds = desc.depth, all = [ ...desc.colors.filter( Boolean ), ...( ds ? [ ds ] : [] ) ], first = all[ 0 ]?.V, W = first ? Math.max( 1, first.T.size[ 0 ] >> first.mip ) : 0, H = first ? Math.max( 1, first.T.size[ 1 ] >> first.mip ) : 0;
		const into = V => `${named( V.T )}( ${V.T.size.join( 'x' )} ${V.T.format} ${V.T.samples} ) ${V.how}`, pass = { kind: 'pass', where: '', draws: [], problems: [], written: new Set(), refused: all.some( a => a.V.T.gone || a.R?.T.gone ) };
		pass.where = desc.colors.map( a => a ? `${into( a.V )} ${a.how}${a.R ? ' resolved to ' + into( a.R ) : ''}` : 'none' ).concat( ds ? [ `depth ${into( ds.V )} ${ds.how}` ] : [] ).join( '; ' ) + ( desc.queries ? '; queries' : '' );
		const s = { viewport: [ 0, 0, W, H, 0, 1 ].join(), scissor: [ 0, 0, W, H ].join(), blend: '0,0,0,0', stencil: 0, query: null, refused: false, bundle: false }; fresh( s );
		play( cmds, s, pass ); stats.passes ++;
		if ( desc.queries ) taint( desc.queries, 'pass' );
		const drew = hashText( settled( pass.draws ).join( '\n' ) );
		for ( const e of pass.written ) taint( e.buffer, drew + e.at ); // storage that fragments write
		all.forEach( ( a, k ) => { for ( const V of [ a.V, a.R ] ) if ( V ) for ( let l = V.layer; l < V.layer + V.layers; l ++ ) if ( ! a.readOnly ) fill( V.T, V.mip, l, `pass ${k} ${a.how} ${drew}`, ! a.loads || V === a.R ); } );
		log.push( pass );

	};

	const taint = ( b, by ) => { const B = buffer( b ); B.taint = hashText( B.taint + by ); B.version = ++ clock; B.cache.clear(); };

	const computePass = ( { cmds } ) => {

		let P = null; const groups = [];
		for ( const [ m, a ] of cmds ) if ( m === 'setPipeline' ) P = of( a[ 0 ] ); else if ( m === 'setBindGroup' ) groups[ a[ 0 ] ] = a[ 1 ]; else if ( m.startsWith( 'dispatch' ) ) {

			const d = { shader: P.shader, values: [], others: [], problems: [] }, s = { groups, refused: false };
			for ( const r of P.list ) if ( r.kind === 'uniform' ) valuesOf( s, r, d ); else otherOf( s, r, d );
			const size = m === 'dispatchWorkgroups' ? a.join() : 'indirect ' + bytesOf( buffer( a[ 0 ] ), a[ 1 ], 12 );
			d.key = [ d.shader, size, ...d.values.map( v => v.hash ), ...d.others ].join( ' | ' ); const by = hashText( d.key );
			for ( const r of P.list ) if ( r.written ) { const e = bound( s, r ); if ( e?.B ) taint( e.buffer, by + r.name ); else if ( e?.V ) for ( let l = e.V.layer; l < e.V.layer + e.V.layers; l ++ ) fill( e.V.T, e.V.mip, l, by + r.name, false ); }
			log.push( { kind: 'dispatch', where: 'dispatch ' + size, draws: [ { ...d, state: '', geometry: '', instances: size, view: '', extra: '', free: false, refused: s.refused, how: '' } ], problems: [], refused: false } );

		}

	};

	const act = ( [ m, a ] ) => {

		if ( m === 'pass' ) return renderPass( a ); if ( m === 'cpass' ) return computePass( a );
		if ( m === 'copyBufferToBuffer' ) { const c = a.length < 4 && typeof a[ 1 ] === 'object' ? [ a[ 0 ], 0, a[ 1 ], 0, a[ 2 ] ?? a[ 0 ].size ] : a; copyBuffer( ...c ); if ( c[ 2 ].usage & U.MAP_READ ) log.push( { kind: 'event', where: `read back ${c[ 4 ]} bytes ${bytesOf( buffer( c[ 2 ] ), c[ 3 ], c[ 4 ] )}`, draws: [], problems: [] } ); return; }
		if ( m === 'clearBuffer' ) { const B = buffer( a[ 0 ] ); mem( B ).fill( 0, a[ 1 ] ?? 0, a[ 2 ] === undefined ? undefined : ( a[ 1 ] ?? 0 ) + a[ 2 ] ); changed( B, a[ 2 ] === undefined && ! a[ 1 ] ); return; }
		if ( m === 'copyTextureToTexture' ) { const [ src, dst, size ] = a, T = texture( src.texture ), o = origin( src.origin ), mip = src.mipLevel ?? 0, s = extent( size ), whole = covers( T, mip, o, s, s[ 2 ] ), seen = z => ( T.sub.get( mip + '/' + ( T.dim === '3d' ? 0 : o[ 2 ] + z ) ) ?? '-' ) + ( whole ? '' : 'part' + o + '+' + s ); intoTexture( dst, size, seen, true ); log.push( { kind: 'event', where: `copy ${s} of ${named( T )}/${mip}/${o} to ${named( texture( dst.texture ) )}/${dst.mipLevel ?? 0}/${origin( dst.origin )}`, draws: [], problems: [] } ); return; }
		if ( m === 'copyTextureToBuffer' ) { const T = texture( a[ 0 ].texture ), k = ( a[ 0 ].mipLevel ?? 0 ) + '/' + origin( a[ 0 ].origin )[ 2 ]; taint( a[ 1 ].buffer, T.sub.get( k ) + plain( { ...a[ 0 ], texture: 0 } ) + extent( a[ 2 ] ) ); log.push( { kind: 'event', where: `read back ${named( T )}/${k} ${extent( a[ 2 ] )}`, draws: [], problems: [] } ); return; }
		if ( m === 'copyBufferToTexture' ) { const B = buffer( a[ 0 ].buffer ), h = bytesOf( B, a[ 0 ].offset ?? 0, B.size - ( a[ 0 ].offset ?? 0 ) ); intoTexture( a[ 1 ], a[ 2 ], z => h + z + a[ 0 ].bytesPerRow, true ); return; }
		if ( m === 'resolveQuerySet' ) { taint( a[ 3 ], 'queries' + a[ 1 ] + ',' + a[ 2 ] ); log.push( { kind: 'event', where: `queries ${a[ 1 ]} ${a[ 2 ]}`, draws: [], problems: [] } ); }

	};

	// ---- the calls. Descriptors are read at once: three uses the same objects again

	const attachment = ( a, depth ) => { const V = view( a.view ), loads = depth ? a.depthLoadOp === 'load' || a.stencilLoadOp === 'load' : a.loadOp === 'load'; return { V, R: a.resolveTarget ? view( a.resolveTarget ) : null, loads, readOnly: depth && a.depthReadOnly === true, how: depth ? [ a.depthLoadOp, a.depthLoadOp === 'clear' ? a.depthClearValue : '', a.depthStoreOp, a.depthReadOnly ? 'read only' : '', a.stencilLoadOp ?? '', a.stencilLoadOp === 'clear' ? a.stencilClearValue ?? 0 : '', a.stencilStoreOp ?? '' ].filter( x => x !== '' ).join( ' ' ) : [ a.loadOp, a.loadOp === 'clear' ? plain( a.clearValue ?? { r: 0, g: 0, b: 0, a: 0 } ) : '', a.storeOp ].filter( x => x !== '' ).join( ' ' ) }; };

	const keep = v => v === null || typeof v !== 'object' || info.has( v ) || ArrayBuffer.isView( v ) ? v : Symbol.iterator in v ? Array.from( v, keep ) : Object.fromEntries( Object.entries( v ).map( ( [ k, x ] ) => [ k, keep( x ) ] ) );

	function seen( o, m, a, r ) {

		switch ( m ) {

			case 'createBuffer': { const B = buffer( r ); if ( a[ 0 ].mappedAtCreation ) B.mapped = true; return; }
			case 'unmap': { const B = buffer( o ); if ( B.mapped ) { B.mapped = false; if ( o.mapped ) { mem( B ).set( new Uint8Array( o.mapped ) ); changed( B, true ); } } return; }
			case 'destroy': if ( of( o ) ) of( o ).gone = true; else if ( o.size !== undefined && o.usage !== undefined ) buffer( o ).gone = true; else if ( o.format !== undefined ) texture( o ).gone = true; return;
			case 'writeBuffer': { const [ b, at, d, from = 0, n ] = a, e = ArrayBuffer.isView( d ) ? d.BYTES_PER_ELEMENT ?? 1 : 1; write( b, at, raw( d ).subarray( from * e, n === undefined ? undefined : ( from + n ) * e ) ); return; }
			case 'createTexture': texture( r ); return;
			case 'createView': { const T = texture( o ), d = a[ 0 ] ?? {}, mip = d.baseMipLevel ?? 0, mips = d.mipLevelCount ?? T.mips - mip, layer = d.baseArrayLayer ?? 0, dim = d.dimension ?? ( T.dim === '2d' ? ( layersOf( T ) > 1 ? '2d-array' : '2d' ) : T.dim ), layers = T.dim === '3d' ? 1 : d.arrayLayerCount ?? ( dim === '2d' ? 1 : dim === 'cube' ? 6 : layersOf( T ) - layer ); put( r, { T, mip, mips, layer, layers, how: [ dim, d.format ?? T.format, d.aspect ?? 'all', d.swizzle ?? 'rgba', `levels ${mip}+${mips} layers ${layer}+${layers}` ].join( ' ' ), version: - 1, text: '' } ); return; }
			case 'createSampler': put( r, { text: 'sampler ' + plain( a[ 0 ] ?? {}, [ 'label' ] ) } ); return;
			case 'createShaderModule': put( r, { code: a[ 0 ].code } ); return;
			case 'createBindGroup': put( r, new Map( Array.from( a[ 0 ].entries, ( { binding, resource: x } ) => { const b = x.buffer && x.buffer.usage !== undefined ? x : x.usage !== undefined && x.size !== undefined && x.format === undefined ? { buffer: x } : null; if ( b ) { const B = buffer( b.buffer ), at = b.offset ?? 0, size = b.size ?? B.size - at; if ( at % 256 || at + size > B.size ) error( `bind group ${at}+${size} of ${B.size}` ); return [ binding, { B, buffer: b.buffer, at, size } ]; } const y = of( x ); return [ binding, y?.T ? { V: y } : y?.text ? y : { text: 'unknown' } ]; } ) ) ); return;
			case 'createRenderPipeline': if ( ! of( r ) ) put( r, pipeline( a[ 0 ] ) ); return;
			case 'createComputePipeline': if ( ! of( r ) ) { const c = shaderOf( a[ 0 ].compute ); put( r, { kind: 'compute', list: resources( c ), shader: number( c.code + '\u0000' + c.entry + plain( c.constants ?? {} ) ) } ); } return;
			case 'createCommandEncoder': case 'createRenderBundleEncoder': put( r, [] ); return;
			case 'beginRenderPass': { const d = a[ 0 ], x = { desc: { colors: Array.from( d.colorAttachments, c => c ? attachment( c, false ) : null ), depth: d.depthStencilAttachment ? attachment( d.depthStencilAttachment, true ) : null, queries: d.occlusionQuerySet ?? null }, cmds: [] }; put( r, x.cmds ); of( o ).push( [ 'pass', x ] ); return; }
			case 'beginComputePass': { const x = { cmds: [] }; put( r, x.cmds ); of( o ).push( [ 'cpass', x ] ); return; }
			case 'finish': put( r, of( o ) ); return;
			case 'writeTexture': { const [ dst, d, l, size ] = a, u = raw( d ), row = ( l.rowsPerImage ?? 0 ) * ( l.bytesPerRow ?? 0 ), many = extent( size )[ 2 ]; intoTexture( dst, size, z => many > 1 && row > 0 && texture( dst.texture ).dim !== '3d' ? hash( u, ( l.offset ?? 0 ) + z * row, Math.min( row, u.length - ( l.offset ?? 0 ) - z * row ) ) : hash( u, l.offset ?? 0 ) + ( many > 1 ? 'z' + z : '' ) + ( l.bytesPerRow ?? '' ), true ); return; }
			case 'copyExternalImageToTexture': { const i = a[ 0 ].source, k = of( i ) ?? put( i, { image: ++ images } ); intoTexture( a[ 1 ], a[ 2 ], z => `image ${k.image} ${i.width}x${i.height} ${plain( { ...a[ 0 ], source: 0 } )} ${a[ 1 ].colorSpace} ${a[ 1 ].premultipliedAlpha} ${z}`, true ); return; }
			case 'submit': for ( const c of a[ 0 ] ) for ( const x of of( c ) ) act( x ); return;

		}

		const cmds = of( o ); if ( Array.isArray( cmds ) ) cmds.push( [ m, m.startsWith( 'copy' ) || m === 'executeBundles' || m === 'setBlendConstant' ? a.map( keep ) : a ] );

	}

	return { seen, declare, stats };

}
