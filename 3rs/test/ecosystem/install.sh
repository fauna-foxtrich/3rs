#!/bin/sh
# install.sh DIR: the pinned libraries, in a folder outside the repository, without running their install scripts and without this shell's environment.
set -e
mkdir -p "$1/home"; cd "$1"
[ -f package.json ] || echo '{"name":"eco","private":true,"type":"module"}' > package.json
env -i PATH="$PATH" HOME="$1/home" ${NPM_PROXY:+env https_proxy=$NPM_PROXY http_proxy=$NPM_PROXY} npm install --ignore-scripts --no-audit --no-fund --legacy-peer-deps -E three@0.187.0 react@19.3.1 react-dom@19.3.1 @react-three/fiber@9.8.2 @react-three/drei@10.7.9 \
	@react-three/postprocessing@3.2.2 vue@3.5.48 @tresjs/core@5.13.0 svelte@5.63.0 @threlte/core@8.7.0 three-mesh-bvh@0.10.1 postprocessing@6.39.6 camera-controls@3.1.2 troika-three-text@0.54.0 three-stdlib@2.36.1 \
	three-bvh-csg@0.0.19 @pixiv/three-vrm@3.7.0 three.quarks@0.18.0 3d-force-graph@1.81.7 globe.gl@2.46.2 cannon-es@0.20.0 cannon-es-debugger@1.0.0 @dimforge/rapier3d-compat@0.21.0 @three.ez/instanced-mesh@0.3.16 \
	n8ao@2.1.2 meshline@3.3.1 three-custom-shader-material@6.4.0 gsap@3.15.1 three-spritetext@1.10.0 3d-tiles-renderer@0.5.5 three-gpu-pathtracer@0.0.31 esbuild@0.28.2 \
	@react-three/rapier@2.2.0 @react-spring/three@10.1.2 @theatre/core@0.7.2 aframe@1.8.0
