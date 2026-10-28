#!/usr/bin/env bash
# Open an SSH tunnel from this Mac to the Postgres on `deep`, for the "read from deep" Docker option.
#   localhost:55434  ->  deep 127.0.0.1:55433  (database dphe_4906_rel, read-only role dphe_viz_read)
# Containers reach it as host.docker.internal:55434. Leave this running; Ctrl-C closes the tunnel.
# See DOCKER.md.
set -euo pipefail

LOCAL_PORT=55434
REMOTE_PORT=55433

if lsof -nP -iTCP:"$LOCAL_PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "Port $LOCAL_PORT is already in use (is a tunnel already running?). Not starting another." >&2
  exit 1
fi

echo "Tunnel: 127.0.0.1:$LOCAL_PORT -> deep:127.0.0.1:$REMOTE_PORT (Postgres, dphe_4906_rel)."
echo "WARNING: this database holds real patient data. Ctrl-C to close the tunnel."
exec ssh -N \
  -o ExitOnForwardFailure=yes \
  -o ServerAliveInterval=30 -o ServerAliveCountMax=3 \
  -L 127.0.0.1:$LOCAL_PORT:127.0.0.1:$REMOTE_PORT deep
