#!/bin/sh
# 3rs/upstream.sh TAG [UPSTREAM_CLONE]: the stock three.js release TAG as a commit of ours, on top of the release we follow now,
# and merged into the current branch (3rs/UPSTREAM.md). Stops at the conflicts; prints the commit for 3rs/stock.mjs.
#   UPSTREAM_CLONE  a clone of mrdoob/three.js that has TAG (shallow is fine; it is only read). Default /home/giblfiz/hearth/upstream-lottery/three
set -e
TAG=${1:?usage: 3rs/upstream.sh TAG [UPSTREAM_CLONE]}
UP=${2:-/home/giblfiz/hearth/upstream-lottery/three}
ROOT=$(git rev-parse --show-toplevel); cd "$ROOT"
PREV=$(sed -n "s/^export const STOCK_REF = '\([0-9a-f]*\)'.*/\1/p" 3rs/stock.mjs)
[ -n "$PREV" ] || { echo "no STOCK_REF in 3rs/stock.mjs" >&2; exit 1; }
git merge-base --is-ancestor "$PREV" HEAD || { echo "$PREV (the stock release now) is not an ancestor of HEAD" >&2; exit 1; }
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
mkdir "$TMP/tree"; git -C "$UP" archive "$TAG" | tar -x -C "$TMP/tree"
# the release's tree, every file as upstream has it (-f: our .gitignore does not apply), with the previous release as parent
TREE=$(GIT_INDEX_FILE="$TMP/index" GIT_WORK_TREE="$TMP/tree" sh -c 'git add -A -f . && git write-tree')
STOCK=$(git -c user.name=Fauna -c user.email=fauna@pottash.net commit-tree "$TREE" -p "$PREV" -m "$TAG (stock three.js, upstream tag $TAG's tree)")
echo "stock $TAG: $STOCK (parent $PREV). Put it in 3rs/stock.mjs (STOCK_REF, STOCK_REVISION) once the merge is committed."
# three-way: base = the previous stock release, ours = HEAD, theirs = the new release
git -c user.name=Fauna -c user.email=fauna@pottash.net merge --no-commit --no-ff "$STOCK" || true
echo "conflicts to resolve:"; git diff --name-only --diff-filter=U
