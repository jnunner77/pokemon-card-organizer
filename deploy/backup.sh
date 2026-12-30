#!/usr/bin/env bash
# Copy the ledger's data (db.json, photos, daily copies, and the sign-in accounts, sessions and
# guest log, which the app's own copies never hold) out of the Docker volume into a dated archive
# on the host, keeping the newest $KEEP. Run from the repository root, e.g. from cron:
#   0 3 * * * cd ~/pokemon-card-organizer && deploy/backup.sh >> ~/binder-backup.log 2>&1
# An archive is kept only once it has been read through; a failed run says why and leaves nothing.
set -euo pipefail
cd "$(dirname "$0")/.."
DEST="${1:-$HOME/binder-backups}"
KEEP="${KEEP:-14}"
# Archives hold the collection and the sign-in accounts: only the owner may read them. Also tightens
# the folder and archives written before this was set (best effort: something we don't own never
# stops the new backup).
umask 077
mkdir -p "$DEST"
chmod 700 "$DEST" 2>/dev/null || true
find "$DEST" -maxdepth 1 -name 'binder-*.tar.gz*' -type f -exec chmod 600 {} + 2>/dev/null || true
# Left by runs that were killed. A day old, so never one another run is still writing.
find "$DEST" -maxdepth 1 -name 'binder-*.tar.gz.partial' -type f -mmin +1440 -delete 2>/dev/null || true
file="$DEST/binder-$(date -u +%Y%m%d-%H%M%S).tar.gz"
partial="$file.partial"
trap 'rm -f -- "$partial"' EXIT
# The reason goes last: the nightly job reports only the last two lines.
fail() { echo "Backup failed, nothing kept: $*" >&2; exit 1; }

# The app keeps writing while tar reads, and tar then warns and exits with 1. That's harmless: the
# app replaces db.json by renaming a finished file over it, so tar reads one whole version. Docker's
# own errors and a file cut short also exit with 1, so it's accepted only when tar gave one of these
# warnings and nothing else was said, apart from Compose's warnings (such as a variable that isn't set).
harmless='^tar: .*: [Ff]ile (changed as we read it|removed before we read it)$'
compose_warning='^(time="[^"]*" level=warning msg=|WARN\[[0-9]+\] )'
status=0
# Secrets (PriceCharting's token) live in their own volume; never copy them should they be under /data.
errors=$(docker compose exec -T binder tar czf - --exclude=./secrets -C /data . 2>&1 >"$partial") || status=$?
[ -z "$errors" ] || printf '%s\n' "$errors" >&2
other=$(grep -Ev -e "$harmless" -e "$compose_warning" <<<"$errors" || true)
if [ "$status" -ne 0 ]; then
  if [ "$status" -ne 1 ] || [ -n "$other" ] || ! grep -Eq "$harmless" <<<"$errors"; then
    reason=$(head -n 3 <<<"${other:-no other message from docker or tar}" | tr '\n' ' ')
    fail "copying /data ended with exit code $status: $reason"
  fi
fi
# Read it all the way through (gzip -t misses a tar that was cut short) and look for the ledger.
tar tzf "$partial" | awk '$0 == "./db.json" { found = 1 } END { exit !found }' ||
  fail "the archive is damaged or has no db.json"
mv "$partial" "$file"
echo "Wrote $file ($(du -h "$file" | cut -f1))"
ls -1t "$DEST"/binder-*.tar.gz 2>/dev/null | tail -n +"$((KEEP + 1))" | xargs -r rm --
