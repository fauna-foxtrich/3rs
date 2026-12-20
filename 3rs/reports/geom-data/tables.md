### Speed, copy mode (default), one fresh page per operation

| operation | 10k stock | 10k organ | x | 1M stock | 1M organ | x | 5M stock | 5M organ | x | crossings |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| computeBoundingBox | 0.050 | 0.019 | 2.6 | 4.90 | 1.88 | 2.6 | 24.5 | 9.40 | 2.6 | 1 |
| computeBoundingSphere | 0.079 | 0.029 | 2.7 | 7.90 | 2.88 | 2.7 | 39.5 | 14.4 | 2.7 | 1 |
| computeVertexNormals (indexed) | 1.30 | 0.183 | 7.1 | 131 | 18.8 | 7.0 | 661 | 105 | 6.3 | 1 |
| computeVertexNormals (non-indexed) | 0.125 | 0.043 | 2.9 | 12.4 | 4.30 | 2.9 | 61.9 | 26.5 | 2.3 | 1 |
| normalizeNormals | 0.055 | 0.026 | 2.2 | 5.65 | 2.52 | 2.2 | 28.1 | 12.9 | 2.2 | 1 |
| attribute.applyMatrix4 | 0.076 | 0.035 | 2.2 | 7.70 | 3.40 | 2.3 | 38.5 | 17.0 | 2.3 | 1 |
| attribute.applyNormalMatrix | 0.087 | 0.037 | 2.4 | 8.80 | 3.70 | 2.4 | 44.2 | 18.4 | 2.4 | 1 |
| attribute.transformDirection | 0.088 | 0.037 | 2.4 | 8.90 | 3.73 | 2.4 | 44.2 | 18.4 | 2.4 | 1 |
| geometry.applyMatrix4 (position+normal, with bounds) | 0.300 | 0.120 | 2.5 | 31.0 | 12.0 | 2.6 | 155 | 59.0 | 2.6 | 4 |
| computeTangents | 1.98 | 0.309 | 6.4 | 239 | 38.0 | 6.3 | 1251 | 189 | 6.6 | 1 |
| toNonIndexed | 0.132 | 0.050 | 2.6 | 14.9 | 5.55 | 2.7 | 81.5 | 31.7 | 2.6 | 4 |
| mergeVertices | 3.87 | 0.542 | 7.1 | 432 | 63.4 | 6.8 | 2357 | 396 | 5.9 | 5 |
| mergeGeometries | 0.276 | 0.107 | 2.6 | 25.9 | 8.50 | 3.0 | 135 | 47.7 | 2.8 | 1 |
| toTrianglesDrawMode (strip) | 0.123 | 0.042 | 3.0 | 12.7 | 3.70 | 3.4 | 75.1 | 21.4 | 3.5 | 1 |
| new PlaneGeometry | 0.369 | 0.065 | 5.7 | 32.3 | 7.50 | 4.3 | 191 | 48.6 | 3.9 | 1 |
| new BoxGeometry | 0.836 | 0.055 | 15.2 | 89.3 | 7.15 | 12.5 | 475 | 49.8 | 9.5 | 1 |
| new SphereGeometry | 0.660 | 0.071 | 9.3 | 58.4 | 8.30 | 7.0 | 324 | 54.7 | 5.9 | 1 |

### The data question: organ ms per mode (stock for reference)

| operation | n | stock JS | copy, scratch released (default) | copy, scratch kept | arena, three-born arrays | arena, user arrays | stock JS over arena arrays |
|---|---:|---:|---:|---:|---:|---:|---:|
| computeBoundingBox | 10k | 0.050 | 0.019 | 0.019 | 0.017 | 0.019 | 0.055 |
| computeBoundingBox | 1M | 4.90 | 1.88 | 1.87 | 1.63 | 1.87 | 4.83 |
| computeBoundingBox | 5M | 24.5 | 9.40 | 9.45 | 7.90 | 9.10 | 24.2 |
| computeBoundingSphere | 10k | 0.079 | 0.029 | 0.029 | 0.027 | 0.029 | 0.090 |
| computeBoundingSphere | 1M | 7.90 | 2.88 | 2.88 | 2.65 | 2.88 | 8.95 |
| computeBoundingSphere | 5M | 39.5 | 14.4 | 14.3 | 13.1 | 14.4 | 45.1 |
| computeVertexNormals (indexed) | 10k | 1.30 | 0.183 | 0.181 | 0.175 | 0.172 | 1.29 |
| computeVertexNormals (indexed) | 1M | 131 | 18.8 | 18.8 | 17.7 | 17.9 | 130 |
| computeVertexNormals (indexed) | 5M | 661 | 105 | 93.5 | 88.0 | 89.8 | 655 |
| computeVertexNormals (non-indexed) | 10k | 0.125 | 0.043 | 0.042 | 0.032 | 0.034 | 0.127 |
| computeVertexNormals (non-indexed) | 1M | 12.4 | 4.30 | 4.20 | 3.60 | 3.37 | 12.5 |
| computeVertexNormals (non-indexed) | 5M | 61.9 | 26.5 | 20.8 | 18.0 | 16.9 | 62.0 |
| normalizeNormals | 10k | 0.055 | 0.026 | 0.026 | 0.020 | 0.026 | 0.055 |
| normalizeNormals | 1M | 5.65 | 2.52 | 2.55 | 2.04 | 2.43 | 5.55 |
| normalizeNormals | 5M | 28.1 | 12.9 | 12.9 | 10.2 | 12.9 | 27.9 |
| attribute.applyMatrix4 | 10k | 0.076 | 0.035 | 0.034 | 0.029 | 0.034 | 0.075 |
| attribute.applyMatrix4 | 1M | 7.70 | 3.40 | 3.40 | 2.88 | 3.53 | 7.60 |
| attribute.applyMatrix4 | 5M | 38.5 | 17.0 | 17.1 | 14.4 | 17.2 | 37.8 |
| attribute.applyNormalMatrix | 10k | 0.087 | 0.037 | 0.037 | 0.032 | 0.037 | 0.085 |
| attribute.applyNormalMatrix | 1M | 8.80 | 3.70 | 3.57 | 3.17 | 3.70 | 8.55 |
| attribute.applyNormalMatrix | 5M | 44.2 | 18.4 | 18.4 | 15.8 | 18.5 | 43.0 |
| attribute.transformDirection | 10k | 0.088 | 0.037 | 0.037 | 0.032 | 0.037 | 0.085 |
| attribute.transformDirection | 1M | 8.90 | 3.73 | 3.70 | 3.25 | 3.70 | 8.75 |
| attribute.transformDirection | 5M | 44.2 | 18.4 | 18.0 | 15.8 | 18.4 | 42.8 |
| geometry.applyMatrix4 (position+normal, with bounds) | 10k | 0.300 | 0.120 | 0.120 | 0.104 | 0.119 | 0.297 |
| geometry.applyMatrix4 (position+normal, with bounds) | 1M | 31.0 | 12.0 | 12.0 | 10.3 | 11.5 | 29.3 |
| geometry.applyMatrix4 (position+normal, with bounds) | 5M | 155 | 59.0 | 59.1 | 51.4 | 59.5 | 147 |
| computeTangents | 10k | 1.98 | 0.309 | 0.313 | 0.294 | 0.294 | 1.95 |
| computeTangents | 1M | 239 | 38.0 | 32.1 | 29.9 | 30.3 | 234 |
| computeTangents | 5M | 1251 | 189 | 158 | 150 | 150 | 1168 |
| toNonIndexed | 10k | 0.132 | 0.050 | 0.049 | 0.027 | 0.027 | 0.127 |
| toNonIndexed | 1M | 14.9 | 5.55 | 5.60 | 4.27 | 2.80 | 14.7 |
| toNonIndexed | 5M | 81.5 | 31.7 | 27.5 | 13.1 | 14.0 | 96.9 |
| mergeVertices | 10k | 3.87 | 0.542 | 0.544 | 0.526 | 0.520 | 3.97 |
| mergeVertices | 1M | 432 | 63.4 | 62.5 | 59.3 | 59.4 | 416 |
| mergeVertices | 5M | 2357 | 396 | 389 | 353 | 351 | 2242 |
| mergeGeometries | 10k | 0.276 | 0.107 | 0.115 | 0.100 | 0.097 | 0.262 |
| mergeGeometries | 1M | 25.9 | 8.50 | 8.40 | 7.25 | 7.15 | 32.3 |
| mergeGeometries | 5M | 135 | 47.7 | 40.3 | 35.2 | 34.6 | 134 |
| toTrianglesDrawMode (strip) | 10k | 0.123 | 0.042 | 0.040 | 0.038 | 0.037 | 0.120 |
| toTrianglesDrawMode (strip) | 1M | 12.7 | 3.70 | 3.57 | 3.55 | 2.95 | 14.6 |
| toTrianglesDrawMode (strip) | 5M | 75.1 | 21.4 | 18.4 | 14.7 | 14.7 | 72.8 |
| new PlaneGeometry | 10k | 0.369 | 0.065 | 0.056 | 0.045 | 0.023 | 0.364 |
| new PlaneGeometry | 1M | 32.3 | 7.50 | 7.05 | 2.18 | 2.18 | 39.7 |
| new PlaneGeometry | 5M | 191 | 48.6 | 34.8 | 11.0 | 10.9 | 207 |
| new BoxGeometry | 10k | 0.836 | 0.055 | 0.059 | 0.046 | 0.025 | 0.880 |
| new BoxGeometry | 1M | 89.3 | 7.15 | 7.10 | 2.32 | 2.30 | 95.6 |
| new BoxGeometry | 5M | 475 | 49.8 | 35.7 | 11.5 | 11.5 | 473 |
| new SphereGeometry | 10k | 0.660 | 0.071 | 0.074 | 0.058 | 0.037 | 0.662 |
| new SphereGeometry | 1M | 58.4 | 8.30 | 8.30 | 3.23 | 3.23 | 64.5 |
| new SphereGeometry | 5M | 324 | 54.7 | 39.9 | 15.9 | 16.0 | 318 |

### How much stock JS moves with JIT state (ms at 1M; the organ column is the copy-mode kernel path in the same page)

| operation | stock, fresh pages (min .. max of 3) | stock, shared page (final) | stock, shared page (first run) | organ, fresh | organ, shared (final) | organ, shared (first run) |
|---|---:|---:|---:|---:|---:|---:|
| computeBoundingBox | 4.90 .. 4.93 | 5.25 | 45.7 | 1.88 | 1.80 | 3.17 |
| computeBoundingSphere | 7.90 .. 12.3 | 8.80 | 64.7 | 2.88 | 2.80 | 4.50 |
| computeVertexNormals (indexed) | 131 .. 140 | 148 | 480 | 18.8 | 18.1 | 19.2 |
| computeVertexNormals (non-indexed) | 12.4 .. 13.2 | 25.8 | 64.3 | 4.30 | 4.07 | 33.5 |
| normalizeNormals | 5.65 .. 5.65 | 6.00 | 33.0 | 2.52 | 2.44 | 2.65 |
| attribute.applyMatrix4 | 7.70 .. 7.75 | 8.25 | 35.5 | 3.40 | 3.25 | 3.40 |
| attribute.applyNormalMatrix | 8.80 .. 8.95 | 9.20 | 47.8 | 3.70 | 3.53 | 3.70 |
| attribute.transformDirection | 8.90 .. 8.95 | 9.85 | 47.8 | 3.73 | 3.53 | 3.63 |
| geometry.applyMatrix4 (position+normal, with bounds) | 31.0 .. 35.7 | 32.3 | 194 | 12.0 | 11.4 | 14.7 |
| computeTangents | 239 .. 246 | 254 | 864 | 38.0 | 36.9 | 37.3 |
| toNonIndexed | 14.9 .. 15.4 | 15.9 | 15.9 | 5.55 | 5.50 | 5.50 |
| mergeVertices | 432 .. 463 | 419 | 443 | 63.4 | 62.2 | 66.2 |
| mergeGeometries | 25.9 .. 33.1 | 33.0 | 35.9 | 8.50 | 8.35 | 8.35 |
| toTrianglesDrawMode (strip) | 12.7 .. 15.6 | 14.0 | 15.9 | 3.70 | 3.60 | 3.73 |
| new PlaneGeometry | 32.3 .. 43.3 | 41.8 | - | 7.50 | 7.40 | - |
| new BoxGeometry | 89.3 .. 99.5 | 95.0 | - | 7.15 | 7.45 | - |
| new SphereGeometry | 58.4 .. 68.9 | 64.9 | - | 8.30 | 8.55 | - |

### Stock at 5M across the fresh pages (ms)

| operation | copy page | keep page | arena page (user arrays) |
|---|---:|---:|---:|
| computeBoundingBox | 111 | 111 | 24.5 |
| computeBoundingSphere | 45.2 | 44.9 | 39.5 |
| computeVertexNormals (indexed) | 691 | 696 | 661 |
| computeVertexNormals (non-indexed) | 66.7 | 68.4 | 61.9 |
| normalizeNormals | 28.8 | 29.3 | 28.1 |
| attribute.applyMatrix4 | 39.5 | 39.3 | 38.5 |
| attribute.applyNormalMatrix | 45.2 | 45.1 | 44.2 |
| attribute.transformDirection | 45.1 | 45.5 | 44.2 |
| geometry.applyMatrix4 (position+normal, with bounds) | 155 | 155 | 179 |
| computeTangents | 1265 | 1389 | 1251 |
| toNonIndexed | 81.5 | 82.1 | 84.3 |
| mergeVertices | 2357 | 2459 | 2516 |
| mergeGeometries | 149 | 150 | 135 |
| toTrianglesDrawMode (strip) | 75.1 | 81.1 | 76.2 |
| new PlaneGeometry | 211 | 211 | 191 |
| new BoxGeometry | 485 | 487 | 475 |
| new SphereGeometry | 337 | 324 | 325 |

### Crossover (copy mode, fresh page per operation): microseconds per call, stock / organ


copy mode

| operation | wins from | 12 | 24 | 48 | 96 | 192 | 384 | 768 | 1536 | 3072 | 6144 | 12288 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| computeBoundingBox | 48 | 0.07 / 0.16 | 0.14 / 0.19 | 0.26 / 0.23 | 0.50 / 0.31 | 0.96 / 0.46 | 1.83 / 0.78 | 3.60 / 1.45 | 7.31 / 2.77 | 15.42 / 5.43 | 29.12 / 11.37 | 60.36 / 23.52 |
| computeBoundingSphere | 24 | 0.15 / 0.18 | 0.27 / 0.22 | 0.50 / 0.29 | 0.98 / 0.42 | 1.86 / 0.68 | 3.63 / 1.18 | 7.19 / 2.29 | 14.37 / 4.54 | 29.85 / 8.86 | 58.48 / 17.84 | 116.28 / 35.36 |
| computeVertexNormals (indexed) | 12 | 1.41 / 0.81 | 2.88 / 0.94 | 5.41 / 1.28 | 11.57 / 2.10 | 23.63 / 3.67 | 49.29 / 6.96 | 97.12 / 13.88 | 201.96 / 27.56 | 408.00 / 55.37 | 823.08 / 110.00 | 1657.14 / 220.00 |
| computeVertexNormals (non-indexed) | 12 | 0.63 / 0.61 | 0.76 / 0.65 | 1.06 / 0.74 | 1.69 / 0.93 | 2.90 / 1.28 | 5.27 / 2.06 | 10.28 / 3.82 | 20.41 / 7.04 | 39.92 / 12.86 | 79.20 / 25.06 | 159.37 / 49.75 |
| normalizeNormals | 96 | 0.06 / 0.21 | 0.15 / 0.24 | 0.28 / 0.30 | 0.56 / 0.42 | 1.08 / 0.63 | 2.07 / 1.05 | 4.20 / 1.90 | 8.28 / 3.63 | 16.61 / 7.27 | 33.22 / 18.49 | 68.75 / 30.60 |
| attribute.applyMatrix4 | 96 | 0.07 / 0.24 | 0.18 / 0.28 | 0.35 / 0.36 | 0.71 / 0.51 | 1.35 / 0.83 | 2.63 / 1.43 | 5.14 / 2.55 | 10.51 / 4.94 | 21.06 / 9.82 | 42.79 / 23.19 | 85.59 / 40.79 |
| attribute.applyNormalMatrix | 48 | 0.07 / 0.24 | 0.22 / 0.28 | 0.42 / 0.37 | 0.84 / 0.54 | 1.65 / 0.87 | 3.19 / 1.50 | 6.36 / 2.76 | 12.55 / 5.32 | 25.52 / 10.77 | 50.76 / 24.94 | 103.06 / 44.30 |
| attribute.transformDirection | 48 | 0.08 / 0.25 | 0.22 / 0.30 | 0.42 / 0.37 | 0.85 / 0.54 | 1.61 / 0.88 | 3.17 / 1.48 | 6.19 / 2.74 | 12.39 / 5.28 | 25.00 / 10.75 | 50.51 / 25.52 | 101.01 / 43.23 |
| geometry.applyMatrix4 (position+normal, with bounds) | 48 | 0.41 / 0.86 | 0.79 / 0.99 | 1.50 / 1.24 | 2.98 / 1.79 | 6.11 / 2.80 | 11.66 / 4.87 | 23.00 / 8.94 | 46.51 / 17.43 | 93.40 / 36.67 | 188.68 / 80.65 | 377.78 / 140.85 |
| computeTangents | 12 | 2.09 / 1.05 | 4.19 / 1.40 | 8.34 / 2.05 | 17.83 / 3.40 | 36.00 / 6.25 | 72.59 / 12.53 | 146.38 / 26.18 | 302.94 / 47.14 | 617.65 / 93.40 | 1233.33 / 187.04 | 2520.00 / 370.37 |
| toNonIndexed | 192 | 1.09 / 1.74 | 1.01 / 1.71 | 1.40 / 1.76 | 1.79 / 1.88 | 2.64 / 2.18 | 4.94 / 3.08 | 10.37 / 5.30 | 20.25 / 9.15 | 38.40 / 16.12 | 77.60 / 30.40 | 153.97 / 57.47 |
| mergeVertices | 12 | 3.64 / 3.60 | 3.58 / 3.51 | 10.61 / 4.75 | 22.00 / 6.83 | 47.83 / 10.11 | 116.28 / 19.64 | 260.53 / 40.41 | 526.32 / 76.56 | 1090.00 / 155.38 | 2320.00 / 315.62 | 4733.33 / 637.50 |
| mergeGeometries | 48 | 2.07 / 2.15 | 2.31 / 2.35 | 2.81 / 2.60 | 4.08 / 3.08 | 6.53 / 4.03 | 11.11 / 6.20 | 21.72 / 10.34 | 42.79 / 18.55 | 86.21 / 33.94 | 166.67 / 62.50 | 312.50 / 125.64 |
| toTrianglesDrawMode (strip) | 12 | 0.44 / 0.30 | 0.86 / 0.55 | 1.49 / 0.69 | 2.11 / 0.89 | 3.41 / 1.27 | 5.43 / 1.91 | 11.03 / 3.70 | 23.17 / 6.88 | 42.92 / 13.49 | 84.35 / 26.34 | 167.24 / 52.11 |
| new PlaneGeometry | 48 | 1.84 / 2.31 | 2.53 / 2.56 | 3.17 / 2.62 | 4.99 / 3.05 | 8.43 / 3.77 | 17.38 / 5.42 | 33.90 / 8.18 | 62.58 / 12.28 | 121.95 / 21.48 | 217.39 / 37.16 | 433.33 / 75.63 |
| new BoxGeometry | 12 | 3.96 / 2.59 | 4.04 / 2.61 | 6.66 / 2.82 | 10.57 / 2.97 | 21.84 / 3.96 | 37.12 / 5.13 | 74.81 / 8.16 | 147.06 / 12.65 | 297.06 / 22.12 | 544.44 / 37.80 | 1133.33 / 72.79 |
| new SphereGeometry | 12 | 3.59 / 2.94 | 3.47 / 2.98 | 6.32 / 3.37 | 9.88 / 3.80 | 14.10 / 4.35 | 28.57 / 6.26 | 57.65 / 9.54 | 104.26 / 16.03 | 217.02 / 25.93 | 396.00 / 46.50 | 750.00 / 88.39 |

arena mode

| operation | wins from | 12 | 24 | 48 | 96 | 192 | 384 | 768 | 1536 | 3072 | 6144 | 12288 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| computeBoundingBox | 48 | 0.07 / 0.12 | 0.14 / 0.14 | 0.25 / 0.18 | 0.49 / 0.27 | 0.96 / 0.41 | 1.84 / 0.70 | 3.64 / 1.31 | 7.13 / 2.51 | 14.33 / 4.97 | 28.90 / 9.75 | 58.48 / 19.45 |
| computeBoundingSphere | 24 | 0.14 / 0.14 | 0.25 / 0.17 | 0.47 / 0.23 | 0.93 / 0.36 | 1.74 / 0.60 | 3.36 / 1.08 | 6.72 / 2.06 | 13.24 / 3.97 | 26.81 / 7.86 | 53.76 / 15.71 | 108.70 / 31.55 |
| computeVertexNormals (indexed) | 12 | 1.17 / 0.48 | 2.19 / 0.66 | 4.38 / 1.00 | 9.42 / 1.79 | 19.11 / 3.35 | 38.02 / 6.37 | 78.74 / 12.74 | 160.32 / 25.65 | 325.81 / 50.25 | 656.25 / 102.04 | 1325.00 / 206.00 |
| computeVertexNormals (non-indexed) | 12 | 0.57 / 0.36 | 0.65 / 0.39 | 0.96 / 0.46 | 1.60 / 0.64 | 2.79 / 0.94 | 5.04 / 1.49 | 9.97 / 3.00 | 19.20 / 5.06 | 40.16 / 11.33 | 79.53 / 19.00 | 153.03 / 38.98 |
| normalizeNormals | 24 | 0.05 / 0.09 | 0.15 / 0.12 | 0.27 / 0.17 | 0.55 / 0.27 | 1.05 / 0.46 | 2.05 / 0.83 | 4.04 / 1.56 | 8.20 / 3.08 | 16.28 / 6.18 | 32.89 / 12.19 | 66.23 / 24.44 |
| attribute.applyMatrix4 | 48 | 0.07 / 0.15 | 0.18 / 0.18 | 0.34 / 0.25 | 0.69 / 0.40 | 1.31 / 0.66 | 2.58 / 1.18 | 5.06 / 2.23 | 10.19 / 4.38 | 20.88 / 8.77 | 40.98 / 17.45 | 84.87 / 34.84 |
| attribute.applyNormalMatrix | 24 | 0.08 / 0.15 | 0.21 / 0.19 | 0.41 / 0.26 | 0.83 / 0.42 | 1.61 / 0.71 | 3.11 / 1.27 | 6.13 / 2.41 | 12.33 / 4.77 | 24.87 / 9.57 | 49.75 / 19.05 | 101.01 / 38.02 |
| attribute.transformDirection | 24 | 0.08 / 0.15 | 0.21 / 0.19 | 0.41 / 0.27 | 0.83 / 0.42 | 1.61 / 0.71 | 3.11 / 1.28 | 6.20 / 2.44 | 12.55 / 4.78 | 25.38 / 9.55 | 50.50 / 19.01 | 101.01 / 38.02 |
| geometry.applyMatrix4 (position+normal, with bounds) | 24 | 0.42 / 0.60 | 0.78 / 0.73 | 1.47 / 0.96 | 2.94 / 1.47 | 5.65 / 2.42 | 10.87 / 4.23 | 21.55 / 8.02 | 43.53 / 15.64 | 87.83 / 31.06 | 177.19 / 62.50 | 355.17 / 123.46 |
| computeTangents | 12 | 1.87 / 0.74 | 3.93 / 1.04 | 7.86 / 1.66 | 16.73 / 2.94 | 34.52 / 5.43 | 69.06 / 10.38 | 138.89 / 20.75 | 280.56 / 42.02 | 577.78 / 84.75 | 1155.56 / 171.19 | 2340.00 / 343.33 |
| toNonIndexed | 12 | 1.15 / 0.94 | 0.99 / 0.75 | 1.41 / 0.78 | 1.85 / 0.95 | 2.82 / 1.06 | 5.16 / 1.45 | 11.02 / 2.34 | 20.21 / 4.46 | 38.37 / 8.17 | 76.47 / 16.00 | 155.17 / 30.77 |
| mergeVertices | 192 | 3.63 / 3.85 | 3.65 / 3.22 | 10.60 / 50.40 | 22.19 / 24.90 | 48.22 / 26.54 | 119.18 / 40.76 | 262.16 / 51.72 | 531.58 / 83.72 | 1088.89 / 153.03 | 2300.00 / 315.62 | 4700.00 / 631.25 |
| mergeGeometries | 48 | 2.21 / 2.26 | 2.36 / 2.52 | 2.68 / 2.53 | 4.01 / 3.18 | 6.72 / 4.23 | 11.57 / 6.40 | 22.33 / 10.73 | 42.86 / 18.13 | 83.76 / 32.99 | 166.67 / 60.90 | 312.50 / 119.75 |
| toTrianglesDrawMode (strip) | 12 | 0.68 / 0.42 | 0.57 / 0.46 | 1.12 / 0.55 | 1.71 / 0.73 | 2.99 / 1.08 | 5.29 / 1.74 | 10.53 / 3.34 | 22.36 / 6.21 | 41.90 / 11.70 | 80.00 / 22.85 | 153.33 / 44.89 |
| new PlaneGeometry | 12 | 1.63 / 1.12 | 1.86 / 1.31 | 2.37 / 1.23 | 3.90 / 1.45 | 6.98 / 1.54 | 15.10 / 2.01 | 29.90 / 3.33 | 55.76 / 5.33 | 104.76 / 8.85 | 190.00 / 15.16 | 390.91 / 42.05 |
| new BoxGeometry | 12 | 3.29 / 1.24 | 3.19 / 1.24 | 5.65 / 1.31 | 9.33 / 1.40 | 20.06 / 2.19 | 34.07 / 2.28 | 68.80 / 3.78 | 133.82 / 5.68 | 270.59 / 9.88 | 510.53 / 16.61 | 1066.67 / 29.97 |
| new SphereGeometry | 12 | 3.27 / 1.79 | 2.92 / 1.78 | 5.47 / 1.97 | 9.01 / 2.20 | 12.88 / 2.32 | 25.70 / 3.26 | 53.66 / 5.11 | 96.67 / 7.92 | 197.73 / 13.51 | 366.67 / 23.76 | 707.14 / 43.72 |

### Copies and views in isolation (ms)

| Float32 x3 vertices | bytes | copy in | copy out | copy in, fresh wasm memory | ArrayBuffer.slice out | JS read loop heap / wasm-backed | JS write loop heap / wasm-backed | three accessors heap / wasm-backed |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 10k | 0.12 MB | 0.002 | 0.002 | 0.046 | 0.011 | 0.047 / 0.047 | 0.029 / 0.028 | 0.028 / 0.028 |
| 1M | 12.00 MB | 0.357 | 0.385 | 0.900 | 1.08 | 4.67 / 4.65 | 3.30 / 3.27 | 4.63 / 4.60 |
| 5M | 60.00 MB | 1.30 | 1.26 | 3.93 | 5.23 | 14.1 / 14.2 | 16.3 / 16.3 | 23.0 / 23.0 |

toResizableBuffer available: true; {"viewsSurviveGrow":true,"readHeap":2.8250000029802322,"readResizable":4.700000007947286}

diff.json: 1318 cases, 0 failed, NaN payload differences 0, Chrome/159.0.8154.108, kernel calls 2368, copied in 847 MB, out 510 MB

diff-arena.json: 1318 cases, 0 failed, NaN payload differences 0, Chrome/159.0.8154.108, kernel calls 2368, copied in 836 MB, out 199 MB

diff-big.json: 352 cases, 0 failed, NaN payload differences 0, Chrome/159.0.8154.108, kernel calls 458, copied in 12264 MB, out 7617 MB
