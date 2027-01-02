import { worldRead, worldStamp } from '../../../wasm/slab.js'; // 3rs: an object's world matrix, read without handing it out
import { nodesTurn } from '../../../wasm/recordNodes.js';
import { epoch, MATRIX, SAME, MOVED, ASK, recordTurn, recordSynced, recordTextures, recordTransforms, recordForget, recordRefuse, recordTakeBack, recordSame, recordScalars, recordLearn, recordShows, recordShowed, disposedTextures } from '../../../wasm/record.js';
import { valuesSame, valuesTurn, wasLent } from '../../../wasm/recordValues.js';
import { touchColumn } from '../../../wasm/touch.js';
import { Euler } from '../../../math/Euler.js';
import { Matrix4 } from '../../../math/Matrix4.js';
import { RenderObjectRefreshType, DynamicDrawUsage } from '../../../constants.js';

const refreshUniforms = [
	'alphaMap',
	'alphaTest',
	'anisotropy',
	'anisotropyMap',
	'anisotropyRotation',
	'aoMap',
	'aoMapIntensity',
	'attenuationColor',
	'attenuationDistance',
	'bumpMap',
	'bumpScale',
	'clearcoat',
	'clearcoatMap',
	'clearcoatNormalMap',
	'clearcoatNormalScale',
	'clearcoatRoughness',
	'clearcoatRoughnessMap',
	'color',
	'dashOffset',
	'dashSize',
	'diffuseRoughness',
	'diffuseRoughnessMap',
	'dispersion',
	'displacementBias',
	'displacementMap',
	'displacementScale',
	'emissive',
	'emissiveIntensity',
	'emissiveMap',
	'envMap',
	'envMapIntensity',
	'envMapRotation',
	'gapSize',
	'gradientMap',
	'ior',
	'iridescence',
	'iridescenceIOR',
	'iridescenceMap',
	'iridescenceThicknessMap',
	'iridescenceThicknessMaximum',
	'iridescenceThicknessMinimum',
	'lightMap',
	'lightMapIntensity',
	'linewidth',
	'map',
	'matcap',
	'metalness',
	'metalnessMap',
	'normalMap',
	'normalScale',
	'opacity',
	'reflectivity',
	'refractionRatio',
	'retroreflectivity',
	'rotation',
	'roughness',
	'roughnessMap',
	'scale',
	'sheen',
	'sheenColor',
	'sheenColorMap',
	'sheenRoughness',
	'sheenRoughnessMap',
	'shininess',
	'size',
	'specular',
	'specularColor',
	'specularColorMap',
	'specularIntensity',
	'specularIntensityMap',
	'specularMap',
	'steps',
	'thickness',
	'thicknessMap',
	'transmission',
	'transmissionMap',
	'wireframe'
];


/**
 * A WeakMap to cache lights data for node materials.
 * Cache lights data by render ID to avoid unnecessary recalculations.
 *
 * @private
 * @type {WeakMap<LightsNode,Object>}
 */
const _lightsCache = new WeakMap();

const _notes = []; // 3rs: notesOf()

/**
 * Holds the material data for comparison.
 *
 * @private
 * @type {WeakMap<Material,Object>}
 */
const _materialCache = new WeakMap();

/**
 * Holds the geometry data for comparison.
 *
 * @private
 * @type {WeakMap<BufferGeometry,Object>}
 */
const _geometryCache = new WeakMap();

const _materialNotes = new WeakMap(), _geometryNotes = new WeakMap(); // 3rs: see getNote()

/**
 * Holds the texture data for comparison.
 *
 * @private
 * @type {WeakMap<Texture,Object>}
 */
const _textureCache = new WeakMap();

/**
 * Holds the output target data for comparison.
 *
 * @private
 * @type {WeakMap<RenderTarget|CanvasTarget,Object>}
 */
const _outputTargetCache = new WeakMap();

/**
 * This class is used by {@link WebGPURenderer} as management component.
 * It's primary purpose is to determine whether render objects require a
 * refresh right before they are going to be rendered or not.
 */
class NodeMaterialObserver {

	/**
	 * Constructs a new node material observer.
	 *
	 * @param {NodeBuilder} builder - The node builder.
	 */
	constructor( builder ) {

		/**
		 * A node material can be used by more than one render object so the
		 * monitor must maintain a list of render objects.
		 *
		 * @type {WeakMap<RenderObject,Object>}
		 */
		this.renderObjects = new WeakMap();

		/**
		 * Whether the builder's context uses node objects or not.
		 *
		 * @type {boolean}
		 */
		this.hasNode = this.containsNode( builder );

		/**
		 * Whether the node builder's 3D object is animated or not.
		 *
		 * @type {boolean}
		 */
		this.hasAnimation = builder.object.isSkinnedMesh === true;

		/**
		 * A list of all possible material uniforms
		 *
		 * @type {Array<string>}
		 */
		this.refreshUniforms = refreshUniforms;

		/**
		 * Holds the current render ID from the node frame.
		 *
		 * @type {number}
		 * @default 0
		 */
		this.renderId = 0;

		// 3rs: what its nodes do per object, and when three last refreshed an object with them: the updates that come once a render have run
		// and the uniforms of the render are written, as long as no user code has run since ( 3rs/WEBGPU-SEAM.md )

		this.recordFacts = undefined;
		this.nodeFacts = undefined; // with nodes of its own ( src/wasm/recordNodes.js )
		this.nodesOdd = false;
		this.assistFacts = undefined;
		this.syncedRender = - 1;
		this.syncedEpoch = - 1;
		this.syncedRenders = - 1;

	}

	/**
	 * Returns `true` if the given render object is verified for the first time of this observer.
	 *
	 * @param {RenderObject} renderObject - The render object.
	 * @return {boolean} Whether the given render object is verified for the first time of this observer.
	 */
	firstInitialization( renderObject ) {

		const hasInitialized = this.renderObjects.has( renderObject );

		if ( hasInitialized === false ) {

			this.getRenderObjectData( renderObject );

			return true;

		}

		return false;

	}

	/**
	 * Returns `true` if the given 3D object uses instance buffers with dynamic draw usage.
	 * Such buffers must be uploaded once per render so the render object requires a full refresh.
	 *
	 * @param {Object3D} object - The 3D object.
	 * @return {boolean} Whether the given 3D object uses instance buffers with dynamic draw usage or not.
	 */
	hasDynamicInstancing( object ) {

		return object.isInstancedMesh === true && ( object.instanceMatrix.usage === DynamicDrawUsage ||
			( object.instanceColor !== null && object.instanceColor.usage === DynamicDrawUsage ) );

	}

	/**
	 * Returns `true` if the current rendering produces motion vectors.
	 *
	 * @param {Renderer} renderer - The renderer.
	 * @return {boolean} Whether the current rendering produces motion vectors or not.
	 */
	needsVelocity( renderer ) {

		const mrt = renderer.getMRT();

		return ( mrt !== null && mrt.has( 'velocity' ) );

	}

	/**
	 * Returns monitoring data for the given render object.
	 *
	 * @param {RenderObject} renderObject - The render object.
	 * @return {Object} The monitoring data.
	 */
	getRenderObjectData( renderObject ) {

		let data = this.renderObjects.get( renderObject );

		if ( data === undefined ) {

			const { geometry, object } = renderObject;

			data = {
				geometryId: geometry.id,
				geometryVersion: this.getGeometryData( geometry )._version,
				materialVersion: this.getMaterialData( renderObject.material )._version,
				attributesDisposeVersion: renderObject._geometries.attributes.disposeVersion,
				worldMatrix: worldRead( object ).clone(),
				worldStamp: - 1
			};

			if ( object.center ) {

				data.center = object.center.clone();

			}

			if ( object.morphTargetInfluences ) {

				data.morphTargetInfluences = object.morphTargetInfluences.slice();

			}

			if ( object.isInstancedMesh === true ) {

				data.instanceMatrix = object.instanceMatrix;
				data.instanceMatrixVersion = object.instanceMatrix.version;
				data.instanceColor = object.instanceColor;
				data.instanceColorVersion = object.instanceColor !== null ? object.instanceColor.version : null;
				data.morphTextureVersion = object.morphTexture !== null ? object.morphTexture.version : null;

			}

			if ( object.isBatchedMesh === true ) {

				data.matricesTextureId = object._matricesTexture.id;
				data.matricesTextureVersion = object._matricesTexture.version;
				data.colorsTextureVersion = object._colorsTexture !== null ? object._colorsTexture.version : null;
				data.indirectTextureVersion = object._indirectTexture.version;

			}

			if ( renderObject.bundle !== null ) {

				data.version = renderObject.bundle.version;

			}

			// global data

			data.outputTarget = this.getOutputTarget( renderObject.renderer );
			data.outputTargetVersion = this.getOutputTargetData( data.outputTarget, renderObject.context )._version;

			const { environment, environmentIntensity, environmentRotation } = renderObject.scene;

			data.environmentIntensity = environmentIntensity;
			data.environmentRotation = environmentRotation.clone();
			data.environmentVersion = environment !== null ? this.getTextureData( environment )._version : null;

			data.lights = this.getLightsData( renderObject.lightsNode.getBuiltinLights(), [] );

			this.renderObjects.set( renderObject, data );

		}

		return data;

	}

	/**
	 * Returns the current output target of the given renderer. That is the active
	 * render target or, if none is set, the output render target or the canvas target.
	 *
	 * @param {Renderer} renderer - The renderer.
	 * @return {RenderTarget|CanvasTarget} The output target.
	 */
	getOutputTarget( renderer ) {

		const renderTarget = renderer.getRenderTarget();

		return renderTarget !== null ? renderTarget : ( renderer.getOutputRenderTarget() || renderer.getCanvasTarget() );

	}

	/**
	 * Returns an output target data structure holding the size of the given output
	 * target for monitoring. Its version is incremented whenever a size change is observed.
	 *
	 * @param {RenderTarget|CanvasTarget} outputTarget - The output target.
	 * @param {RenderContext} renderContext - The render context.
	 * @return {Object} An object for monitoring the output target size.
	 */
	getOutputTargetData( outputTarget, renderContext ) {

		const { width, height } = renderContext;

		let data = _outputTargetCache.get( outputTarget );

		if ( data === undefined ) {

			data = { _version: 0, width, height };

			_outputTargetCache.set( outputTarget, data );

		} else if ( data.width !== width || data.height !== height ) {

			data.width = width;
			data.height = height;
			data._version ++;

		}

		return data;

	}

	/**
	 * Returns an attribute data structure holding the attributes versions for
	 * monitoring.
	 *
	 * @param {Object} attributes - The geometry attributes.
	 * @return {Object} An object for monitoring the versions of attributes.
	 */
	getAttributesData( attributes ) {

		const attributesData = {};

		for ( const name in attributes ) {

			const attribute = attributes[ name ];

			attributesData[ name ] = {
				id: attribute.isInterleavedBufferAttribute ? attribute.data.uuid : attribute.id,
				version: attribute.isInterleavedBufferAttribute ? attribute.data.version : attribute.version,
			};

		}

		return attributesData;

	}

	/**
	 * Returns `true` if the node builder's context (e.g. material) uses node properties.
	 *
	 * @param {NodeBuilder} builder - The current node builder.
	 * @return {boolean} Whether the node builder's context uses node properties or not.
	 */
	containsNode( builder ) {

		// material

		const material = builder.material;

		for ( const property in material ) {

			if ( material[ property ] && material[ property ].isNode )
				return true;

		}

		// context

		if ( builder.context.modelViewMatrix || builder.context.modelNormalViewMatrix || builder.context.ao || builder.context.shadow || builder.context.indirectDiffuse || builder.context.indirectSpecular )
			return true;

		return false;

	}

	/**
	 * Returns a geometry data structure holding the geometry property values for
	 * monitoring.
	 *
	 * @param {BufferGeometry} geometry - The geometry.
	 * @return {Object} An object for monitoring geometry properties.
	 */
	getGeometryData( geometry ) {

		let data = _geometryCache.get( geometry );

		if ( data === undefined ) {

			data = this.createGeometryData( geometry );

			// force refresh on dispose

			geometry.addEventListener( 'dispose', () => {

				data._version ++;

			} );

			_geometryCache.set( geometry, data );

		}

		return data;

	}

	/**
	 * Creates the data structure of {@link NodeMaterialObserver#getGeometryData}.
	 *
	 * @param {BufferGeometry} geometry - The geometry.
	 * @return {Object} An object for monitoring geometry properties.
	 */
	createGeometryData( geometry ) {

		return {
			_renderId: - 1,
			_version: 0,

			attributes: this.getAttributesData( geometry.attributes ),
			indexId: geometry.index ? geometry.index.id : null,
			indexVersion: geometry.index ? geometry.index.version : null,
			drawRange: { start: geometry.drawRange.start, count: geometry.drawRange.count }
		};

	}

	/**
	 * Returns a texture data structure holding the texture state for
	 * monitoring.
	 *
	 * @param {Texture} texture - The texture.
	 * @return {Object} An object for monitoring the texture.
	 */
	getTextureData( texture ) {

		let data = _textureCache.get( texture );

		if ( data === undefined ) {

			data = { _version: 0 };

			// force refresh on dispose

			const onDispose = () => {

				data._version ++;

			};

			if ( texture.renderTarget !== null ) {

				texture.renderTarget.addEventListener( 'dispose', onDispose );

			} else {

				texture.addEventListener( 'dispose', onDispose );

			}

			_textureCache.set( texture, data );

		}

		return data;

	}

	/**
	 * Returns a data structure holding the uv transformation of the given
	 * texture for monitoring.
	 *
	 * @param {Texture} texture - The texture.
	 * @return {Object} An object for monitoring the uv transformation.
	 */
	getTextureTransformData( texture ) {

		return {
			offset: texture.offset.clone(),
			repeat: texture.repeat.clone(),
			center: texture.center.clone(),
			rotation: texture.rotation,
			matrix: texture.matrix.clone()
		};

	}

	/**
	 * Returns `true` if the uv transformation of the given texture has not changed.
	 *
	 * @param {Object} transformData - The monitored uv transformation.
	 * @param {Texture} texture - The texture.
	 * @return {boolean} Whether the uv transformation has not changed or not.
	 */
	equalsTextureTransform( transformData, texture ) {

		if ( texture.matrixAutoUpdate === true ) {

			return transformData.rotation === texture.rotation && transformData.offset.equals( texture.offset ) && transformData.repeat.equals( texture.repeat ) && transformData.center.equals( texture.center );

		}

		return transformData.matrix.equals( texture.matrix );

	}

	/**
	 * Returns a material data structure holding the material property values for
	 * monitoring. The monitored property names and their values are kept in two
	 * parallel arrays so the per-render check can walk them by index.
	 *
	 * @param {Material} material - The material.
	 * @return {Object} An object for monitoring material properties.
	 */
	getMaterialData( material ) {

		let data = _materialCache.get( material );

		if ( data === undefined ) {

			data = this.createMaterialData( material );

			_materialCache.set( material, data );

		}

		return data;

	}

	/**
	 * Creates the data structure of {@link NodeMaterialObserver#getMaterialData}.
	 *
	 * @param {Material} material - The material.
	 * @return {Object} An object for monitoring material properties.
	 */
	createMaterialData( material ) {

		const properties = [];
		const values = [];

		for ( const property of this.refreshUniforms ) {

			const value = material[ property ];

			if ( value === undefined ) continue;

			properties.push( property );
			values.push( value !== null && value.isTexture === true ? this.getTexturePropertyData( value, 0 ) : this.getPropertyData( value ) );

		}

		return { _renderId: - 1, _version: 0, properties, values };

	}

	/**
	 * Returns the monitored copy of a material property value: `null` for unset
	 * properties, a texture data structure for textures, a clone for objects
	 * like colors or vectors and the value itself otherwise.
	 *
	 * @param {any} value - The material property value.
	 * @return {any} The monitored value.
	 */
	getPropertyData( value ) {

		if ( value === null || value === undefined ) return null;

		if ( value.isTexture === true ) return this.getTexturePropertyData( value, value.version );

		if ( typeof value === 'object' && value.clone !== undefined ) return value.clone();

		return value;

	}

	/**
	 * Returns a data structure holding the state of a texture assigned to a material
	 * property for monitoring.
	 *
	 * @param {Texture} texture - The texture.
	 * @param {number} version - The texture version to record.
	 * @return {Object} An object for monitoring the texture property.
	 */
	getTexturePropertyData( texture, version ) {

		return { id: texture.id, version, cacheVersion: this.getTextureData( texture )._version, transform: this.getTextureTransformData( texture ) };

	}

	/**
	 * Compares the monitored material properties with the current values of the
	 * given material and updates the monitored values. Most properties hold
	 * primitives or `null` and don't change between renders, so a strict equality
	 * check comes first.
	 *
	 * @param {Material} material - The material.
	 * @param {Object} materialData - The monitored material data.
	 * @return {boolean} Whether the given material is equal to its monitored data or not.
	 */
	equalsMaterialData( material, materialData ) {

		const { properties, values } = materialData;

		let changed = false;

		for ( let i = 0, l = properties.length; i < l; i ++ ) {

			const value = values[ i ];
			const mtlValue = material[ properties[ i ] ];

			if ( value === mtlValue ) continue;

			if ( value === null || mtlValue === null || mtlValue === undefined ) {

				// a property was assigned or removed since the last observation so a new snapshot is required

				if ( value === null && mtlValue === undefined ) continue;

				values[ i ] = this.getPropertyData( mtlValue );

				changed = true;

			} else if ( value.equals !== undefined ) {

				if ( value.equals( mtlValue ) === false ) {

					value.copy( mtlValue );

					changed = true;

				}

			} else if ( mtlValue.isTexture === true ) {

				const textureData = this.getTextureData( mtlValue );

				if ( value.id !== mtlValue.id || value.version !== mtlValue.version || value.cacheVersion !== textureData._version || this.equalsTextureTransform( value.transform, mtlValue ) === false ) {

					value.id = mtlValue.id;
					value.version = mtlValue.version;
					value.cacheVersion = textureData._version;
					value.transform.offset.copy( mtlValue.offset );
					value.transform.repeat.copy( mtlValue.repeat );
					value.transform.center.copy( mtlValue.center );
					value.transform.rotation = mtlValue.rotation;
					value.transform.matrix.copy( mtlValue.matrix );

					changed = true;

				}

			} else {

				values[ i ] = mtlValue;

				changed = true;

			}

		}

		return changed === false;

	}

	/**
	 * Returns `true` if the given render object has not changed its state.
	 *
	 * @param {RenderObject} renderObject - The render object.
	 * @param {Array<Object>} lightsData - The lights data of the current material lights.
	 * @param {number} renderId - The current render ID.
	 * @return {boolean} Whether the given render object is equal to its cached state or not.
	 */
	equals( renderObject, lightsData, renderId, asked = false ) {

		const { object, material, geometry } = renderObject;

		const renderObjectData = this.getRenderObjectData( renderObject );

		// world matrix

		if ( asked === false && this.equalsWorld( object, renderObjectData ) === false ) return false; // 3rs: else the kernel has looked

		// material

		const materialData = this.getMaterialData( renderObject.material );

		// check the material properties just once per render for all render objects

		if ( materialData._renderId !== renderId ) {

			materialData._renderId = renderId;

			if ( this.equalsMaterialData( material, materialData ) === false ) materialData._version ++;

		}

		// 3rs: drawn without us meanwhile, with other values ( src/wasm/batch.js )

		if ( touchColumn !== null && renderObject._record !== null && recordShowed( renderObject._record ) ) renderObjectData.materialVersion = - 1;

		// a version mismatch means the material has changed since this render object was last refreshed

		if ( renderObjectData.materialVersion !== materialData._version ) {

			renderObjectData.materialVersion = materialData._version;

			return false;

		}

		const outputTargetData = this.getOutputTargetData( renderObjectData.outputTarget, renderObject.context );

		// a version mismatch means the output target has been resized since this render object was last refreshed

		if ( renderObjectData.outputTargetVersion !== outputTargetData._version ) {

			renderObjectData.outputTargetVersion = outputTargetData._version;

			return false;

		}

		// geometry

		if ( renderObjectData.geometryId !== geometry.id ) {

			renderObjectData.geometryId = geometry.id;
			renderObjectData.geometryVersion = this.getGeometryData( geometry )._version;

			return false;

		}

		const geometryData = this.getGeometryData( renderObject.geometry );

		// check the geometry properties just once per render for all render objects

		if ( geometryData._renderId !== renderId ) {

			geometryData._renderId = renderId;

			if ( this.equalsGeometryData( geometry, geometryData ) === false ) geometryData._version ++; // 3rs: a method of its own, moved unchanged

		}

		// a version mismatch means the geometry has changed since this render object was last refreshed

		if ( renderObjectData.geometryVersion !== geometryData._version ) {

			renderObjectData.geometryVersion = geometryData._version;

			return false;

		}

		// morph targets

		if ( renderObjectData.morphTargetInfluences ) {

			let morphChanged = false;

			for ( let i = 0; i < renderObjectData.morphTargetInfluences.length; i ++ ) {

				if ( renderObjectData.morphTargetInfluences[ i ] !== object.morphTargetInfluences[ i ] ) {

					renderObjectData.morphTargetInfluences[ i ] = object.morphTargetInfluences[ i ];
					morphChanged = true;

				}

			}

			if ( morphChanged ) return false;

		}

		// instancing

		if ( object.isInstancedMesh === true ) {

			const instanceColorVersion = object.instanceColor !== null ? object.instanceColor.version : null;
			const morphTextureVersion = object.morphTexture !== null ? object.morphTexture.version : null;

			if ( renderObjectData.instanceMatrix !== object.instanceMatrix ||
				renderObjectData.instanceMatrixVersion !== object.instanceMatrix.version ||
				renderObjectData.instanceColor !== object.instanceColor ||
				renderObjectData.instanceColorVersion !== instanceColorVersion ||
				renderObjectData.morphTextureVersion !== morphTextureVersion ) {

				renderObjectData.instanceMatrix = object.instanceMatrix;
				renderObjectData.instanceMatrixVersion = object.instanceMatrix.version;
				renderObjectData.instanceColor = object.instanceColor;
				renderObjectData.instanceColorVersion = instanceColorVersion;
				renderObjectData.morphTextureVersion = morphTextureVersion;

				return false;

			}

		}

		// batching

		if ( object.isBatchedMesh === true ) {

			const colorsTextureVersion = object._colorsTexture !== null ? object._colorsTexture.version : null;

			if ( renderObjectData.matricesTextureId !== object._matricesTexture.id ||
				renderObjectData.matricesTextureVersion !== object._matricesTexture.version ||
				renderObjectData.colorsTextureVersion !== colorsTextureVersion ||
				renderObjectData.indirectTextureVersion !== object._indirectTexture.version ) {

				renderObjectData.matricesTextureId = object._matricesTexture.id;
				renderObjectData.matricesTextureVersion = object._matricesTexture.version;
				renderObjectData.colorsTextureVersion = colorsTextureVersion;
				renderObjectData.indirectTextureVersion = object._indirectTexture.version;

				return false;

			}

		}

		// lights

		if ( renderObjectData.lights ) {

			for ( let i = 0; i < lightsData.length; i ++ ) {

				const lightData = renderObjectData.lights[ i ];
				const currentLightData = lightsData[ i ];

				if ( lightData.map !== currentLightData.map || lightData.cacheVersion !== currentLightData.cacheVersion ||
					lightData.shadowMapWidth !== currentLightData.shadowMapWidth || lightData.shadowMapHeight !== currentLightData.shadowMapHeight ) {

					lightData.map = currentLightData.map;
					lightData.cacheVersion = currentLightData.cacheVersion;
					lightData.shadowMapWidth = currentLightData.shadowMapWidth;
					lightData.shadowMapHeight = currentLightData.shadowMapHeight;

					return false;

				}

			}

		}

		// scene

		const scene = renderObject.scene;

		if ( scene.environment !== null && material.envMap === null ) {

			const environmentVersion = this.getTextureData( scene.environment )._version;

			if ( renderObjectData.environmentIntensity !== scene.environmentIntensity ||
					renderObjectData.environmentRotation.equals( scene.environmentRotation ) === false ||
					renderObjectData.environmentVersion !== environmentVersion ) {

				renderObjectData.environmentIntensity = scene.environmentIntensity;
				renderObjectData.environmentRotation.copy( scene.environmentRotation );
				renderObjectData.environmentVersion = environmentVersion;

				return false;

			}

		}

		// center

		if ( renderObjectData.center ) {

			if ( renderObjectData.center.equals( object.center ) === false ) {

				renderObjectData.center.copy( object.center );

				return false;

			}

		}

		// bundle

		if ( renderObject.bundle !== null ) {

			renderObjectData.version = renderObject.bundle.version;

		}

		return true;

	}

	/**
	 * 3rs: three's comparison of the world matrix.
	 *
	 * @param {Object3D} object - The object.
	 * @param {Object} renderObjectData - The monitoring data of the render object.
	 * @return {boolean} Whether it is the one the object was last refreshed with.
	 */
	equalsWorld( object, renderObjectData ) {

		const matrixWorld = worldRead( object ), stamp = worldStamp( object, matrixWorld ); // the numbers need no look if they are known to be the same

		if ( stamp === - 1 || stamp !== renderObjectData.worldStamp ) {

			if ( renderObjectData.worldMatrix.equals( matrixWorld ) !== true ) {

				renderObjectData.worldMatrix.copy( matrixWorld );
				renderObjectData.worldStamp = - 1; // (a matrix with NaN in it is never equal)

				return false;

			}

			renderObjectData.worldStamp = stamp;

		}

		return true;

	}

	/**
	 * Updates the geometry data and returns `true` if the geometry has not changed.
	 *
	 * @param {BufferGeometry} geometry - The geometry.
	 * @param {Object} geometryData - Its data.
	 * @return {boolean} Whether the geometry is the same as at the last check.
	 */
	equalsGeometryData( geometry, geometryData ) {

		let changed = false;

		// attributes

		const attributes = geometry.attributes;
		const storedAttributes = geometryData.attributes;

		let currentAttributeCount = 0;
		let storedAttributeCount = 0;

		for ( const _ in attributes ) currentAttributeCount ++; // eslint-disable-line no-unused-vars

		for ( const name in storedAttributes ) {

			storedAttributeCount ++;

			const storedAttributeData = storedAttributes[ name ];
			const attribute = attributes[ name ];

			if ( attribute === undefined ) {

				// attribute was removed
				delete storedAttributes[ name ];

				changed = true;
				continue;

			}

			const id = attribute.isInterleavedBufferAttribute ? attribute.data.uuid : attribute.id;
			const version = attribute.isInterleavedBufferAttribute ? attribute.data.version : attribute.version;

			if ( storedAttributeData.id !== id || storedAttributeData.version !== version ) {

				storedAttributeData.id = id;
				storedAttributeData.version = version;

				changed = true;

			}

		}

		if ( storedAttributeCount !== currentAttributeCount ) {

			geometryData.attributes = this.getAttributesData( attributes );

			changed = true;

		}

		// check index

		const index = geometry.index;
		const currentIndexId = index ? index.id : null;
		const currentIndexVersion = index ? index.version : null;

		if ( geometryData.indexId !== currentIndexId || geometryData.indexVersion !== currentIndexVersion ) {

			geometryData.indexId = currentIndexId;
			geometryData.indexVersion = currentIndexVersion;

			changed = true;

		}

		// check drawRange

		if ( geometryData.drawRange.start !== geometry.drawRange.start || geometryData.drawRange.count !== geometry.drawRange.count ) {

			geometryData.drawRange.start = geometry.drawRange.start;
			geometryData.drawRange.count = geometry.drawRange.count;

			changed = true;

		}

		return changed === false;

	}

	// 3rs: notes for the draw records, beside three's own. three makes none of an object that has moved; for one the kernel answers for, the material,
	// geometry and so on have to be what its uniforms and bindings show. Notes in three's caches would change what three does with the next object.

	/**
	 * The version of a material or a geometry now: it is looked at again whenever user code may have run.
	 *
	 * @param {WeakMap} notes - The notes of materials or geometries.
	 * @param {Material|BufferGeometry} of - The material or geometry.
	 * @return {Object} Its note.
	 */
	getNote( notes, of ) {

		let note = notes.get( of );

		if ( note === undefined ) {

			const made = note = { epoch, version: 0, call: - 1, observer: null, wireframe: false, data: notes === _materialNotes ? this.createMaterialData( of ) : this.createGeometryData( of ) };
			if ( notes === _geometryNotes ) of.addEventListener( 'dispose', () => {

				made.version ++;

			} );
			if ( notes === _materialNotes ) this.sameTransforms( of, note.data );
			notes.set( of, note );

		}

		if ( note.epoch !== epoch ) {

			note.epoch = epoch;
			if ( ( notes === _materialNotes ? this.equalsMaterialData( of, note.data ) : this.equalsGeometryData( of, note.data ) ) === false ) note.version ++;
			if ( notes === _materialNotes && this.sameTransforms( of, note.data ) === false ) note.version ++;

		}

		return note;

	}

	/**
	 * Offset and the like count while `matrixAutoUpdate` is on, the matrix itself while it is off. three compares what counts now with what it noted last;
	 * a block that shows the other one is refreshed when its object moves.
	 *
	 * @param {Material} material - The material.
	 * @param {Object} data - Its data, in our notes.
	 * @return {boolean} Whether the same counts as the last time, for each of its textures.
	 */
	sameTransforms( material, { properties, values } ) {

		let same = true;

		for ( let i = 0; i < values.length; i ++ ) {

			const value = values[ i ];
			if ( value === null || value.transform === undefined ) continue;

			const auto = material[ properties[ i ] ].matrixAutoUpdate;
			if ( value.auto !== auto ) same = false;
			value.auto = auto;

		}

		return same;

	}

	/**
	 * The note of a material whose values are not in wasm memory.
	 *
	 * @param {Material} material - The material.
	 * @return {Object} Its note.
	 */
	materialNote( material ) {

		return this.getNote( _materialNotes, material );

	}

	geometryNote( geometry ) {

		return this.getNote( _geometryNotes, geometry );

	}

	/**
	 * Is the matrix all that has changed since the record was made? ( Or values of the material that are in wasm memory: src/wasm/recordValues.js )
	 *
	 * @param {RenderObject} renderObject - The render object.
	 * @param {Object} data - Its data.
	 * @param {Array<Object>} lightsData - The lights now.
	 * @return {boolean} Whether it is.
	 */
	movedOnly( renderObject, data, lightsData ) {

		const { record } = data, { material, geometry, scene, context, _record: r } = renderObject;

		if ( record.geometry !== geometry || record.width !== context.width || record.height !== context.height || record.outputTarget !== data.outputTarget ) return false;
		if ( r.lendable && wasLent( material ) ) return false;
		if ( r.row !== null && valuesSame( r, record.materialStructure ) === false ) return false;
		if ( r.row === null && this.getNote( _materialNotes, material ).version !== record.materialVersion ) return false;
		if ( this.getNote( _geometryNotes, geometry ).version !== record.geometryVersion ) return false;

		if ( this.sameInstances( renderObject.object, record ) === false ) return false;
		if ( record.lights.length !== lightsData.length ) return false;

		for ( let i = 0; i < lightsData.length; i ++ ) {

			const a = record.lights[ i ], b = lightsData[ i ];
			if ( a.map !== b.map || a.cacheVersion !== b.cacheVersion || a.shadowMapWidth !== b.shadowMapWidth || a.shadowMapHeight !== b.shadowMapHeight ) return false;

		}

		return record.environment === scene.environment && ( scene.environment === null ||
			( record.environmentIntensity === scene.environmentIntensity && record.environmentRotation.equals( scene.environmentRotation ) && record.environmentVersion === this.getTextureData( scene.environment )._version ) );

	}

	/**
	 * three would refresh the object: does the kernel know all that this would change?
	 *
	 * @param {RenderObject} renderObject - The render object.
	 * @param {Object} data - Its data.
	 * @param {Array<Object>} lightsData - The lights now.
	 * @param {number} renderId - The current render ID.
	 * @return {boolean} Whether it does.
	 */
	known( renderObject, data, lightsData, renderId ) {

		if ( recordSynced( this, renderObject, renderId ) && this.movedOnly( renderObject, data, lightsData ) && recordTextures( renderObject ) ) {

			const r = renderObject._record;
			if ( r.row !== null ) valuesTurn( r ); else recordTransforms( renderObject );
			return true;

		}

		return false;

	}

	/**
	 * three looks at an attribute once in each render call, at the first object with it. If user code changes one after that, it is uploaded in the next:
	 * so that look must be made for moved objects too.
	 *
	 * @param {RenderObject} renderObject - The render object.
	 * @param {number} call - The render call.
	 * @return {boolean} Whether it is the first of these nodes, with this geometry, in this call.
	 */
	firstOfGeometry( renderObject, call ) {

		const note = this.getNote( _geometryNotes, renderObject.geometry ), { wireframe } = renderObject.material;
		if ( note.call === call && note.observer === this && note.wireframe === wireframe ) return false;

		note.call = call; note.observer = this; note.wireframe = wireframe;
		return true;

	}

	/**
	 * The object's own part of what a record is good for: its instance data and, for a sprite, its center.
	 *
	 * @param {Object3D} object - The object.
	 * @param {Object} record - The notes made when it was learned.
	 * @return {boolean} Whether they are the same.
	 */
	sameInstances( object, record ) {

		if ( object.isSprite === true ) return record.centerX === object.center.x && record.centerY === object.center.y;
		if ( object.isInstancedMesh !== true ) return true;

		const { instanceMatrix, instanceColor } = object;
		return object.morphTexture === null && record.instanceMatrix === instanceMatrix && record.instanceMatrixVersion === instanceMatrix.version &&
			record.instanceColor === instanceColor && ( instanceColor === null || record.instanceColorVersion === instanceColor.version );

	}

	noteInstances( object, record ) {

		if ( object.isSprite === true ) { record.centerX = object.center.x; record.centerY = object.center.y; }
		if ( object.isInstancedMesh !== true ) return;

		record.instanceMatrix = object.instanceMatrix; record.instanceMatrixVersion = object.instanceMatrix.version;
		record.instanceColor = object.instanceColor; record.instanceColorVersion = object.instanceColor === null ? 0 : object.instanceColor.version;

	}

	/**
	 * three's look at the attributes, for an object that is not refreshed whole. Instance data are the object's own: another one's look does not cover them.
	 *
	 * @param {RenderObject} renderObject - The render object.
	 */
	lookAtAttributes( renderObject ) {

		const first = this.firstOfGeometry( renderObject, renderObject.renderer.info.render.calls );
		if ( first || renderObject.object.isInstancedMesh === true ) renderObject._geometries.updateForRender( renderObject );

	}

	/**
	 * An object in a shadow map: its material has a node of three's, so three refreshes every object at every draw. The block has the two matrices
	 * and numbers of the material; if they are known, what is left of the refresh is the look at the attributes.
	 *
	 * @param {RenderObject} renderObject - The render object.
	 * @param {NodeFrame} nodeFrame - The current node frame.
	 * @return {number} The refresh type.
	 */
	shadowTurn( renderObject, nodeFrame ) {

		const turn = recordTurn( renderObject );
		if ( turn === ASK ) { recordForget( renderObject ); return RenderObjectRefreshType.FULL; }

		const { record } = this.renderObjects.get( renderObject ), { geometry, object } = renderObject;

		if ( recordSynced( this, renderObject, nodeFrame.renderId ) && record.geometry === geometry && this.needsVelocity( nodeFrame.renderer ) === false &&
			this.getNote( _geometryNotes, geometry ).version === record.geometryVersion && this.sameInstances( object, record ) && recordScalars( renderObject ) ) {

			if ( turn === MOVED ) return MATRIX;
			this.lookAtAttributes( renderObject );
			recordSame( renderObject );
			recordShows( renderObject );
			return RenderObjectRefreshType.NONE;

		}

		if ( turn === MOVED ) recordRefuse( renderObject ); else recordTakeBack( renderObject );
		return RenderObjectRefreshType.FULL;

	}

	learnShadow( renderObject ) {

		let data = this.renderObjects.get( renderObject ); // ( three makes none for a material with nodes )
		if ( data === undefined ) this.renderObjects.set( renderObject, data = { worldMatrix: new Matrix4(), worldStamp: - 1, record: {} } );
		if ( recordLearn( renderObject, this.refreshUniforms, data, null, renderObject.renderer.backend ) === false ) return;

		const { record } = data, { geometry } = renderObject;
		record.geometry = geometry;
		record.geometryVersion = this.getNote( _geometryNotes, geometry ).version;
		this.noteInstances( renderObject.object, record );

	}

	/**
	 * three has refreshed an object: from here the kernel may answer for it.
	 *
	 * @param {RenderObject} renderObject - The render object.
	 * @param {number} before - The epoch when the refresh began.
	 * @param {boolean} [late=false] - Whether three has found nothing to refresh ( `recordLearn` ).
	 */
	learn( renderObject, before, late = false ) {

		if ( epoch !== before || this.hasAnimation ) return;
		if ( this.hasNode ) { if ( renderObject.material.isShadowPassMaterial === true ) this.learnShadow( renderObject ); return; }

		const data = this.renderObjects.get( renderObject ), { material, geometry, scene, context } = renderObject;
		if ( data === undefined ) return;

		if ( recordLearn( renderObject, this.refreshUniforms, data, material, renderObject.renderer.backend, late ) === false ) return;

		let { record } = data;
		if ( record === undefined ) record = data.record = { environmentRotation: new Euler() };

		const { row } = renderObject._record;
		if ( row !== null ) record.materialStructure = row.structure; else record.materialVersion = this.getNote( _materialNotes, material ).version;
		this.noteInstances( renderObject.object, record );
		record.geometry = geometry;
		record.geometryVersion = this.getNote( _geometryNotes, geometry ).version;
		record.width = context.width; record.height = context.height; record.outputTarget = data.outputTarget;
		record.lights = this.getLightsData( renderObject.lightsNode.getBuiltinLights(), [] );
		record.environment = scene.environment;

		if ( scene.environment !== null ) {

			record.environmentIntensity = scene.environmentIntensity;
			record.environmentRotation.copy( scene.environmentRotation );
			record.environmentVersion = this.getTextureData( scene.environment )._version;

		}

	}

	/**
	 * All that movedOnly() and recordTextures() compare for an object the kernel answers for, except what is its own or its material's:
	 * objects with the same notes may be answered for together ( src/wasm/batch.js ).
	 *
	 * @param {RenderObject} renderObject - The render object.
	 * @return {?Array} The notes, in an array that is used again; null if there are none.
	 */
	notesOf( renderObject ) {

		const data = this.renderObjects.get( renderObject ), record = data?.record, r = renderObject._record;
		if ( this.hasNode ) { // in a shadow map: shadowTurn()

			if ( record === undefined || r.disposed !== disposedTextures ) return null;
			_notes.length = 0; _notes.push( this, record.geometry, record.geometryVersion );
			return _notes;

		}

		if ( record === undefined || record.lights === undefined || r.lendable || record.outputTarget !== data.outputTarget || ( r.disposed !== disposedTextures ) ) return null;
		if ( r.row !== null && r.row.structure !== record.materialStructure ) return null; // the material has changed in a way that three does not see: its next refresh shows it

		const n = _notes, { environment: e } = record; n.length = 0;
		n.push( this, record.geometry, record.geometryVersion, record.width, record.height, record.outputTarget, e );
		if ( e !== null ) { const { x, y, z, order } = record.environmentRotation; n.push( record.environmentIntensity, record.environmentVersion, x, y, z, order ); }
		for ( const l of record.lights ) n.push( l.map, l.cacheVersion, l.shadowMapWidth, l.shadowMapHeight );
		for ( const b of r.textures ) n.push( b.texture, b.version );
		for ( const u of r.numbers ) n.push( r.binding.values[ u.offset ] );

		return n;

	}

	/**
	 * Returns the lights data for the given material lights.
	 *
	 * @param {Array<Light>} materialLights - The material lights.
	 * @param {Array<Object>} lights - The target array that receives the lights data.
	 * @return {Array<Object>} The lights data for the given material lights.
	 */
	getLightsData( materialLights, lights ) {

		lights.length = 0;

		for ( const light of materialLights ) {

			let data = null;

			if ( light.isSpotLight === true && light.map !== null ) {

				// only add lights that have a map

				data = { map: light.map.version, cacheVersion: this.getTextureData( light.map )._version };

			}

			if ( light.castShadow === true && light.shadow !== undefined ) {

				// resizing a shadow map recreates its textures so the bindings
				// of all related render objects must be updated

				if ( data === null ) data = {};

				data.shadowMapWidth = light.shadow.mapSize.width;
				data.shadowMapHeight = light.shadow.mapSize.height;

			}

			if ( data !== null ) lights.push( data );

		}

		return lights;

	}

	/**
	 * Returns the lights for the given lights node and render ID.
	 *
	 * @param {LightsNode} lightsNode - The lights node.
	 * @param {number} renderId - The render ID.
	 * @return {Array<Object>} The lights for the given lights node and render ID.
	 */
	getLights( lightsNode, renderId ) {

		let cached = _lightsCache.get( lightsNode );

		if ( cached === undefined ) {

			cached = { renderId: - 1, lightsData: [] };
			_lightsCache.set( lightsNode, cached );

		}

		if ( cached.renderId === renderId ) {

			return cached.lightsData;

		}

		cached.renderId = renderId;
		this.getLightsData( lightsNode.getBuiltinLights(), cached.lightsData );

		return cached.lightsData;

	}

	/**
	 * The same, if somebody has asked in this render. To ask earlier than three does would be seen: lights may change after that.
	 *
	 * @param {LightsNode} lightsNode - The lights node.
	 * @param {number} renderId - The render ID.
	 * @return {?Array<Object>} The lights, or null.
	 */
	lightsAsked( lightsNode, renderId ) {

		const cached = _lightsCache.get( lightsNode );
		return cached !== undefined && cached.renderId === renderId ? cached.lightsData : null;

	}

	// 3rs: what `equals` does once per render, for the notes of src/wasm/bundles.js. Return the version.

	materialOnce( material, renderId ) {

		const data = this.getMaterialData( material );
		if ( data._renderId !== renderId ) { data._renderId = renderId; if ( this.equalsMaterialData( material, data ) === false ) data._version ++; }
		return data._version;

	}

	geometryOnce( geometry, renderId ) {

		const data = this.getGeometryData( geometry );
		if ( data._renderId !== renderId ) { data._renderId = renderId; if ( this.equalsGeometryData( geometry, data ) === false ) data._version ++; }
		return data._version;

	}

	/**
	 * Returns `true` if a vertex buffer or the index of the given render object
	 * has been disposed since the last check.
	 *
	 * @param {RenderObject} renderObject - The render object.
	 * @param {Object} renderObjectData - The cached render object data.
	 * @return {boolean} Whether attributes of the render object have been disposed or not.
	 */
	hasDisposedAttributes( renderObject, renderObjectData ) {

		const attributes = renderObject._geometries.attributes;

		for ( const vertexBuffer of renderObject.getVertexBuffers() ) {

			if ( attributes.has( vertexBuffer ) === false ) return true;

		}

		const index = renderObject.getIndex();

		if ( index !== null && attributes.has( index ) === false ) return true;

		renderObjectData.attributesDisposeVersion = attributes.disposeVersion;

		return false;

	}

	/**
	 * Checks if the given render object requires a refresh.
	 *
	 * @param {RenderObject} renderObject - The render object.
	 * @param {NodeFrame} nodeFrame - The current node frame.
	 * @return {number} The refresh type, see {@link RenderObjectRefreshType}.
	 */
	needsRefresh( renderObject, nodeFrame ) {

		if ( this.hasNode ) { // 3rs: three refreshes it whole

			if ( renderObject.material.isShadowPassMaterial !== true ) return nodesTurn( renderObject, nodeFrame );
			if ( renderObject._record !== null ) return this.shadowTurn( renderObject, nodeFrame );

		}

		if ( this.hasNode || this.hasAnimation || this.hasDynamicInstancing( renderObject.object ) || this.firstInitialization( renderObject ) || this.needsVelocity( nodeFrame.renderer ) )
			return RenderObjectRefreshType.FULL;

		const { renderId } = nodeFrame;

		let refreshType = RenderObjectRefreshType.NONE;

		// shared UBOs are potentially never updated when objects don't change. Below block
		// make sure these UBOs are updated at least once.

		if ( this.renderId !== renderId ) {

			this.renderId = renderId;

			// no early out here. instead, use the equals() code path below so the internal cache state gets synched

			refreshType = RenderObjectRefreshType.SHARED;

		}

		// bindings might refer to per-target resources so a target switch needs a full refresh

		const renderObjectData = this.getRenderObjectData( renderObject );
		const outputTarget = this.getOutputTarget( nodeFrame.renderer );

		if ( renderObjectData.outputTarget !== outputTarget ) {

			renderObjectData.outputTarget = outputTarget;

			refreshType = RenderObjectRefreshType.FULL;

		}

		const attributes = renderObject._geometries.attributes;

		// re-upload disposed attributes. checked before the static early out since other geometries can destroy shared buffers

		if ( renderObjectData.attributesDisposeVersion !== attributes.disposeVersion ) {

			if ( this.hasDisposedAttributes( renderObject, renderObjectData ) ) refreshType = RenderObjectRefreshType.FULL;

		}

		const isStatic = renderObject.object.static === true;
		const isBundle = renderObject.bundle !== null && renderObject.bundle.static === true && renderObjectData.version === renderObject.bundle.version;

		if ( isStatic || isBundle )
			return refreshType;

		const lightsData = this.getLights( renderObject.lightsNode, renderId );

		// 3rs: the kernel says whether the object has moved ( src/wasm/record.js )

		const turn = recordTurn( renderObject );

		if ( turn === ASK ) recordForget( renderObject );

		if ( turn === MOVED ) { // three looks at nothing else then

			if ( refreshType === RenderObjectRefreshType.NONE && this.known( renderObject, renderObjectData, lightsData, renderId ) ) return MATRIX;

			recordRefuse( renderObject );
			this.equalsWorld( renderObject.object, renderObjectData );

			return RenderObjectRefreshType.FULL;

		}

		if ( this.equals( renderObject, lightsData, renderId, turn === SAME ) === false ) {

			// what three's refresh would write is then known to the kernel, if it has the material's values

			if ( turn === SAME && refreshType === RenderObjectRefreshType.NONE && renderObject._record.row !== null && this.known( renderObject, renderObjectData, lightsData, renderId ) ) return MATRIX;

			if ( turn === SAME ) renderObject._record.gain --; // it was of no use
			refreshType = RenderObjectRefreshType.FULL;

		}

		return refreshType;

	}

}

export default NodeMaterialObserver;
