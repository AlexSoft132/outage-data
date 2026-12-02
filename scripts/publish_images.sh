#!/usr/bin/env bash
# Публікує намальовані картинки в гілку images одним комітом (історія не накопичується).
# Використання: publish_images.sh <remote-url> <каталог-з-новими-картинками> <робочий-каталог>
set -euo pipefail
REMOTE="$1"; OUT="$2"; WORK="$3"
[ -d "$OUT" ] || { echo "Немає нових картинок"; exit 0; }
rm -rf "$WORK"; mkdir -p "$WORK"; cd "$WORK"
git init -q
git remote add origin "$REMOTE"
# беремо поточний вміст гілки images (щоб зберегти картинки інших черг), без історії
if git fetch -q --depth 1 origin images 2>/dev/null; then git checkout -q FETCH_HEAD -- .; fi
cp -r "$OUT"/. .
git symbolic-ref HEAD refs/heads/squashed
git add -A
git -c user.name="github-actions[bot]" -c user.email="41898282+github-actions[bot]@users.noreply.github.com" commit -q -m "images $(date -u +%FT%TZ)"
git push -q -f origin squashed:images
echo "Опубліковано: $(git ls-files | wc -l) файлів"
