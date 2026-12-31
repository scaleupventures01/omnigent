#!/bin/bash
# Saves the Linux server's read-only status record for serve-statusline.mjs.
# launchd runs this once a minute (com.calvin.omni-linux-record) and never starts a second copy
# while one is running. It uses only Apple programs because macOS blocks other programs, such as
# node, from the local network when they run in the background.
# A failed read leaves the last file alone. The service judges age by the record's own time.
set -u
umask 077
HOST="${OMNI_LINUX_RECORD_HOST:-}" # no default because this repository is public
KEY="${OMNI_LINUX_RECORD_KEY:-$HOME/.ssh/steward_svr_read_ed25519}"
FILE="${OMNI_LINUX_RECORD_FILE:-$HOME/.claude/statusline-linux.json}"
SSH="${OMNI_LINUX_RECORD_SSH:-/usr/bin/ssh}"
TIMEOUT_S="${OMNI_LINUX_RECORD_TIMEOUT_S:-20}"

fail() {
  echo "$(date '+%Y-%m-%d %H:%M:%S %Z') Linux record not updated: $1" >&2
  exit 1
}

[ -n "$HOST" ] || fail "OMNI_LINUX_RECORD_HOST is not set"
tmp=$(mktemp "$FILE.tmp.XXXXXX") || fail "cannot write beside $FILE"
pid=
cleanup() {
  [ -z "$pid" ] || kill -9 "$pid" 2>/dev/null
  rm -f "$tmp" "$tmp.err"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

"$SSH" -n -o BatchMode=yes -o IdentitiesOnly=yes -o ConnectTimeout=15 -i "$KEY" "$HOST" read-record \
  >"$tmp" 2>"$tmp.err" &
pid=$!
# macOS has no timeout program.
deadline=$((SECONDS + TIMEOUT_S))
while kill -0 "$pid" 2>/dev/null; do
  [ "$SECONDS" -lt "$deadline" ] || fail "no answer in $TIMEOUT_S s"
  sleep 0.2
done
wait "$pid"
status=$?
pid=
[ "$status" -eq 0 ] || fail "ssh exit $status: $(tail -n 1 "$tmp.err")"
/usr/bin/jq -es 'length == 1 and (.[0] | type == "object")' "$tmp" >/dev/null 2>&1 || fail "the answer is not a JSON record"
mv -f "$tmp" "$FILE" || fail "cannot replace $FILE"
