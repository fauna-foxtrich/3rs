// A WebGPU device that draws nothing. Every call three makes returns at once, so render() on it is the page's own
// JavaScript and nothing else: no Dawn, no wire, no driver, no validation (a wrong call goes unnoticed).
//   mode 'noop'    methods are empty
//   mode 'record'  every call is appended to `log` as one line of text: the counterpart of the GL stream (compare.mjs).
//                  Objects are named by kind and order of creation; data is hashed at the moment of the call.
const LIMITS = { maxTextureDimension1D: 8192, maxTextureDimension2D: 8192, maxTextureDimension3D: 2048, maxTextureArrayLayers: 256, maxBindGroups: 4,
	maxBindingsPerBindGroup: 1000, maxSampledTexturesPerShaderStage: 16, maxSamplersPerShaderStage: 16, maxStorageBuffersPerShaderStage: 10,
	maxStorageTexturesPerShaderStage: 4, maxUniformBuffersPerShaderStage: 12, maxUniformBufferBindingSize: 65536, maxStorageBufferBindingSize: 134217728,
	minUniformBufferOffsetAlignment: 256, minStorageBufferOffsetAlignment: 256, maxVertexBuffers: 8, maxBufferSize: 268435456, maxVertexAttributes: 16,
	maxVertexBufferArrayStride: 2048, maxInterStageShaderVariables: 16, maxColorAttachments: 8, maxColorAttachmentBytesPerSample: 32,
	maxComputeWorkgroupStorageSize: 16384, maxComputeInvocationsPerWorkgroup: 256, maxComputeWorkgroupSizeX: 256, maxComputeWorkgroupSizeY: 256,
	maxComputeWorkgroupSizeZ: 64, maxComputeWorkgroupsPerDimension: 65535 };

export function makeStub( mode = 'noop' ) {

	const rec = mode === 'record', log = [], counts = {}, ids = new Map(), next = {};
	const name = ( o, kind ) => { const k = next[ kind ] = ( next[ kind ] || 0 ) + 1; ids.set( o, kind + k ); return o; };

	const hash = ( buf, off, len ) => { const u = new Uint8Array( buf, off, len ); let h = 2166136261; for ( let i = 0; i < u.length; i ++ ) h = Math.imul( h ^ u[ i ], 16777619 ); return ( h >>> 0 ).toString( 16 ); };
	const show = v => {

		if ( v === null || typeof v !== 'object' ) return typeof v === 'string' && v.length > 200 ? 'text' + v.length + ':' + hash( new TextEncoder().encode( v ).buffer ) : String( v );
		if ( ids.has( v ) ) return ids.get( v );
		if ( ArrayBuffer.isView( v ) ) return v.constructor.name + v.length + ':' + hash( v.buffer, v.byteOffset, v.byteLength );
		if ( v instanceof ArrayBuffer ) return 'AB' + v.byteLength + ':' + hash( v );
		if ( Array.isArray( v ) || ( v[ Symbol.iterator ] !== undefined ) ) return '[' + Array.from( v, show ).join() + ']';
		return '{' + Object.keys( v ).filter( k => v[ k ] !== undefined ).map( k => k + ':' + show( v[ k ] ) ).join() + '}';

	};

	// methods as own prototype functions of small classes, so the call sites stay as monomorphic as with the real API
	const cls = ( kind, methods, base = Object ) => {

		const C = class extends base {};
		for ( const m in methods ) {

			const f = methods[ m ];
			C.prototype[ m ] = ! rec ? f : function ( ...a ) {

				let line = ids.get( this ) + '.' + m + '(' + ( m === 'writeBuffer' ? writeArgs( a ) : a.map( show ).join() ) + ')';
				const r = f.apply( this, a );
				if ( r !== undefined && ids.has( r ) ) line += '=' + ids.get( r );
				log.push( line ); counts[ m ] = ( counts[ m ] || 0 ) + 1;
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
