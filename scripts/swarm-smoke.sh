#!/usr/bin/env bash
# deploy/swarm/stack.yml on this Docker engine (RFC-0047 §10; .github/workflows/docker.yml):
# secrets from the image, the stack with two instances, health, the first owner and a publish live
# on the next request through the routing mesh: that the services come up and work together. Turns swarm mode on if it is off, and off again at the end (then only).
#
#   scripts/swarm-smoke.sh <image ref, e.g. cloudhal:local> [--port <n>]
set -euo pipefail
image=${1:?usage: scripts/swarm-smoke.sh <image> [--port <n>]}
port=58787
[ "${2:-}" = "--port" ] && port=${3:?}
root=$(cd "$(dirname "$0")/.." && pwd)
stack="chsmoke$$"
work=$(mktemp -d)
started_swarm=no
# Every network call and docker command is bounded (#306): a port that accepts a connection and
# never answers, or a docker command that waits on the engine, fails the run with the state below
# instead of hanging until the job's timeout cancels it with nothing printed.
http() { curl --connect-timeout 5 --max-time 15 "$@"; }
d() { timeout 120 docker "$@"; }
step() { echo "✓ $*"; }
fail() {
  echo "✗ $*" >&2
  {
    echo "--- services"
    timeout 30 docker service ls || true
    for svc in cloudhal seaweedfs; do
      echo "--- tasks: ${stack}_$svc"
      timeout 30 docker service ps "${stack}_$svc" --no-trunc || true
      echo "--- logs: ${stack}_$svc"
      timeout 30 docker service logs --tail 80 --timestamps "${stack}_$svc" || true
    done
    echo "--- containers"
    timeout 30 docker ps -a --filter "label=com.docker.stack.namespace=$stack" || true
    echo "--- health, verbose (IPv4 and localhost)"
    curl -v --connect-timeout 5 --max-time 10 "http://127.0.0.1:$port/api/health" 2>&1 | tail -20 || true
    curl -v --connect-timeout 5 --max-time 10 "http://localhost:$port/api/health" 2>&1 | tail -20 || true
  } >&2
  exit 1
}
cleanup() {
  timeout 60 docker stack rm "$stack" || true
  for i in $(seq 1 30); do
    [ -z "$(timeout 20 docker ps -q --filter "label=com.docker.stack.namespace=$stack")" ] && break
    sleep 2
  done
  timeout 30 docker secret ls --format '{{.Name}}' | grep '^cloudhal_' | xargs -r timeout 30 docker secret rm >/dev/null || true
  timeout 60 docker volume rm cloudhal-data-1 cloudhal-data-2 cloudhal-data-3 "${stack}_cloudhal-store" >/dev/null 2>&1 || true
  if [ "$started_swarm" = yes ]; then timeout 60 docker swarm leave --force || true; fi
  rm -rf "$work"
}
trap cleanup EXIT

if [ "$(d info --format '{{.Swarm.LocalNodeState}}')" != active ]; then
  d swarm init >/dev/null
  started_swarm=yes
fi
if d secret ls --format '{{.Name}}' | grep -q '^cloudhal_'; then
  echo "this swarm already has cloudhal_* secrets: run the smoke test on a scratch engine" >&2
  started_swarm=no
  exit 1
fi
d node update --label-add cloudhal.store=true "$(d node ls --format '{{.Self}} {{.ID}}' | awk '$1=="true"{print $2}')" >/dev/null
d run --rm "$image" secrets > "$work/secrets.env"
timeout 120 "$root/deploy/swarm/create-secrets.sh" < "$work/secrets.env" >/dev/null
set -a
# shellcheck disable=SC1091
. "$work/secrets.env"
set +a
local_tag="ghcr.io/cloudhal-dev/cloudhal:smoke-$$"
d tag "$image" "$local_tag"
CLOUDHAL_TAG="smoke-$$" CLOUDHAL_PORT=$port CLOUDHAL_SITE_PORT=$((port + 1)) CLOUDHAL_SITE_NAME="Smoke Site" \
  timeout 120 docker stack deploy -c "$root/deploy/swarm/stack.yml" "$stack" || fail "docker stack deploy"
studio="http://localhost:$port"
site="http://127.0.0.1:$((port + 1))"
for i in $(seq 1 90); do
  replicas=$(d service ls --filter "name=${stack}_cloudhal" --format '{{.Replicas}}')
  health=$(http -s -o /dev/null -w '%{http_code}' "$studio/api/health" || true)
  [ "$replicas" = "2/2" ] && [ "$health" = 200 ] && break
  # Progress, so a slow start shows where it is.
  [ $((i % 10)) = 0 ] && echo "… ${i}: replicas $replicas, health ${health:-none}"
  [ "$i" = 90 ] && fail "the stack did not come up within the wait (replicas $replicas, health ${health:-none})"
  sleep 3
done
step "two instances and the store are up"
for i in $(seq 1 60); do
  [ "$(http -s -o /dev/null -w '%{http_code}' "$site/" || true)" = 503 ] && break
  [ "$i" = 60 ] && fail "the site never answered its 503 before the first publish"
  sleep 2
done
pw=$(openssl rand -hex 12)
code=$(http -s -c "$work/jar" -o /dev/null -w '%{http_code}' "$studio/api/auth/sign-up/email" -H "origin: $studio" \
  -H 'content-type: application/json' -H "x-cloudhal-setup-token: $CLOUDHAL_SETUP_TOKEN" \
  -d "{\"name\":\"Smoke Owner\",\"email\":\"owner@example.com\",\"password\":\"$pw\"}")
[ "$code" = 200 ] || fail "sign-up of the first owner ($code)"
code=$(http -s -b "$work/jar" -o /dev/null -w '%{http_code}' -X POST "$studio/api/sites/$CLOUDHAL_SITE_ID/snapshots" \
  -H "origin: $studio" -H 'content-type: application/json' -d '{"publish":true}')
[ "$code" = 201 ] || fail "publish ($code)"
for i in 1 2 3 4; do http -s "$site/" | grep -q "<title>Smoke Site</title>" || fail "the site after the publish"; done
step "the owner signed up; a publish is live on the next request through the routing mesh"

timeout 60 docker rmi "$local_tag" >/dev/null 2>&1 || true
echo
echo "Swarm smoke test passed."
