<script>
	import * as THREE from 'three';
	import { Canvas } from '@threlte/core';
	import ManyInner from './ManyInner.svelte';
	let { store, n, mat } = $props();
</script>
<Canvas dpr={ 1 } createRenderer={ canvas => ( store.renderer = new THREE.WebGLRenderer( { canvas, antialias: false } ) ) }><ManyInner { store } { n } { mat } /></Canvas>
