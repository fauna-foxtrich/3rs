### Speed, copy mode (default), one fresh page per operation

| operation | 10k stock | 10k organ | x | 1M stock | 1M organ | x | 5M stock | 5M organ | x | crossings |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| computeBoundingBox | 0.051 | 0.010 | 5.1 | 5.65 | 1.03 | 5.5 | 28.1 | 5.30 | 5.3 | 1 |
| computeBoundingSphere | 0.087 | 0.019 | 4.7 | 8.85 | 1.90 | 4.7 | 44.3 | 9.75 | 4.5 | 1 |
| computeVertexNormals (indexed) | 1.33 | 0.208 | 6.4 | 136 | 22.3 | 6.1 | 667 | 115 | 5.8 | 1 |
| computeVertexNormals (non-indexed) | 0.125 | 0.049 | 2.5 | 12.5 | 5.05 | 2.5 | 63.1 | 23.9 | 2.6 | 1 |
| normalizeNormals | 0.057 | 0.027 | 2.1 | 5.65 | 2.75 | 2.1 | 28.7 | 13.7 | 2.1 | 1 |
| attribute.applyMatrix4 | 0.078 | 0.037 | 2.1 | 7.90 | 3.90 | 2.0 | 39.3 | 19.1 | 2.1 | 1 |
| attribute.applyNormalMatrix | 0.088 | 0.038 | 2.3 | 8.95 | 3.97 | 2.3 | 44.7 | 19.6 | 2.3 | 1 |
| attribute.transformDirection | 0.088 | 0.044 | 2.0 | 8.95 | 4.57 | 2.0 | 44.8 | 22.2 | 2.0 | 1 |
| geometry.applyMatrix4 (position+normal, with bounds) | 0.303 | 0.108 | 2.8 | 36.2 | 10.9 | 3.3 | 168 | 55.1 | 3.0 | 4 |
| computeTangents | 2.06 | 0.245 | 8.4 | 246 | 26.0 | 9.5 | 1265 | 127 | 9.9 | 1 |
| toNonIndexed | 0.161 | 0.049 | 3.3 | 16.1 | 5.65 | 2.8 | 83.1 | 28.4 | 2.9 | 4 |
| mergeVertices | 4.20 | 0.471 | 8.9 | 459 | 57.0 | 8.1 | 2514 | 339 | 7.4 | 5 |
| mergeGeometries | 0.303 | 0.088 | 3.4 | 27.4 | 6.35 | 4.3 | 147 | 30.1 | 4.9 | 1 |
| toTrianglesDrawMode (strip) | 0.135 | 0.029 | 4.7 | 13.1 | 2.55 | 5.1 | 68.6 | 12.2 | 5.6 | 1 |
| new PlaneGeometry | 0.392 | 0.064 | 6.2 | 34.9 | 8.00 | 4.4 | 208 | 38.4 | 5.4 | 1 |
| new BoxGeometry | 0.918 | 0.067 | 13.7 | 92.1 | 7.80 | 11.8 | 496 | 39.1 | 12.7 | 1 |
| new SphereGeometry | 0.729 | 0.081 | 9.0 | 60.2 | 9.40 | 6.4 | 327 | 44.1 | 7.4 | 1 |

### The data question: organ ms per mode (stock for reference)

| operation | n | stock JS | copy (default) | arena, three-born arrays | arena, user arrays | stock JS over arena arrays |
|---|---:|---:|---:|---:|---:|---:|
| computeBoundingBox | 10k | 0.051 | 0.010 | 0.008 | 0.010 | 0.057 |
| computeBoundingBox | 1M | 5.65 | 1.03 | 0.750 | 1.08 | 5.45 |
| computeBoundingBox | 5M | 28.1 | 5.30 | 3.77 | 5.55 | 27.3 |
| computeBoundingSphere | 10k | 0.087 | 0.019 | 0.017 | 0.020 | 0.093 |
| computeBoundingSphere | 1M | 8.85 | 1.90 | 1.67 | 2.02 | 9.35 |
| computeBoundingSphere | 5M | 44.3 | 9.75 | 8.35 | 10.2 | 46.3 |
| computeVertexNormals (indexed) | 10k | 1.33 | 0.208 | 0.204 | 0.217 | 1.31 |
| computeVertexNormals (indexed) | 1M | 136 | 22.3 | 21.2 | 21.6 | 134 |
| computeVertexNormals (indexed) | 5M | 667 | 115 | 105 | 108 | 677 |
| computeVertexNormals (non-indexed) | 10k | 0.125 | 0.049 | 0.042 | 0.040 | 0.133 |
| computeVertexNormals (non-indexed) | 1M | 12.5 | 5.05 | 4.13 | 3.97 | 12.9 |
| computeVertexNormals (non-indexed) | 5M | 63.1 | 23.9 | 18.0 | 19.8 | 65.3 |
| normalizeNormals | 10k | 0.057 | 0.027 | 0.021 | 0.026 | 0.056 |
| normalizeNormals | 1M | 5.65 | 2.75 | 2.04 | 2.77 | 5.55 |
| normalizeNormals | 5M | 28.7 | 13.7 | 10.2 | 13.6 | 27.9 |
| attribute.applyMatrix4 | 10k | 0.078 | 0.037 | 0.032 | 0.037 | 0.076 |
| attribute.applyMatrix4 | 1M | 7.90 | 3.90 | 3.10 | 3.83 | 7.70 |
| attribute.applyMatrix4 | 5M | 39.3 | 19.1 | 15.7 | 18.8 | 38.6 |
| attribute.applyNormalMatrix | 10k | 0.088 | 0.038 | 0.032 | 0.038 | 0.086 |
| attribute.applyNormalMatrix | 1M | 8.95 | 3.97 | 3.17 | 3.80 | 8.60 |
| attribute.applyNormalMatrix | 5M | 44.7 | 19.6 | 16.0 | 19.2 | 43.8 |
| attribute.transformDirection | 10k | 0.088 | 0.044 | 0.038 | 0.043 | 0.087 |
| attribute.transformDirection | 1M | 8.95 | 4.57 | 3.77 | 4.40 | 8.70 |
| attribute.transformDirection | 5M | 44.8 | 22.2 | 18.8 | 22.3 | 43.3 |
| geometry.applyMatrix4 (position+normal, with bounds) | 10k | 0.303 | 0.108 | 0.090 | 0.104 | 0.306 |
| geometry.applyMatrix4 (position+normal, with bounds) | 1M | 36.2 | 10.9 | 8.90 | 10.4 | 30.3 |
| geometry.applyMatrix4 (position+normal, with bounds) | 5M | 168 | 55.1 | 43.4 | 53.6 | 150 |
| computeTangents | 10k | 2.06 | 0.245 | 0.220 | 0.230 | 2.00 |
| computeTangents | 1M | 246 | 26.0 | 22.2 | 23.8 | 231 |
| computeTangents | 5M | 1265 | 127 | 113 | 116 | 1216 |
| toNonIndexed | 10k | 0.161 | 0.049 | 0.024 | 0.027 | 0.136 |
| toNonIndexed | 1M | 16.1 | 5.65 | 3.83 | 2.68 | 14.9 |
| toNonIndexed | 5M | 83.1 | 28.4 | 78.2 | 78.6 | 104 |
| mergeVertices | 10k | 4.20 | 0.471 | 0.467 | 0.468 | 4.27 |
| mergeVertices | 1M | 459 | 57.0 | 61.0 | 60.1 | 431 |
| mergeVertices | 5M | 2514 | 339 | 336 | 328 | 2567 |
| mergeGeometries | 10k | 0.303 | 0.088 | 0.080 | 0.079 | 0.276 |
| mergeGeometries | 1M | 27.4 | 6.35 | 5.00 | 5.30 | 31.7 |
| mergeGeometries | 5M | 147 | 30.1 | 25.1 | 26.8 | 137 |
| toTrianglesDrawMode (strip) | 10k | 0.135 | 0.029 | 0.028 | 0.025 | 0.129 |
| toTrianglesDrawMode (strip) | 1M | 13.1 | 2.55 | 2.60 | 2.04 | 16.1 |
| toTrianglesDrawMode (strip) | 5M | 68.6 | 12.2 | 10.0 | 9.90 | 89.2 |
| new PlaneGeometry | 10k | 0.392 | 0.064 | 0.050 | 0.030 | 0.381 |
| new PlaneGeometry | 1M | 34.9 | 8.00 | 2.80 | 2.80 | 37.9 |
| new PlaneGeometry | 5M | 208 | 38.4 | 203 | 218 | 208 |
| new BoxGeometry | 10k | 0.918 | 0.067 | 0.051 | 0.032 | 0.910 |
| new BoxGeometry | 1M | 92.1 | 7.80 | 2.90 | 94.6 | 96.2 |
| new BoxGeometry | 5M | 496 | 39.1 | 507 | 506 | 516 |
| new SphereGeometry | 10k | 0.729 | 0.081 | 0.065 | 0.045 | 0.700 |
| new SphereGeometry | 1M | 60.2 | 9.40 | 4.00 | 3.83 | 68.0 |
| new SphereGeometry | 5M | 327 | 44.1 | 357 | 328 | 358 |

### How much stock JS moves with JIT state (ms at 1M; the organ column is the copy-mode kernel path in the same page)

| operation | stock, fresh pages (min .. max of 3) | stock, shared page (final) | stock, shared page (first run) | organ, fresh | organ, shared (final) | organ, shared (first run) |
|---|---:|---:|---:|---:|---:|---:|
| computeBoundingBox | 5.65 .. 5.70 | 6.45 | - | 1.03 | 1.10 | - |
| computeBoundingSphere | 8.85 .. 8.85 | 10.3 | - | 1.90 | 2.02 | - |
| computeVertexNormals (indexed) | 136 .. 141 | 209 | - | 22.3 | 22.9 | - |
| computeVertexNormals (non-indexed) | 12.5 .. 13.9 | 18.8 | - | 5.05 | 5.05 | - |
| normalizeNormals | 5.65 .. 6.00 | 6.35 | - | 2.75 | 2.77 | - |
| attribute.applyMatrix4 | 7.90 .. 8.05 | 8.55 | - | 3.90 | 3.80 | - |
| attribute.applyNormalMatrix | 8.95 .. 9.40 | 9.45 | - | 3.97 | 3.80 | - |
| attribute.transformDirection | 8.95 .. 9.35 | 9.60 | - | 4.57 | 4.60 | - |
| geometry.applyMatrix4 (position+normal, with bounds) | 36.2 .. 36.6 | 35.0 | - | 10.9 | 11.0 | - |
| computeTangents | 246 .. 250 | 268 | - | 26.0 | 26.0 | - |
| toNonIndexed | 16.1 .. 17.0 | 17.0 | - | 5.65 | 5.65 | - |
| mergeVertices | 459 .. 462 | 464 | - | 57.0 | 55.4 | - |
| mergeGeometries | 27.4 .. 35.5 | 35.5 | - | 6.35 | 6.30 | - |
| toTrianglesDrawMode (strip) | 13.1 .. 16.7 | 14.9 | - | 2.55 | 2.57 | - |
| new PlaneGeometry | 34.9 .. 41.2 | 44.8 | - | 8.00 | 7.80 | - |
| new BoxGeometry | 92.1 .. 99.2 | 86.1 | - | 7.80 | 7.85 | - |
| new SphereGeometry | 60.2 .. 73.4 | 70.4 | - | 9.40 | 9.40 | - |

### Stock at 5M across the fresh pages (ms)

| operation | copy page | arena page (user arrays) |
|---|---:|---:|
| computeBoundingBox | 28.6 | 28.1 |
| computeBoundingSphere | 44.3 | 44.4 |
| computeVertexNormals (indexed) | 701 | 667 |
| computeVertexNormals (non-indexed) | 69.5 | 63.1 |
| normalizeNormals | 29.6 | 28.7 |
| attribute.applyMatrix4 | 40.4 | 39.3 |
| attribute.applyNormalMatrix | 46.3 | 44.7 |
| attribute.transformDirection | 46.6 | 44.8 |
| geometry.applyMatrix4 (position+normal, with bounds) | 168 | 181 |
| computeTangents | 1308 | 1265 |
| toNonIndexed | 85.8 | 83.1 |
| mergeVertices | 2584 | 2514 |
| mergeGeometries | 153 | 147 |
| toTrianglesDrawMode (strip) | 69.1 | 68.6 |
| new PlaneGeometry | 208 | 224 |
| new BoxGeometry | 496 | 510 |
| new SphereGeometry | 336 | 327 |

### Crossover (copy mode, fresh page per operation): microseconds per call, stock / organ


copy mode

| operation | wins from | 12 | 24 | 48 | 96 | 192 | 384 | 768 | 1536 | 3072 | 6144 | 12288 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| computeBoundingBox | 48 | 0.08 / 0.15 | 0.14 / 0.16 | 0.26 / 0.18 | 0.52 / 0.22 | 1.17 / 0.29 | 2.23 / 0.46 | 4.39 / 0.80 | 8.78 / 1.47 | 17.74 / 2.87 | 35.71 / 6.15 | 71.94 / 12.23 |
| computeBoundingSphere | 24 | 0.14 / 0.15 | 0.26 / 0.17 | 0.47 / 0.22 | 0.93 / 0.30 | 1.78 / 0.47 | 3.41 / 0.80 | 7.23 / 1.48 | 13.52 / 2.83 | 27.58 / 5.64 | 54.95 / 11.61 | 111.11 / 23.36 |
| computeVertexNormals (indexed) | 12 | 1.42 / 0.85 | 2.88 / 1.07 | 5.80 / 1.50 | 12.42 / 2.57 | 25.32 / 4.62 | 50.78 / 8.64 | 103.09 / 17.04 | 210.42 / 34.13 | 429.17 / 68.75 | 875.00 / 138.36 | 1750.00 / 277.78 |
| computeVertexNormals (non-indexed) | 12 | 0.78 / 0.62 | 0.81 / 0.67 | 1.15 / 0.79 | 1.90 / 0.98 | 3.09 / 1.41 | 5.67 / 2.39 | 11.07 / 4.59 | 22.60 / 8.55 | 44.80 / 14.82 | 88.60 / 30.89 | 175.44 / 59.06 |
| normalizeNormals | 48 | 0.08 / 0.19 | 0.16 / 0.23 | 0.31 / 0.29 | 0.61 / 0.41 | 1.18 / 0.64 | 2.30 / 1.10 | 4.31 / 1.98 | 8.90 / 3.83 | 17.70 / 7.73 | 36.03 / 19.35 | 72.79 / 33.11 |
| attribute.applyMatrix4 | 48 | 0.07 / 0.22 | 0.20 / 0.27 | 0.38 / 0.35 | 0.75 / 0.52 | 1.49 / 0.87 | 2.88 / 1.52 | 5.65 / 2.74 | 11.41 / 5.49 | 22.78 / 10.96 | 45.66 / 26.70 | 93.46 / 45.66 |
| attribute.applyNormalMatrix | 48 | 0.11 / 0.21 | 0.24 / 0.27 | 0.47 / 0.35 | 0.94 / 0.53 | 1.81 / 0.88 | 3.51 / 1.55 | 7.04 / 3.04 | 13.90 / 5.58 | 28.37 / 11.34 | 56.50 / 26.80 | 113.64 / 46.73 |
| attribute.transformDirection | 48 | 0.12 / 0.23 | 0.24 / 0.28 | 0.46 / 0.39 | 0.94 / 0.60 | 1.82 / 0.99 | 3.48 / 1.74 | 6.99 / 3.33 | 14.01 / 6.44 | 28.25 / 13.10 | 57.14 / 30.03 | 114.77 / 54.64 |
| geometry.applyMatrix4 (position+normal, with bounds) | 24 | 0.71 / 0.77 | 1.38 / 0.91 | 2.61 / 1.14 | 5.19 / 1.65 | 10.27 / 2.59 | 19.84 / 4.47 | 39.06 / 8.14 | 79.20 / 15.73 | 158.73 / 33.79 | 318.75 / 76.15 | 643.75 / 130.26 |
| computeTangents | 12 | 2.22 / 1.04 | 4.52 / 1.32 | 8.91 / 1.83 | 19.22 / 2.99 | 38.87 / 5.36 | 77.39 / 10.73 | 155.56 / 21.78 | 315.63 / 38.26 | 650.00 / 75.76 | 1300.00 / 153.03 | 2600.00 / 303.03 |
| toNonIndexed | 192 | 1.08 / 1.93 | 1.05 / 1.95 | 1.53 / 1.98 | 2.00 / 2.12 | 3.00 / 2.42 | 5.86 / 3.36 | 12.87 / 6.00 | 24.21 / 9.94 | 45.93 / 16.48 | 92.38 / 30.28 | 183.33 / 58.96 |
| mergeVertices | 12 | 3.90 / 3.78 | 3.86 / 3.73 | 11.68 / 4.85 | 23.60 / 7.01 | 51.58 / 10.24 | 124.69 / 18.28 | 280.56 / 36.76 | 566.67 / 68.53 | 1200.00 / 135.62 | 2475.00 / 285.71 | 5250.00 / 561.11 |
| mergeGeometries | 48 | 2.11 / 2.25 | 2.45 / 3.39 | 3.81 / 2.90 | 4.97 / 3.28 | 7.20 / 4.08 | 12.16 / 5.81 | 24.42 / 9.66 | 48.51 / 16.38 | 96.19 / 29.05 | 184.00 / 51.19 | 336.67 / 100.00 |
| toTrianglesDrawMode (strip) | 12 | 0.44 / 0.27 | 0.78 / 0.51 | 1.28 / 0.57 | 1.95 / 0.71 | 3.40 / 0.97 | 5.85 / 1.54 | 11.29 / 2.54 | 22.48 / 4.93 | 45.07 / 9.24 | 86.32 / 17.92 | 170.18 / 35.32 |
| new PlaneGeometry | 24 | 2.01 / 2.33 | 2.80 / 2.53 | 3.60 / 2.64 | 5.15 / 3.03 | 8.71 / 3.74 | 17.24 / 5.31 | 35.06 / 8.45 | 63.06 / 13.18 | 121.95 / 21.73 | 219.57 / 42.08 | 445.45 / 76.72 |
| new BoxGeometry | 12 | 3.99 / 2.66 | 3.91 / 2.60 | 6.82 / 2.90 | 10.51 / 3.09 | 22.41 / 4.16 | 37.08 / 5.16 | 75.38 / 8.24 | 143.48 / 13.29 | 291.43 / 23.79 | 550.00 / 41.05 | 1155.56 / 77.95 |
| new SphereGeometry | 12 | 3.76 / 3.00 | 3.64 / 3.07 | 6.52 / 3.55 | 10.41 / 4.04 | 14.72 / 4.67 | 29.08 / 6.48 | 58.68 / 10.65 | 107.61 / 17.73 | 221.74 / 28.40 | 400.00 / 51.32 | 792.31 / 100.00 |

arena mode

| operation | wins from | 12 | 24 | 48 | 96 | 192 | 384 | 768 | 1536 | 3072 | 6144 | 12288 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| computeBoundingBox | 24 | 0.08 / 0.10 | 0.15 / 0.11 | 0.28 / 0.13 | 0.56 / 0.17 | 1.09 / 0.24 | 2.08 / 0.38 | 4.11 / 0.67 | 8.26 / 1.24 | 16.81 / 2.43 | 33.22 / 4.74 | 67.57 / 9.47 |
| computeBoundingSphere | 12 | 0.15 / 0.12 | 0.27 / 0.15 | 0.49 / 0.19 | 0.97 / 0.27 | 1.87 / 0.43 | 3.58 / 0.73 | 7.02 / 1.36 | 14.31 / 2.63 | 28.45 / 5.22 | 57.14 / 10.39 | 114.94 / 20.75 |
| computeVertexNormals (indexed) | 12 | 1.37 / 0.64 | 2.67 / 0.85 | 5.34 / 1.30 | 11.21 / 2.27 | 23.02 / 4.28 | 46.48 / 7.78 | 96.19 / 15.94 | 192.31 / 32.26 | 392.31 / 64.94 | 800.00 / 130.26 | 1600.00 / 263.16 |
| computeVertexNormals (non-indexed) | 12 | 0.72 / 0.53 | 0.79 / 0.57 | 1.12 / 0.67 | 1.79 / 0.86 | 3.11 / 1.22 | 5.52 / 2.06 | 10.75 / 3.79 | 21.15 / 7.22 | 42.02 / 14.06 | 83.33 / 27.25 | 168.33 / 46.30 |
| normalizeNormals | 24 | 0.06 / 0.11 | 0.15 / 0.14 | 0.29 / 0.19 | 0.58 / 0.29 | 1.12 / 0.50 | 2.17 / 0.87 | 4.32 / 1.69 | 8.69 / 3.24 | 17.36 / 6.52 | 34.62 / 13.01 | 70.92 / 25.98 |
| attribute.applyMatrix4 | 24 | 0.06 / 0.14 | 0.18 / 0.18 | 0.36 / 0.25 | 0.72 / 0.42 | 1.39 / 0.72 | 2.69 / 1.30 | 5.35 / 2.50 | 10.74 / 4.91 | 21.76 / 9.89 | 43.48 / 19.17 | 86.09 / 37.93 |
| attribute.applyNormalMatrix | 24 | 0.11 / 0.13 | 0.23 / 0.18 | 0.44 / 0.26 | 0.89 / 0.42 | 1.73 / 0.74 | 3.31 / 1.33 | 6.59 / 2.54 | 13.27 / 5.05 | 27.03 / 10.11 | 53.48 / 20.08 | 108.70 / 39.92 |
| attribute.transformDirection | 24 | 0.08 / 0.14 | 0.22 / 0.20 | 0.43 / 0.29 | 0.88 / 0.48 | 1.69 / 0.85 | 3.27 / 1.55 | 6.51 / 2.99 | 13.15 / 5.92 | 27.35 / 11.88 | 53.19 / 23.52 | 106.38 / 47.17 |
| geometry.applyMatrix4 (position+normal, with bounds) | 24 | 0.43 / 0.55 | 0.83 / 0.66 | 1.55 / 0.88 | 3.11 / 1.33 | 5.96 / 2.18 | 11.41 / 3.81 | 22.85 / 7.13 | 45.91 / 13.78 | 92.42 / 27.65 | 186.79 / 55.56 | 371.43 / 109.89 |
| computeTangents | 12 | 2.18 / 0.80 | 4.36 / 1.04 | 8.43 / 1.50 | 18.08 / 2.50 | 36.51 / 4.46 | 72.50 / 8.31 | 147.06 / 16.61 | 300.00 / 33.45 | 611.76 / 67.57 | 1233.33 / 138.36 | 2480.00 / 272.97 |
| toNonIndexed | null | 1.10 / 1.52 | 1.10 / 1.61 | 1.53 / 1.54 | 1.98 / 1.57 | 2.94 / 1.79 | 5.51 / 2.23 | 11.83 / 3.92 | 22.19 / 7.10 | 41.74 / 13.37 | 83.78 / 107.78 | 168.97 / 202.13 |
| mergeVertices | 12 | 4.01 / 3.86 | 4.02 / 3.67 | 11.65 / 4.83 | 23.73 / 6.29 | 50.81 / 9.39 | 118.92 / 17.07 | 275.76 / 35.48 | 550.00 / 66.89 | 1166.67 / 132.00 | 2480.00 / 275.00 | 5000.00 / 566.67 |
| mergeGeometries | 24 | 2.33 / 2.48 | 2.54 / 2.47 | 3.14 / 2.81 | 4.55 / 3.21 | 7.22 / 4.11 | 12.60 / 5.75 | 24.48 / 9.68 | 46.34 / 16.52 | 92.59 / 28.40 | 175.00 / 51.08 | 327.59 / 102.15 |
| toTrianglesDrawMode (strip) | 12 | 0.76 / 0.44 | 0.84 / 0.47 | 1.12 / 0.55 | 2.02 / 0.69 | 3.56 / 0.97 | 5.92 / 1.45 | 11.74 / 2.56 | 24.40 / 4.71 | 46.24 / 8.99 | 86.41 / 16.17 | 160.34 / 35.00 |
| new PlaneGeometry | null | 2.05 / 1.71 | 2.29 / 1.74 | 2.99 / 1.86 | 4.70 / 2.08 | 8.02 / 2.48 | 16.77 / 3.15 | 32.70 / 5.75 | 58.65 / 9.29 | 111.11 / 16.11 | 230.95 / 260.53 | 430.43 / 459.09 |
| new BoxGeometry | null | 3.60 / 2.03 | 3.62 / 2.00 | 6.45 / 2.18 | 10.24 / 2.30 | 21.87 / 2.92 | 37.76 / 3.59 | 74.36 / 5.96 | 146.30 / 10.03 | 300.00 / 17.48 | 547.06 / 32.24 | 1111.11 / 1133.33 |
| new SphereGeometry | null | 3.71 / 2.52 | 3.62 / 2.59 | 6.02 / 2.75 | 10.33 / 3.20 | 14.81 / 3.60 | 29.31 / 4.99 | 59.52 / 8.23 | 106.98 / 13.01 | 215.00 / 23.82 | 390.91 / 64.56 | 738.46 / 757.14 |

diff.json: 1318 cases, 0 failed, NaN payload differences 0, Chrome/159.0.8154.108, kernel calls 2368, copied in 847 MB, out 510 MB

diff-arena.json: 1318 cases, 0 failed, NaN payload differences 2, Chrome/159.0.8154.108, kernel calls 2368, copied in 836 MB, out 199 MB

diff-big.json: 352 cases, 0 failed, NaN payload differences 0, Chrome/159.0.8154.108, kernel calls 458, copied in 12264 MB, out 7617 MB
