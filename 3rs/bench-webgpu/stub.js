// A WebGPU device that draws nothing. Every call three makes returns at once, so render() on it is the page's own
// JavaScript and nothing else: no Dawn, no wire, no driver, no validation (a wrong call goes unnoticed).
//   mode 'noop'    methods are empty
//   mode 'record'  every call is appended to `log` as one line of text: the counterpart of the GL stream (compare.mjs).
//                  Objects are named by kind and order of creation; data is hashed at the moment of the call.
//   mode 'resolve' as 'record', but for uniform buffers what counts is what the draws read: they have no name, and creating, writing and
//                  destroying them is not logged. Instead each submit is followed by one line per draw or dispatch in it, bundles included,
//                  with a hash of the uniform bytes its bind groups show at that moment (all writes of the queue before the submit are
//                  in). Everything else is logged as before, so two trees that lay out their uniform buffers differently
//                  must still give the same log. What WebGPU would refuse is an ERROR line: a destroyed buffer in a submit, an
//                  offset off the 256 grid, a range outside its buffer. An encoder labelled 'uniformCopies' may only copy between uniform
//                  buffers; it is carried out at its submit and not logged either.
//   mode 'draws'   nothing is logged here: `watch( object, method, arguments, result )` is told of every call ( 3rs/test/webgpu-draws )
const LIMITS = { maxTextureDimension1D: 8192, maxTextureDimension2D: 8192, maxTextureDimension3D: 2048, maxTextureArrayLayers: 256, maxBindGroups: 4,
	maxBindingsPerBindGroup: 1000, maxSampledTexturesPerShaderStage: 16, maxSamplersPerShaderStage: 16, maxStorageBuffersPerShaderStage: 10,
	maxStorageTexturesPerShaderStage: 4, maxUniformBuffersPerShaderStage: 12, maxUniformBufferBindingSize: 65536, maxStorageBufferBindingSize: 134217728,
	minUniformBufferOffsetAlignment: 256, minStorageBufferOffsetAlignment: 256, maxVertexBuffers: 8, maxBufferSize: 268435456, maxVertexAttributes: 16,
	maxVertexBufferArrayStride: 2048, maxInterStageShaderVariables: 16, maxColorAttachments: 8, maxColorAttachmentBytesPerSample: 32,
	maxComputeWorkgroupStorageSize: 16384, maxComputeInvocationsPerWorkgroup: 256, maxComputeWorkgroupSizeX: 256, maxComputeWorkgroupSizeY: 256,
	maxComputeWorkgroupSizeZ: 64, maxComputeWorkgroupsPerDimension: 65535 };

export function makeStub( mode = 'noop', watch = null ) {

	const res = mode === 'resolve', rec = mode === 'record' || res, log = [], counts = {}, ids = new Map(), next = {};
	const name = ( o, kind ) => { const k = next[ kind ] = ( next[ kind ] || 0 ) + 1; ids.set( o, kind + k ); return o; };

	const hash = ( buf, off, len ) => { const u = new Uint8Array( buf, off, len ); let h = 2166136261; for ( let i = 0; i < u.length; i ++ ) h = Math.imul( h ^ u[ i ], 16777619 ); return ( h >>> 0 ).toString( 16 ); };
	const show = v => {

		if ( v === null || typeof v !== 'object' ) return typeof v === 'string' && v.length > 200 ? 'text' + v.length + ':' + hash( new TextEncoder().encode( v ).buffer ) : String( v );
		if ( ids.has( v ) ) return ids.get( v );
		if ( res && v.buffer !== undefined && v.buffer.usage !== undefined && ( v.buffer.usage & 0x40 ) !== 0 ) return 'uniform' + ( v.size ?? v.buffer.size );
		if ( ArrayBuffer.isView( v ) ) return v.constructor.name + v.length + ':' + hash( v.buffer, v.byteOffset, v.byteLength );
		if ( v instanceof ArrayBuffer ) return 'AB' + v.byteLength + ':' + hash( v );
		if ( Array.isArray( v ) || ( v[ Symbol.iterator ] !== undefined ) ) return '[' + Array.from( v, show ).join() + ']';
		return '{' + Object.keys( v ).filter( k => v[ k ] !== undefined ).map( k => k + ':' + show( v[ k ] ) ).join() + '}';

	};

	// ---- mode 'resolve'

	const UNIFORM = 0x40, bytes = new WeakMap(), gone = new WeakSet(), ranges = new WeakMap(), state = new WeakMap(); // state: pass or encoder -> its draws and what is set now
	const of = o => { let s = state.get( o ); if ( s === undefined ) state.set( o, s = { draws: [], sets: [] } ); return s; };
	const copies = new WeakMap(); // encoder or command buffer of uniform copies -> the copies
	const room = b => { let x = bytes.get( b ); if ( x === undefined ) bytes.set( b, x = new Uint8Array( b.size ) ); return x; };
	const raw = d => ArrayBuffer.isView( d ) ? new Uint8Array( d.buffer, d.byteOffset, d.byteLength ) : new Uint8Array( d );

	// true: a call about a uniform buffer, not logged
	const resolve = ( o, m, a ) => {

		if ( m === 'createBuffer' ) return ( a[ 0 ].usage & UNIFORM ) !== 0;
		if ( m === 'createCommandEncoder' ) return a[ 0 ]?.label === 'uniformCopies';
		if ( copies.has( o ) ) { if ( m === 'copyBufferToBuffer' ) copies.get( o ).push( a ); else if ( m !== 'finish' ) log.push( 'ERROR ' + m + ' among the uniform copies' ); return true; }
		if ( m === 'submit' && copies.has( a[ 0 ][ 0 ] ) ) {

			for ( const [ from, f, to, t, n ] of copies.get( a[ 0 ][ 0 ] ) ) {

				if ( gone.has( from ) || gone.has( to ) || ! ( from.usage & 4 ) || ! ( to.usage & 8 ) || f + n > from.size || t + n > to.size || f % 4 || t % 4 || n % 4 ) log.push( 'ERROR copy ' + f + ' ' + t + ' ' + n );
				else room( to ).set( room( from ).subarray( f, f + n ), t );

			}

			return true;

		}

		if ( m === 'destroy' && ( o.usage & UNIFORM ) ) { gone.add( o ); return true; }
		if ( m !== 'writeBuffer' ) return false;
		const [ b, at, d, from = 0, n ] = a; if ( ( b.usage & UNIFORM ) === 0 ) return false;
		const e = ArrayBuffer.isView( d ) ? d.BYTES_PER_ELEMENT : 1, src = raw( d ).subarray( from * e, n === undefined ? undefined : ( from + n ) * e );
		if ( at % 4 || src.length % 4 || at + src.length > b.size || gone.has( b ) ) log.push( 'ERROR writeBuffer ' + at + '+' + src.length + ' of ' + b.size + ( gone.has( b ) ? ' destroyed' : '' ) );
		else room( b ).set( src, at );
		counts.uniformWrites = ( counts.uniformWrites || 0 ) + 1; counts.uniformBytes = ( counts.uniformBytes || 0 ) + src.length;
		return true;

	};

	const resolved = ( o, m, a, r ) => {

		if ( m === 'createBindGroup' ) ranges.set( r, Array.from( a[ 0 ].entries ).filter( e => e.resource.buffer && ( e.resource.buffer.usage & UNIFORM ) ).map( ( { resource: { buffer, offset = 0, size = buffer.size - offset } } ) => { if ( offset % 256 || offset + size > buffer.size ) log.push( 'ERROR bind group ' + offset + '+' + size + ' of ' + buffer.size ); return [ buffer, offset, size ]; } ) );
		else if ( m === 'setBindGroup' ) of( o ).sets[ a[ 0 ] ] = a[ 1 ];
		else if ( m.startsWith( 'draw' ) || m.startsWith( 'dispatch' ) ) of( o ).draws.push( of( o ).sets.slice() );
		else if ( m === 'beginRenderPass' || m === 'beginComputePass' ) of( o ).draws.push( of( r ) );
		else if ( m === 'executeBundles' ) { for ( const b of a[ 0 ] ) of( o ).draws.push( of( b ) ); of( o ).sets = []; }
		else if ( m === 'finish' ) state.set( r, of( o ) );
		else if ( m === 'submit' ) {

			let n = 0;
			const walk = s => { for ( const d of s.draws ) { if ( ! Array.isArray( d ) ) { walk( d ); continue; }
				let line = '  reads ' + n ++; for ( const g of d ) if ( g ) for ( const [ b, at, size ] of ranges.get( g ) ) { if ( gone.has( b ) ) line = 'ERROR destroyed uniform buffer in a submit;' + line; line += ' ' + ( bytes.has( b ) ? hash( bytes.get( b ).buffer, at, size ) : 'zero' + hash( new ArrayBuffer( size ) ) ); }
				log.push( line.replace( /zero/g, '' ) ); } };
			for ( const c of a[ 0 ] ) walk( of( c ) );

		}

	};

	// methods as own prototype functions of small classes, so the call sites stay as monomorphic as with the real API
	const cls = ( kind, methods, base = Object ) => {

		const C = class extends base {};
		for ( const m in methods ) {

			const f = methods[ m ];
			C.prototype[ m ] = watch !== null ? function ( ...a ) { const r = f.apply( this, a ); watch( this, m, a, r ); return r; } : ! rec ? f : function ( ...a ) {

				if ( res && resolve( this, m, a ) ) { const r = f.apply( this, a ); if ( m === 'createBuffer' ) { ids.set( r, 'uniform' + r.size ); next.buf --; } else if ( m === 'createCommandEncoder' ) { copies.set( r, [] ); next.enc --; } else if ( m === 'finish' ) { copies.set( r, copies.get( this ) ); next.cmdbuf --; } return r; }

				let line = ids.get( this ) + '.' + m + '(' + ( m === 'writeBuffer' ? writeArgs( a ) : a.map( show ).join() ) + ')';
				const r = f.apply( this, a );
				if ( r !== undefined && ids.has( r ) ) line += '=' + ids.get( r );
				log.push( line ); counts[ m ] = ( counts[ m ] || 0 ) + 1;
				if ( res ) resolved( this, m, a, r );
				return r;

			};

		}

		return () => { const o = new C(); if ( rec ) name( o, kind ); return o; };

	};

	// what reaches the GPU: buffer, offset and the bytes, however the source view was cut
	const writeArgs = ( [ b, bo, d, o = 0, n ] ) => {

		const view = ArrayBuffer.isView( d ), e = view ? ( d.BYTES_PER_ELEMENT || 1 ) : 1, base = view ? d.byteOffset : 0, all = d.byteLength;
		const len = n === undefined ? all - o * e : n * e;
		return ids.get( b ) + ',' + bo + ',' + len + ':' + hash( view ? d.buffer : d, base + o * e, len );

	};

	const no = () => {}, none = Object.fromEntries.bind( Object ), set = l => none( l.split( ' ' ).map( k => [ k, function () {} ] ) );
	const drawing = 'setPipeline setBindGroup setVertexBuffer setIndexBuffer draw drawIndexed drawIndirect drawIndexedIndirect pushDebugGroup popDebugGroup insertDebugMarker';
	const bundle = cls( 'bundle', {} ), command = cls( 'cmdbuf', {} ), view = cls( 'view', {} );
	const BundleEncoder = cls( 'bundleEnc', { ...set( drawing ), finish: () => bundle() } );
	const pass = cls( 'pass', { ...set( drawing + ' setViewport setScissorRect setBlendConstant setStencilReference executeBundles beginOcclusionQuery endOcclusionQuery end' ) } );
	const cpass = cls( 'cpass', set( 'setPipeline setBindGroup dispatchWorkgroups dispatchWorkgroupsIndirect end' ) );
	const encoder = cls( 'enc', { beginRenderPass: () => pass(), beginComputePass: () => cpass(), finish: () => command(), ...set( 'copyBufferToBuffer copyTextureToTexture copyBufferToTexture copyTextureToBuffer resolveQuerySet clearBuffer' ) } );
	const buffer = cls( 'buf', { destroy: no, unmap: no, getMappedRange() { return this.mapped || ( this.mapped = new ArrayBuffer( this.size ) ); }, mapAsync: async () => {} } );
	const texture = cls( 'tex', { createView: () => view(), destroy: no } );
	const plain = k => cls( k, {} );
	const layout = plain( 'bgl' ), pl = plain( 'pl' ), bg = plain( 'bg' ), sampler = plain( 'smp' ), module = cls( 'mod', { getCompilationInfo: async () => ( { messages: [] } ) } );
	const pipe = cls( 'rp', { getBindGroupLayout: () => layout() } ), qs = cls( 'qs', { destroy: no } );
	const queue = cls( 'queue', set( 'writeBuffer submit writeTexture copyExternalImageToTexture' ) )();
	queue.onSubmittedWorkDone = async () => {};
	const dev = cls( 'dev', {
		createBuffer( d ) { const b = buffer(); b.size = d.size; b.usage = d.usage; return b; },
		createTexture( d ) { const t = texture(), s = d.size; t.width = s.width ?? s[ 0 ]; t.height = s.height ?? s[ 1 ] ?? 1; t.depthOrArrayLayers = s.depthOrArrayLayers ?? s[ 2 ] ?? 1; t.format = d.format; t.mipLevelCount = d.mipLevelCount || 1; t.sampleCount = d.sampleCount || 1; t.usage = d.usage; t.dimension = d.dimension || '2d'; return t; },
		createBindGroupLayout: () => layout(), createPipelineLayout: () => pl(), createBindGroup: () => bg(), createSampler: () => sampler(), createShaderModule: () => module(),
		createRenderPipeline: () => pipe(), createComputePipeline: () => pipe(), createCommandEncoder: () => encoder(), createRenderBundleEncoder: () => BundleEncoder(), createQuerySet: () => qs(),
		pushErrorScope: no, destroy: no } )();
	dev.createRenderPipelineAsync = async d => dev.createRenderPipeline( d ); dev.createComputePipelineAsync = async d => dev.createComputePipeline( d );
	dev.popErrorScope = async () => null;
	dev.features = new Set( [ 'core-features-and-limits' ] ); dev.limits = LIMITS; dev.lost = new Promise( () => {} ); dev.queue = queue;
	dev.addEventListener = dev.removeEventListener = no;
	globalThis.GPURenderBundleEncoder = BundleEncoder().constructor; // three asks `currentPass instanceof GPURenderBundleEncoder`

	let cur = null;
	const context = { configure: no, unconfigure: no, getCurrentTexture() { return cur || ( cur = dev.createTexture( { size: [ this.canvas.width, this.canvas.height ], format: 'bgra8unorm' } ) ); }, canvas: null };
	return { device: dev, context, log, counts };

}
