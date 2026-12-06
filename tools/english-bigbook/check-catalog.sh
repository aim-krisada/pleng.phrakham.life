#!/bin/bash
# wait until catalog.json on the live site is newer than the given time
old="$1"
for i in $(seq 1 40); do
  at=$(curl -s "https://pleng.phrakham.life/catalog.json?x=$RANDOM" | python3 -c "import json,sys;print(json.load(sys.stdin)['at'])")
  if [ "$at" != "$old" ]; then echo "NEW $at"; exit 0; fi
  sleep 15
done
echo "STILL OLD $at"
