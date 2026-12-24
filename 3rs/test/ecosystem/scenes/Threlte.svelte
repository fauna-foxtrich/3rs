<script>
	import * as THREE from 'three';
	import { Canvas } from '@threlte/core';
	import ThrelteInner from './ThrelteInner.svelte';
	let { store } = $props();
</script>
<Canvas dpr={ 1 } shadows={ THREE.PCFShadowMap } createRenderer={ canvas => ( store.renderer = new THREE.WebGLRenderer( { canvas, antialias: false } ) ) }><ThrelteInner { store } /></Canvas>
