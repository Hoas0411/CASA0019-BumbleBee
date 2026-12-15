#!/usr/bin/env bash
# Tells the scoring service to use the real weather for Queen Elizabeth Olympic Park.
# Run by the systemd service right after the service starts; safe to run by hand too.
PORT="${PORT:-3055}"
for _ in $(seq 1 15); do
  if curl -fsS -m 10 -o /dev/null -X POST -H "Content-Type: application/json" \
       -d '{"mode":"live_qeop"}' "http://127.0.0.1:${PORT}/api/control"; then
    echo "scoring service switched to live weather"
    exit 0
  fi
  sleep 2
done
echo "could not reach the scoring service on port ${PORT}; it stays in its start-up mode"
exit 0
