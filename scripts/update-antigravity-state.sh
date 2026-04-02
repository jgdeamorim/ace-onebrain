#!/bin/bash
# Update .antigravity/onebrain-state.json with latest git info
# Run after commits: ./scripts/update-antigravity-state.sh

STATE=".antigravity/onebrain-state.json"
cd "$(dirname "$0")/.." || exit 1

# Get latest commits
COMMITS=$(git log --oneline -10 --format='{"hash":"%h","msg":"%s"}' | paste -sd',' | sed 's/^/[/;s/$/]/')

# Get timestamp
TS=$(date -u +%Y-%m-%dT%H:%M:%SZ)

# Update using python
python3 << PYEOF
import json
with open("$STATE") as f:
    state = json.load(f)

state["updated_at"] = "$TS"
state["commits_today"] = $COMMITS

with open("$STATE", "w") as f:
    json.dump(state, f, indent=2, ensure_ascii=False)

print(f"Updated {len(state['commits_today'])} commits, ts={state['updated_at']}")
PYEOF
