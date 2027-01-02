// 3rs: neighbours in a render list that differ only in the numbers of their `object` uniform block are drawn by one instanced draw.
//
// The blocks are slots of the uniform pool's pages ( WebGPUUniformPool.js ). One storage buffer, the store, holds what all pages hold, copied
// on the GPU before the submit; a second one lists, batch after batch, the slots to draw. `firstInstance` says where a batch begins in
// that list, so the bind group of the two is the same for all batches, and a batch can be recorded in a render bundle.
//
// The shader is the text three has generated, with `object.x` read from the store: no node is built again, so what it computes is
// what the shader for one computes. It is made when a pipeline first has a run of objects, and until the GPU has compiled it they are drawn one by one.
//
// Not batched ( `batchStats.declined` counts the reasons ): whatever refuse() and the variant's reader name. Switch: `batch` in __3RS.off.

import { LessDepth, LessEqualDepth, GreaterDepth, GreaterEqualDepth, NoBlending, NormalBlending } from '../../../constants.js';
import { Object3D } from '../../../core/Object3D.js';
import { MEM_U32, organOff } from '../../../wasm/slab.js';
import { bundlesRead } from '../../../wasm/bundles.js';
import { PooledBlock } from './WebGPUUniformPool.js';

/** For tests and measurements. batches: instanced draws made; objects: drawn by them; singles: could have been, but stood alone; declined: why not, by reason. */
export const batchStats = { batches: 0, objects: 0, singles: 0, variants: 0, copies: 0, declined: {} };
export const coverage = { handled: 0, declined: 0 };

const FEW = 4; // a shorter run is drawn one by one
const { onBeforeRender, onAfterRender } = Object3D.prototype;
const ORDINARY_DEPTH = new Set( [ LessDepth, LessEqualDepth, GreaterDepth, GreaterEqualDepth ] );
const no = reason => { coverage.declined ++; batchStats.declined[ reason ] = ( batchStats.declined[ reason ] ?? 0 ) + 1; };

// ---- the shader for many objects, from the text of the one for one

const DECLARATION = /@binding\(\s*(\d+)\s*\)\s*@group\(\s*(\d+)\s*\)\s*var<uniform>\s+object\s*:\s*objectStruct\s*;/;
const MEMBER = /(?<![\w.])object\.(nodeUniform\d+)\b/g;
const OURS = /\bbatch(Items|List|Item|Instance|Block)\b|\bv_batchItem\b/;
const comments = /\/\/[^\n]*|\/\*[\s\S]*?\*\//g;

/**
 * vertex, fragment: WGSL for one object. Returns the two for many, or a string that says why there are none.
 * stride: bytes from slot to slot; group: the index of the bind group with the store ( 0 ) and the list ( 1 ).
 */
export function shadersForMany( vertex, fragment, stride, group, limits ) {

	vertex = vertex.replace( comments, ' ' ); fragment = fragment.replace( comments, ' ' );

	const at = DECLARATION.exec( vertex ), atF = DECLARATION.exec( fragment );
	if ( at === null ) return 'no object block';
	if ( atF !== null && ( atF[ 1 ] !== at[ 1 ] || atF[ 2 ] !== at[ 2 ] ) ) return 'two object blocks';
	if ( /\binstance_index\b/.test( vertex ) ) return 'instance index';
	if ( OURS.test( vertex ) || OURS.test( fragment ) ) return 'names';

	const reads = { vertex: {}, fragment: {} }, item = `@size( ${ stride } ) item : objectStruct`;

	const rewrite = ( code, stage ) => {

		const out = code.replace( DECLARATION, `struct batchBlock { ${ item } };\n@binding( 0 ) @group( ${ group } )\nvar<storage, read> batchItems : array<batchBlock>;\nvar<private> batchItem : u32;` )
			.replace( MEMBER, ( _, name ) => {

				const to = `batchItems[ batchItem ].item.${ name }`;
				reads[ stage ][ 'object.' + name ] = to;
				return to;

			} );

		return /\bobject\b/.test( out ) ? null : out; // something else has this name, or the block is used as a whole

	};

	let v = rewrite( vertex, 'vertex' ), f = atF === null ? fragment : rewrite( fragment, 'fragment' );
	if ( v === null || f === null ) return 'shader';

	const storage = code => ( code.match( /\bvar<\s*storage\b/g ) ?? [] ).length;
	if ( storage( v ) + 1 > Math.min( limits.maxStorageBuffersPerShaderStage, limits.maxStorageBuffersInVertexStage ?? Infinity ) || storage( f ) > Math.min( limits.maxStorageBuffersPerShaderStage, limits.maxStorageBuffersInFragmentStage ?? Infinity ) ) return 'storage buffers';

	const inFragment = atF !== null, struct = /\bstruct\s+VaryingsStruct\s*\{([^}]*)\}/.exec( v ), head = /@vertex\s*fn\s+main\s*\(([^{]*)\{/, headF = /@fragment\s*fn\s+main\s*\(([^{]*)\{/;
	if ( struct === null || ! head.test( v ) || ! headF.test( f ) ) return 'shader';

	v = v.replace( head, ( _, rest ) => `@binding( 1 ) @group( ${ group } )\nvar<storage, read> batchList : array<u32>;\n\n@vertex\nfn main( @builtin( instance_index ) batchInstance : u32${ /^\s*\)/.test( rest ) ? '' : ',' }${ rest }{\n\n\tbatchItem = batchList[ batchInstance ];${ inFragment ? '\n\tvaryings.v_batchItem = batchItem;' : '' }\n` );

	if ( inFragment ) {

		// one more value from stage to stage ( WebGPU, "validating inter-stage interfaces": some builtins take a place too )

		const locations = [ ...struct[ 1 ].matchAll( /@location\(\s*(\d+)\s*\)/g ) ].map( m => + m[ 1 ] ), clip = /clip_distances\s*\)[^:]*:\s*array<\s*f32\s*,\s*(\d+)/.exec( struct[ 1 ] );
		const location = locations.length === 0 ? 0 : Math.max( ...locations ) + 1;
		const builtins = ( headF.exec( f )[ 1 ].match( /\b(front_facing|sample_index|sample_mask|primitive_index|subgroup_invocation_id|subgroup_size)\b/g ) ?? [] ).length;
		if ( location + 1 + Math.max( clip === null ? 0 : Math.ceil( clip[ 1 ] / 4 ), builtins ) > limits.maxInterStageShaderVariables ) return 'varyings';

		v = v.replace( /\bstruct\s+VaryingsStruct\s*\{/, `struct VaryingsStruct {\n\t@location( ${ location } ) @interpolate( flat, either ) v_batchItem : u32,` );
		f = f.replace( headF, ( _, rest ) => `@fragment\nfn main( @location( ${ location } ) @interpolate( flat, either ) v_batchItem : u32${ /^\s*\)/.test( rest ) ? '' : ',' }${ rest }{\n\n\tbatchItem = v_batchItem;\n` );

	}

	return { vertex: v, fragment: f, reads, group: + at[ 2 ], binding: + at[ 1 ] };

}

// ---- the two buffers

class Store {

	constructor( device, layout, size, entries ) {

		this.size = size;
		this.buffer = device.createBuffer( { label: 'batchStore', size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST } );
		this.list = device.createBuffer( { label: 'batchList', size: entries * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST } );
		this.entries = new Uint32Array( entries );
		this.top = 0; // entries given out
		this.written = 0; // of them on the GPU
		this.group = device.createBindGroup( { label: 'batch', layout, entries: [ { binding: 0, resource: { buffer: this.buffer } }, { binding: 1, resource: { buffer: this.list } } ] } );

	}

	destroy() {

		this.buffer.destroy(); this.list.destroy();

	}

}

const isSame = ( backend, a, b ) => {

	if ( a === b ) return true;
	if ( a.isSampledTexture === true ) return b.isSampledTexture === true && a.texture !== null && a.texture === b.texture && a.store === b.store && a.mipLevel === b.mipLevel && a.access === b.access && backend.get( a.texture ).externalTexture === undefined;
	if ( a.isSampler === true ) return b.isSampler === true && backend.get( a ).sampler === backend.get( b ).sampler;
	return false;

};

class WebGPUBatcher {

	/** Has the device what every batch needs? */
	static serves( { limits } ) {

		return ( limits.maxStorageBuffersInVertexStage ?? limits.maxStorageBuffersPerShaderStage ) >= 2;

	}

	constructor( backend, pool ) {

		this.backend = backend;
		this.ownDraw = backend.draw; // who replaces it wants to be asked for each object
		this.pool = pool;
		this.most = Math.min( backend.device.limits.maxStorageBufferBindingSize, backend.device.limits.maxBufferSize ); // bytes of a buffer
		this.layout = null;
		this.stores = []; // the last one is the current one; the others are read by commands not submitted yet
		this.descriptors = new WeakMap(); // GPU pipeline -> what it was made from
		this.variants = new WeakMap(); // GPU pipeline -> { pipeline, … }, null while it is compiled, or why there is none
		this.run = null; this.offered = null; // ( the last run that was made for offer() )
		this.news = 0; // moves when a variant is ready
		this.items = new Uint32Array( 1024 ); // of the run: places in the store
		this.quick = false; // the last object joined the run, and three's rules found nothing to refresh
		this.idle = false; // objects go past it: too few of this list would be drawn together
		this.single = 0; // objects it has drawn by themselves
		this.plan = null; // of the list being drawn ( src/wasm/batch.js )
		this.active = []; // the plans of the lists around it, too
		this.used = false; // are there batches in commands not submitted yet?

	}

	// ---- pipelines

	/** Called with each render pipeline's descriptor, which three uses again. */
	remember( pipeline, descriptor, layouts, vertex, fragment ) {

		const { label, primitive, depthStencil, multisample } = descriptor;
		this.descriptors.set( pipeline, { label, vertex: descriptor.vertex, fragment: descriptor.fragment, primitive, depthStencil, multisample: { ...multisample }, layouts, codes: [ vertex, fragment ] } );

	}

	/** The pipeline for many, null: not yet, a string: never. */
	variant( pipeline, block ) {

		let many = this.variants.get( pipeline );
		if ( many === undefined ) this.variants.set( pipeline, many = this.build( pipeline, block ) );
		return many;

	}

	build( pipelineGPU, block ) {

		const d = this.descriptors.get( pipelineGPU ), { device } = this.backend, { limits } = device;
		if ( d === undefined ) return 'pipeline';
		this.descriptors.delete( pipelineGPU );

		const group = d.layouts.length;
		if ( group + 1 > limits.maxBindGroups ) return 'bind groups';

		const code = shadersForMany( ...d.codes, block.stride, group, limits );
		if ( typeof code === 'string' ) return code;

		this.layout ??= device.createBindGroupLayout( { label: 'batch', entries: [
			{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
			{ binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } }
		] } );

		const { codes, layouts, ...rest } = d, now = globalThis.__3RS?.smallScenes === true; // ( tests: at once )
		const many = { pipeline: null, group: code.group, binding: code.binding, store: group, stride: block.stride };

		device.pushErrorScope( 'validation' );

		const descriptor = {
			...rest,
			label: 'batch_' + d.label,
			layout: device.createPipelineLayout( { bindGroupLayouts: [ ...layouts, this.layout ] } ),
			vertex: { ...d.vertex, module: device.createShaderModule( { label: 'batch_vertex', code: code.vertex } ) },
			fragment: { ...d.fragment, module: device.createShaderModule( { label: 'batch_fragment', code: code.fragment } ) }
		};
		const ready = pipeline => {

			many.pipeline = pipeline; batchStats.variants ++; this.news ++;
			globalThis.__3RS?.declareDraws?.( pipeline, { vertex: codes[ 0 ], fragment: codes[ 1 ], reads: code.reads } );
			return many;

		};
		const made = now ? null : device.createRenderPipelineAsync( descriptor );
		if ( now ) ready( device.createRenderPipeline( descriptor ) );

		const failed = device.popErrorScope().then( e => {

			if ( e !== null && e !== undefined ) { batchStats.error = e.message; this.variants.set( pipelineGPU, 'refused' ); }

			return e;

		} );

		if ( now ) return many;

		Promise.all( [ made, failed ] ).then( ( [ p, e ] ) => {

			if ( ! e ) this.variants.set( pipelineGPU, ready( p ) );

		}, e => {

			batchStats.error = e.message; this.variants.set( pipelineGPU, 'refused' );

		} );

		return null;

	}

	// ---- what may join

	/** Why this object is drawn alone, or null. What the GPU would see is compared in draw(). */
	refuse( renderObject, data ) {

		const { object, material, geometry, context, camera } = renderObject;

		if ( object.isMesh !== true || object.isSkinnedMesh === true || object.isInstancedMesh === true || object.isBatchedMesh === true || geometry.isInstancedBufferGeometry === true || object.count !== 1 ) return 'kind';
		if ( object.morphTargetInfluences !== undefined && object.morphTargetInfluences.length > 0 ) return 'morphs';
		// An override material is `transparent: undefined` after Renderer.renderObject has lent it that of an opaque object, and three blends it. One draw of many blends them in their order, too
		if ( material.blending !== NoBlending && ( material.blending !== NormalBlending || ( material.transparent !== false && ( material.transparent !== undefined || renderObject._sourceMaterial === null ) ) ) ) return 'blending';
		if ( material.depthTest !== true || material.depthWrite !== true || ORDINARY_DEPTH.has( material.depthFunc ) === false || material.stencilWrite === true ) return 'depth';
		if ( object.onBeforeRender !== onBeforeRender || object.onAfterRender !== onAfterRender ) return 'callbacks';
		if ( renderObject.getMonitor().hasNode === true && ( material.isShadowPassMaterial !== true || renderObject._record === null || organOff( 'batch-shadow' ) ) ) return 'nodes'; // ( a shadow map's material has nodes of three's; a record is there if they are all it has )
		if ( renderObject.bundle !== null && renderObject.bundle !== undefined ) return 'bundle';
		if ( camera.isArrayCamera === true ) return 'array camera';
		if ( context.occlusionQueryCount > 0 ) return 'occlusion queries';
		if ( data.currentPass === null || data.currentPass === undefined || data.bundleEncoders !== undefined || data.currentPass instanceof GPURenderBundleEncoder ) return 'pass';
		if ( renderObject.getIndirect() !== null ) return 'indirect';

		return null;

	}

	/** Has somebody put another function in the place of backend.draw()? They want to be asked for each object. */
	replaced() { return this.backend.draw !== this.ownDraw; }

	/** Stands in for backend.draw(). `quick`: three's rules found nothing to refresh but what the kernel has done. */
	draw( renderObject, info, quick = false ) {

		const before = this.run, run = this.runFor( renderObject, before );
		if ( run === null ) return;
		if ( typeof run === 'string' ) return this.alone( renderObject, info, run );
		if ( run !== before ) { this.flush(); this.run = run; }
		if ( renderObject._entry !== null && renderObject._entry.unseen ) bundlesRead( renderObject._entry );
		this.push( run, renderObject, info, quick );

	}

	/** It is drawn by somebody else ( src/wasm/bundles.js ), who may leave it to us in the next frame: what draw() would note of it for the list's plan. */
	offer( renderObject, quick ) {

		const { plan } = this;
		if ( plan === null ) return;
		const run = this.runFor( renderObject, this.offered );
		if ( run === null || typeof run === 'string' ) return;
		this.offered = run;
		if ( run.all === false ) { const block = this.blockOf( run, renderObject ); plan.enter( run, renderObject, block, ( block.page.base + block.offset ) / block.stride, quick, this ); }

	}

	/** `run`, if the object can join it, or one for it; why it is drawn alone; or null: it is not drawn. */
	runFor( renderObject, run ) {

		const { backend } = this, data = backend.get( renderObject.context );
		const reason = this.replaced() ? 'backend.draw() replaced' : this.refuse( renderObject, data );
		if ( reason !== null ) return reason;

		const pipelineData = backend.get( renderObject.pipeline );
		if ( pipelineData.error === true ) return null;
		const parameters = renderObject.getDrawParameters();
		if ( parameters === null ) return null;

		const bindings = renderObject.getBindings(), vertexBuffers = renderObject.getVertexBuffers(), index = renderObject.getIndex();

		if ( run !== null && run.data === data && run.pass === data.currentPass && run.pipeline === pipelineData.pipeline && run.index === index && run.count === parameters.vertexCount && run.first === parameters.firstVertex && this.fits( run, bindings, vertexBuffers ) ) return run;

		// a new run begins

		const i = bindings.findIndex( g => g.bindings.some( b => b.name === 'object' && b.isNodeUniformsGroup === true ) );
		const block = i < 0 ? undefined : backend.data.get( bindings[ i ].bindings.find( b => b.name === 'object' && b.isNodeUniformsGroup === true ) );
		if ( ! ( block instanceof PooledBlock ) ) return 'no slot';

		const many = this.variant( pipelineData.pipeline, block );
		if ( many === null ) return 'compiling';
		if ( typeof many === 'string' ) return many;
		if ( many.stride !== block.stride ) return 'stride';

		return { data, pass: data.currentPass, sets: data.currentSets, pipeline: pipelineData.pipeline, many, bindings, groups: bindings.map( g => backend.get( g ).group ), vertexBuffers, vertexGPU: vertexBuffers.map( a => backend.get( a ).buffer ),
			index, indexGPU: index === null ? null : backend.get( index ).buffer, count: parameters.vertexCount, first: parameters.firstVertex, n: 0, own: [], group: null, all: this.pool.extent * 4 > this.most }; // all: the store may come to have no room for it

	}

	blockOf( run, renderObject ) { return this.backend.data.get( renderObject.getBindings()[ run.many.group ].bindings[ run.many.binding ] ); }

	/** Would the GPU see the same but for the numbers in the object's block? */
	fits( run, bindings, vertexBuffers ) {

		const { backend } = this, { many, groups } = run;
		if ( bindings.length !== groups.length || vertexBuffers.length !== run.vertexBuffers.length ) return false;
		for ( let i = 0; i < vertexBuffers.length; i ++ ) if ( vertexBuffers[ i ] !== run.vertexBuffers[ i ] ) return false;

		for ( let i = 0; i < groups.length; i ++ ) {

			if ( i !== many.group ) {

				if ( backend.get( bindings[ i ] ).group !== groups[ i ] ) return false;
				continue;

			}

			const a = run.bindings[ i ].bindings, b = bindings[ i ].bindings;
			if ( a.length !== b.length ) return false;

			for ( let k = 0; k < a.length; k ++ ) {

				if ( k !== many.binding ) {

					if ( isSame( backend, a[ k ], b[ k ] ) === false ) return false;

				} else {

					const block = backend.data.get( b[ k ] );
					if ( ! ( block instanceof PooledBlock ) || block.stride !== many.stride ) return false;

				}

			}

		}

		return true;

	}

	push( run, renderObject, info, quick ) {

		const bindGroup = renderObject.getBindings()[ run.many.group ], block = this.blockOf( run, renderObject ), item = ( block.page.base + block.offset ) / block.stride;
		if ( run.n === this.items.length ) this.room( run.n + 1 );
		this.items[ run.n ++ ] = item;
		if ( run.n <= FEW || run.all ) run.own.push( this.backend.get( bindGroup ).group );
		info.update( renderObject.object, run.count, 1 ); // as three counts
		this.quick = quick;
		if ( this.plan !== null && run.all === false ) this.plan.enter( run, renderObject, block, item, quick, this );

	}

	room( n ) { let size = this.items.length; while ( size < n ) size *= 2; const was = this.items; this.items = new Uint32Array( size ); this.items.set( was ); }

	/** `n` objects more in the open run, all known to fit: their places are in the kernel's memory. */
	extend( at, n, info ) {

		const { run } = this;
		this.room( run.n + n );
		this.items.set( MEM_U32.subarray( at, at + n ), run.n );
		run.n += n;
		info.render.drawCalls += n; info.render.triangles += n * ( run.count / 3 );

	}

	/** The same for the GPU as in a group of src/wasm/batch.js? */
	alike( group, bindings, vertexBuffers ) {

		const { backend } = this, { many } = group;
		for ( let i = 0; i < vertexBuffers.length; i ++ ) if ( vertexBuffers[ i ] !== group.vertexBuffers[ i ] ) return false;
		const a = group.bindings[ many.group ].bindings, b = bindings[ many.group ].bindings;
		for ( let k = 0; k < a.length; k ++ ) if ( k !== many.binding && isSame( backend, a[ k ], b[ k ] ) === false ) return false;
		return a.length === b.length;

	}

	alone( renderObject, info, reason ) {

		no( reason ); this.single ++;
		this.flush();
		this.backend.draw( renderObject, info );

	}

	/** Code of the user's comes next, in the middle of a list, or of several: shadow maps are rendered while the first object of the scene's has its turn. */
	beforeUser() { this.flush(); for ( const plan of this.active ) plan.watch(); }

	// ---- recording

	/** Records what has been held back. Everything else that goes into a pass asks for this first. */
	flush() {

		const { run } = this;
		if ( run === null ) return;
		this.run = null;

		const { data, pass, sets, many, n, own, vertexBuffers, count, first } = run;
		if ( data.currentPass !== pass ) return; // the render threw, this pass will not be submitted

		const few = globalThis.__3RS?.batchFew ?? ( globalThis.__3RS?.smallScenes === true ? 2 : FEW ), from = n < few ? - 1 : this.place( n );

		const set = ( i, group ) => {

			if ( sets.bindingGroups[ i ] !== group ) { pass.setBindGroup( i, group ); sets.bindingGroups[ i ] = group; }

		};

		const pipeline = from < 0 ? run.pipeline : many.pipeline;
		if ( sets.pipeline !== pipeline ) { pass.setPipeline( pipeline ); sets.pipeline = pipeline; }

		run.groups.forEach( ( group, i ) => set( i, group ) );

		if ( run.index !== null && sets.index !== run.index ) {

			pass.setIndexBuffer( run.indexGPU, run.index.array instanceof Uint16Array ? 'uint16' : 'uint32' );
			sets.index = run.index;

		}

		for ( let i = 0; i < vertexBuffers.length; i ++ ) if ( sets.attributes[ i ] !== vertexBuffers[ i ] ) { pass.setVertexBuffer( i, run.vertexGPU[ i ] ); sets.attributes[ i ] = vertexBuffers[ i ]; }

		const draw = ( instances, firstInstance ) => run.index !== null ? pass.drawIndexed( count, instances, first, 0, firstInstance ) : pass.draw( count, instances, first, firstInstance );

		if ( from < 0 ) {

			for ( let i = 0; i < n; i ++ ) { set( many.group, own[ i ] ); draw( 1, 0 ); }

			this.single += n; batchStats.singles += n; coverage.declined += n;

		} else {

			set( many.store, this.stores.at( - 1 ).group );
			if ( few === 1 ) for ( let i = 0; i < n; i ++ ) draw( 1, from + i ); else draw( n, from );
			batchStats.batches ++; batchStats.objects += n; coverage.handled += n;

		}

	}

	/** Lists the slots; the place of the first in the list, or -1: they have no room in the store. */
	place( n ) {

		const top = this.pool.extent, { most } = this;
		let store = this.stores.at( - 1 );

		if ( store === undefined || store.size < top || store.top + n > store.entries.length ) {

			if ( top > most ) return - 1;
			let size = store?.size ?? 262144; while ( size < top ) size *= 2;
			let entries = store?.entries.length ?? 4096; while ( entries < ( store?.top ?? 0 ) + n ) entries *= 2;
			if ( entries * 4 > most ) return - 1;
			this.layout !== null && this.stores.push( store = new Store( this.backend.device, this.layout, Math.min( size, most ), entries ) );
			for ( const page of this.pool.pages ) page.stale.fill( 1 );

		}

		const from = store.top;
		store.entries.set( n === this.items.length ? this.items : this.items.subarray( 0, n ), from );
		store.top += n; this.used = true;

		return from;

	}

	// ---- around the submit

	/** After the pool's pages are written: the commands that bring the store up to date, or null. */
	copies() {

		if ( this.used === false ) return null;

		const { device } = this.backend, { stores } = this;
		let encoder = null;

		for ( const store of stores ) if ( store.top > store.written ) { device.queue.writeBuffer( store.list, store.written * 4, store.entries, store.written, store.top - store.written ); store.written = store.top; }

		for ( const page of this.pool.pages ) {

			const { stale, base } = page, l = stale.length;

			for ( let i = 0; i < l; i ++ ) {

				if ( stale[ i ] === 0 ) continue;
				let end = i + 1; while ( end < l && stale[ end ] === 1 ) end ++;
				encoder ??= device.createCommandEncoder( { label: 'batchCopies' } );
				for ( const store of stores ) if ( base + page.size <= store.size ) { encoder.copyBufferToBuffer( page.buffer, i * 1024, store.buffer, base + i * 1024, ( end - i ) * 1024 ); batchStats.copies ++; }
				stale.fill( 0, i, end );
				i = end;

			}

		}

		return encoder === null ? null : encoder.finish();

	}

	/** Nothing recorded is waiting for its submit. */
	submitted() {

		this.used = false; this.offered = null;
		while ( this.stores.length > 1 ) this.stores.shift().destroy();
		if ( this.stores.length === 1 ) this.stores[ 0 ].top = this.stores[ 0 ].written = 0;

	}

	dispose() {

		for ( const store of this.stores ) store.destroy();
		this.stores.length = 0; this.run = null;

	}

}

export default WebGPUBatcher;
