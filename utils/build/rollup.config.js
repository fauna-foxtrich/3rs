import MagicString from 'magic-string';
import wasmAsync from '../../3rs/build/wasm-async.mjs'; // 3rs: the built files fetch the wasm modules (3rs/reports/async.md)

function glsl() {

	return {

		transform( code, id ) {

			if ( /\.glsl.js$/.test( id ) === false ) return;

			code = new MagicString( code );

			code.replace( /\/\* glsl \*\/\`(.*?)\`/sg, function ( match, p1 ) {

				return JSON.stringify(
					p1
						.trim()
						.replace( /\r/g, '' )
						.replace( /[ \t]*\/\/.*\n/g, '' ) // remove //
						.replace( /[ \t]*\/\*[\s\S]*?\*\//g, '' ) // remove /* */
						.replace( /\n{2,}/g, '\n' ) // # \n+ to \n
				);

			} );

			return {
				code: code.toString(),
				map: code.generateMap()
			};

		}

	};

}

function header() {

	return {

		renderChunk( code ) {

			code = new MagicString( code );

			code.prepend( `/**
 * @license
 * Copyright 2010-2026 Three.js Authors
 * SPDX-License-Identifier: MIT
 */\n` );

			return {
				code: code.toString(),
				map: code.generateMap()
			};

		}

	};

}

// 3rs, a spike: what src/renderers/auto/attach.js fetches are the built files beside it. Left to Rollup, it would cut the files anew around them
function auto() {

	const built = { './gpu.js': './three.auto.js' };
	return { resolveDynamicImport: ( what, from ) => /auto[\\/]attach\.js$/.test( from ) && built[ what ] ? { id: built[ what ], external: true } : null,
		resolveId: ( what, from ) => what === '../../Three.WebGPU.js' && from !== undefined && /auto[\\/]gpu\.js$/.test( from ) ? { id: './three.webgpu.js', external: true } : null };

}

/**
 * @type {Array<import('rollup').RollupOptions>}
 */
const builds = [
	{
		input: {
			'three.core.js': 'src/Three.Core.js',
			'three.module.js': 'src/Three.js',
			'three.nodes.js': 'src/Three.Nodes.js',
			'three.webgpu.js': 'src/Three.WebGPU.js',
			'three.auto.js': 'src/renderers/auto/gpu.js', // 3rs, a spike: fetched by three.module.js when __3RS.auto is set
			'three.tsl.js': 'src/Three.TSL.js',
		},
		plugins: [
			auto(),
			glsl(),
			header(),
			wasmAsync()
		],
		preserveEntrySignatures: 'allow-extension',
		output: [
			{
				format: 'esm',
				dir: 'build',
				minifyInternalExports: false,
				entryFileNames: '[name]',
			}
		]
	}
];

export default builds;
