// A batch written by hand, without three: seven objects of two shapes drawn singly ( a uniform block, a vertex and an index buffer each ), and the same seven by
// three instanced calls in a render bundle, from storage buffers: matrices packed, materials in a table of their own, a list that says which
// object an instance is, both shapes in one vertex buffer. For check.mjs on the stub and gpu.html on a device. Two frames; the second one moves, recolours and reshapes.
//   mini( device, { target, depth: views, many, broken, declare, after( frame ) } )
export const MINI_BREAKS = [ 'index', 'missing', 'twice', 'staleMatrix', 'staleValue', 'swapTransparent', 'winding', 'staleBundle' ];

const CAMERA = 'struct Camera { viewProjection : mat4x4<f32>, light : vec3<f32> };\n@group( 0 ) @binding( 0 ) var<uniform> camera : Camera;\n';
export const ONE = {
	vertex: `${CAMERA}
struct Object { world : mat4x4<f32>, normal : mat3x3<f32>, color : vec4<f32>, glow : f32 };
@group( 1 ) @binding( 0 ) var<uniform> object : Object;
struct Out { @location( 0 ) normal : vec3<f32>, @builtin( position ) position : vec4<f32> };
@vertex fn main( @location( 0 ) position : vec3<f32>, @location( 1 ) normal : vec3<f32> ) -> Out {
	var out : Out;
	out.normal = object.normal * normal;
	out.position = camera.viewProjection * ( object.world * vec4<f32>( position, 1.0 ) );
	return out;
}`,
	fragment: `${CAMERA}
struct Object { world : mat4x4<f32>, normal : mat3x3<f32>, color : vec4<f32>, glow : f32 };
@group( 1 ) @binding( 0 ) var<uniform> object : Object;
@fragment fn main( @location( 0 ) normal : vec3<f32> ) -> @location( 0 ) vec4<f32> {
	let shade = max( dot( normalize( normal ), camera.light ), 0.2 );
	return vec4<f32>( object.color.rgb * shade + vec3<f32>( object.glow ), object.color.a );
}` };

const ITEM = `struct Item { x : vec3<f32>, material : u32, y : vec3<f32>, z : vec3<f32>, at : vec3<f32>, normal : mat3x3<f32> };\n`;
export const MANY = {
	vertex: `${CAMERA}${ITEM}
@group( 1 ) @binding( 0 ) var<storage, read> items : array<Item>;
@group( 1 ) @binding( 1 ) var<storage, read> list : array<u32>;
struct Out { @location( 0 ) normal : vec3<f32>, @location( 1 ) @interpolate( flat, either ) material : u32, @builtin( position ) position : vec4<f32> };
@vertex fn main( @builtin( instance_index ) instance : u32, @location( 0 ) position : vec3<f32>, @location( 1 ) normal : vec3<f32> ) -> Out {
	let item = list[ instance ]; // which object this is
	var out : Out;
	out.material = items[ item ].material;
	out.normal = items[ item ].normal * normal;
	out.position = camera.viewProjection * ( mat4x4<f32>( vec4<f32>( items[ item ].x, 0.0 ), vec4<f32>( items[ item ].y, 0.0 ), vec4<f32>( items[ item ].z, 0.0 ), vec4<f32>( items[ item ].at, 1.0 ) ) * vec4<f32>( position, 1.0 ) );
	return out;
}`,
	fragment: `${CAMERA}
struct Material { color : vec4<f32>, glow : f32 };
@group( 1 ) @binding( 2 ) var<storage, read> materials : array<Material>;
@fragment fn main( @location( 0 ) normal : vec3<f32>, @location( 1 ) @interpolate( flat, either ) material : u32 ) -> @location( 0 ) vec4<f32> {
	let shade = max( dot( normalize( normal ), camera.light ), 0.2 );
	return vec4<f32>( materials[ material ].color.rgb * shade + vec3<f32>( materials[ material ].glow ), materials[ material ].color.a );
}` };

// what the renderer has to say of the pipeline for many: for which shader it stands, and where in its own text the values of the uniforms are
export const DECLARATION = { ...ONE, reads: {
	vertex: { 'object.world': 'mat4x4<f32>( vec4<f32>( items[ item ].x, 0.0 ), vec4<f32>( items[ item ].y, 0.0 ), vec4<f32>( items[ item ].z, 0.0 ), vec4<f32>( items[ item ].at, 1.0 ) )', 'object.normal': 'items[ item ].normal' },
	fragment: { 'object.color': 'materials[ material ].color', 'object.glow': 'materials[ material ].glow' } } };

const box = h => { const p = [], index = []; for ( let a = 0; a < 3; a ++ ) for ( const s of [ 1, - 1 ] ) { const n = [ 0, 0, 0 ]; n[ a ] = s; const k = p.length / 6; for ( const [ u, v ] of [ [ - 1, - 1 ], [ 1, - 1 ], [ 1, 1 ], [ - 1, 1 ] ] ) { const c = [ 0, 0, 0 ]; c[ a ] = s * 0.5; c[ ( a + 1 ) % 3 ] = u * 0.5; c[ ( a + 2 ) % 3 ] = v * s * 0.5; c[ 1 ] *= h; p.push( ...c, ...n ); } index.push( k, k + 1, k + 2, k, k + 2, k + 3 ); } return { vertices: new Float32Array( p ), index: new Uint16Array( index ) }; };
const wedge = { vertices: new Float32Array( [ [ 0, 0.7, 0 ], [ - 0.6, - 0.5, 0.4 ], [ 0.6, - 0.5, 0.4 ], [ 0, - 0.5, - 0.6 ] ].flatMap( p => [ ...p, ...p ] ) ), index: new Uint16Array( [ 0, 1, 2, 0, 2, 3, 0, 3, 1, 1, 3, 2, 0, 0 ] ).subarray( 0, 12 ) };

export async function mini( device, { target, depth, many = false, broken = null, declare = null, after = () => {} } ) {

	const make = ( data, usage ) => { const b = device.createBuffer( { size: Math.ceil( data.byteLength / 4 ) * 4, usage: usage | 8 } ); device.queue.writeBuffer( b, 0, data ); return b; };
	const text = many ? MANY : ONE, modules = [ text.vertex, text.fragment ].map( code => device.createShaderModule( { code } ) );
	const layouts = [ [ 'uniform' ], many ? [ 'read-only-storage', 'read-only-storage', 'read-only-storage' ] : [ 'uniform' ] ].map( l => device.createBindGroupLayout( { entries: l.map( ( type, binding ) => ( { binding, visibility: 3, buffer: { type } } ) ) } ) );
	const pipe = ( glass, mirrored ) => { const p = device.createRenderPipeline( { layout: device.createPipelineLayout( { bindGroupLayouts: layouts } ), vertex: { module: modules[ 0 ], entryPoint: 'main', buffers: [ { arrayStride: 24, attributes: [ { shaderLocation: 0, offset: 0, format: 'float32x3' }, { shaderLocation: 1, offset: 12, format: 'float32x3' } ] } ] }, primitive: { topology: 'triangle-list', cullMode: 'back', frontFace: mirrored ? 'cw' : 'ccw' }, depthStencil: { format: 'depth24plus', depthWriteEnabled: ! glass, depthCompare: 'less-equal' }, fragment: { module: modules[ 1 ], entryPoint: 'main', targets: [ { format: 'rgba8unorm', blend: glass ? { color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } } : undefined } ] } } ); if ( many ) declare?.( p, DECLARATION ); return p; };
	const solid = pipe( false, false ), mirror = pipe( false, true ), glass = pipe( true, false );
	// object: shape, x, y, z, scale x, colour. In stock's order: the solid ones, a mirrored one among them, then the glass from back to front
	const objects = [ [ 0, - 1.6, 0.8, 0, 1, [ 1, 0.2, 0.2, 1 ] ], [ 0, 0, 0.8, 0, 1, [ 0.2, 1, 0.2, 1 ] ], [ 0, 1.6, 0.8, 0, 1, [ 0.2, 0.2, 1, 1 ] ], [ 1, - 1, - 0.6, 0, 1.2, [ 1, 1, 0.2, 1 ] ], [ 1, 1, - 0.6, 0, - 1.2, [ 0.2, 1, 1, 1 ] ], [ 0, - 0.2, 0, 0.9, 1, [ 1, 0, 1, 0.5 ] ], [ 0, 0.2, 0.1, 1.2, 1, [ 0, 1, 0, 0.5 ] ] ].map( ( [ shape, x, y, z, sx, color ] ) => ( { shape, x, y, z, sx, color, pipeline: color[ 3 ] < 1 ? glass : sx < 0 ? mirror : solid } ) );
	const camera = device.createBindGroup( { layout: layouts[ 0 ], entries: [ { binding: 0, resource: { buffer: make( new Float32Array( [ 0.4, 0, 0, 0, 0, 0.6, 0, 0, 0.05, 0.08, - 0.2, 0, 0, 0, 0.5, 1, 0.5, 0.6, 0.62, 0 ] ), 64 ) } } ] } );
	const shapes = [ box( 1 ), wedge ], own = shapes.map( s => ( { v: make( s.vertices, 32 ), i: make( s.index, 16 ) } ) );
	let all = null; const merge = () => { const v = new Float32Array( shapes[ 0 ].vertices.length + shapes[ 1 ].vertices.length ), i = new Uint16Array( 48 ); v.set( shapes[ 0 ].vertices ); v.set( shapes[ 1 ].vertices, shapes[ 0 ].vertices.length ); i.set( shapes[ 0 ].index ); i.set( shapes[ 1 ].index, 36 ); all = { v: make( v, 32 ), i: make( i, 16 ) }; };
	const world = o => { const a = o.turn ?? 0.5, c = Math.cos( a ), s = Math.sin( a ); return [ [ c * o.sx, 0, - s * o.sx, 0 ], [ 0, 1, 0, 0 ], [ s, 0, c, 0 ], [ o.x, o.y, o.z, 1 ] ]; }, normal = o => { const w = world( o ); return [ w[ 0 ].map( x => x / o.sx / o.sx ), w[ 1 ], w[ 2 ] ]; };
	const blocks = objects.map( () => { const buffer = device.createBuffer( { size: 160, usage: 64 | 8 } ); return { buffer, group: many ? null : device.createBindGroup( { layout: layouts[ 1 ], entries: [ { binding: 0, resource: { buffer } } ] } ) }; } );
	const items = device.createBuffer( { size: 112 * 7, usage: 128 | 8 } ), materials = device.createBuffer( { size: 32 * 7, usage: 128 | 8 } ), list = device.createBuffer( { size: 4 * 8, usage: 128 | 8 } );
	const group = many && device.createBindGroup( { layout: layouts[ 1 ], entries: [ items, list, materials ].map( ( buffer, binding ) => ( { binding, resource: { buffer } } ) ) } );
	let bundle = null;

	const record = () => {

		const b = device.createRenderBundleEncoder( { colorFormats: [ 'rgba8unorm' ], depthStencilFormat: 'depth24plus' } ); b.setBindGroup( 0, camera ); b.setBindGroup( 1, group ); b.setVertexBuffer( 0, all.v ); b.setIndexBuffer( all.i, 'uint16' );
		const less = broken === 'missing' ? 1 : 0, more = broken === 'twice' ? 1 : 0;
		b.setPipeline( solid ); b.drawIndexed( 36, 3 - less, 0, 0, 0 ); b.drawIndexed( 12, 1, 36, 24, 3 );
		if ( broken !== 'winding' ) b.setPipeline( mirror ); b.drawIndexed( 12, 1, 36, 24, 4 );
		b.setPipeline( glass ); b.drawIndexed( 36, 2 + more, 0, 0, 5 );
		return b.finish();

	};

	for ( let f = 0; f < 2; f ++ ) {

		if ( f === 1 ) { // everything that can change between two frames

			objects[ 1 ].y = 0.3; objects[ 2 ].turn = 1; objects[ 0 ].color = [ 1, 0.6, 0, 1 ]; objects[ 3 ].glow = 0.2;
			shapes[ 0 ] = box( 1.5 ); own[ 0 ] = { v: make( shapes[ 0 ].vertices, 32 ), i: own[ 0 ].i }; // another buffer, as when a geometry is replaced

		}

		if ( many ) {

			if ( f === 0 || broken !== 'staleBundle' ) { merge(); bundle = record(); }
			const order = [ 0, 1, 2, 3, 4, 5, 6, 6 ]; if ( broken === 'index' ) order[ 1 ] = 2; if ( broken === 'swapTransparent' ) order.splice( 5, 2, 6, 5 );
			device.queue.writeBuffer( list, 0, new Uint32Array( order ) );
			objects.forEach( ( o, i ) => {

				const d = new Float32Array( 28 ), w = world( o ), n = normal( o ); w.forEach( ( c, k ) => d.set( c.slice( 0, 3 ), k * 4 ) ); n.forEach( ( c, k ) => d.set( c.slice( 0, 3 ), 16 + k * 4 ) ); new Uint32Array( d.buffer )[ 3 ] = i;
				if ( ! ( broken === 'staleMatrix' && f === 1 && i === 1 ) ) device.queue.writeBuffer( items, i * 112, d );
				if ( ! ( broken === 'staleValue' && f === 1 && i === 0 ) ) device.queue.writeBuffer( materials, i * 32, new Float32Array( [ ...o.color, o.glow ?? 0, 0, 0, 0 ] ) );

			} );

		} else objects.forEach( ( o, i ) => { const d = new Float32Array( 40 ); world( o ).forEach( ( c, k ) => d.set( c, k * 4 ) ); normal( o ).forEach( ( c, k ) => d.set( c.slice( 0, 3 ), 16 + k * 4 ) ); d.set( o.color, 28 ); d[ 32 ] = o.glow ?? 0; device.queue.writeBuffer( blocks[ i ].buffer, 0, d ); } );

		const e = device.createCommandEncoder(), p = e.beginRenderPass( { colorAttachments: [ { view: target, loadOp: 'clear', clearValue: [ 0.1, 0.1, 0.2, 1 ], storeOp: 'store' } ], depthStencilAttachment: { view: depth, depthLoadOp: 'clear', depthClearValue: 1, depthStoreOp: 'store' } } );
		if ( many ) p.executeBundles( [ bundle ] );
		else { p.setBindGroup( 0, camera ); objects.forEach( ( o, i ) => { p.setPipeline( o.pipeline ); p.setBindGroup( 1, blocks[ i ].group ); p.setVertexBuffer( 0, own[ o.shape ].v ); p.setIndexBuffer( own[ o.shape ].i, 'uint16' ); p.drawIndexed( shapes[ o.shape ].index.length ); } ); }
		p.end(); device.queue.submit( [ e.finish() ] ); await after( f );

	}

}
