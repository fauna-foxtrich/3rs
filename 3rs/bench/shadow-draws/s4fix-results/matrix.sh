#!/bin/bash
cd ~/3rs/s4fix
for sc in moving:10000:shadow static:50000:shadow static:10000 moving:10000 multi:10000 mixed:10000 unique:10000 static:10000:shadow; do
 STOCK=1 ./run.sh m 2 $sc t1bc t1e7 tFix2
done
touch res/matrix.done
