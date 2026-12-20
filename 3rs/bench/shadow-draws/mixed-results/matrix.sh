#!/bin/bash
cd ~/3rs/mixed
for sc in mixed:10000 static:10000 moving:10000 unique:10000 static:10000:shadow moving:10000:shadow multi:10000 mixed:50000; do
 ./run2.sh m 2 $sc ../three-r187 t5d1e133 tF
done
touch res/matrix.done
