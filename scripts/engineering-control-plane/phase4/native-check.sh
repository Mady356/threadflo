#!/bin/sh
set -eu
umask 077

if [ "$1" = isolation ]; then
  exec node --input-type=module -e '
    import assert from "node:assert/strict";
    import { readFileSync, writeFileSync, existsSync } from "node:fs";
    import { networkInterfaces } from "node:os";
    import { connect } from "node:net";
    const outside = readFileSync("/input/canary-path", "utf8");
    assert.equal(process.getuid(), 65534);
    assert.throws(() => readFileSync(outside));
    assert.throws(() => writeFileSync("/input/canary-path", "blocked"));
    assert.throws(() => writeFileSync("/canary", "blocked"));
    assert.equal(existsSync("/var/run/docker.sock"), false);
    assert.equal(Object.keys(process.env).some(key => /KEY|TOKEN|SECRET|PASSWORD|SUPABASE|PROXY/i.test(key)), false);
    assert(Object.keys(networkInterfaces()).every(key => key === "lo"));
    const cannotReach = await new Promise(resolve => {
      const socket = connect({ host: "192.0.2.1", port: 9 });
      socket.on("error", () => resolve(true));
      socket.on("connect", () => { socket.destroy(); resolve(false); });
      socket.setTimeout(750, () => { socket.destroy(); resolve(true); });
    });
    assert(cannotReach);
    writeFileSync("/work/local", "isolated writable work");
    console.log(JSON.stringify({ uid: 65534, hostReadDenied: true, mountsReadOnly: true, loopbackOnly: true,
      egressDenied: true, noCredentials: true, noDockerSocket: true, workspaceWritable: true }));'
fi

mkdir -m 700 /work/repo
tar --no-overwrite-dir -xf /baseline.tar -C /work/repo
tar --no-overwrite-dir -xf /input/approved.tar -C /work/repo
cd /work/repo
cmp package-lock.json /opt/threadflo/package-lock.json
cmp package.json /opt/threadflo/package.json
ln -s /opt/threadflo/node_modules node_modules
export npm_config_cache=/tmp/threadflo-npm NEXT_TELEMETRY_DISABLED=1 GIT_CONFIG_NOSYSTEM=1
export NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:1 NEXT_PUBLIC_SUPABASE_ANON_KEY=engineering-fixture-anon SUPABASE_SERVICE_ROLE_KEY=engineering-fixture-service
export SATVASEEKR_APP_ENV=development
case "$1" in
  types) exec node --max-old-space-size=4096 node_modules/typescript/bin/tsc --noEmit --incremental false ;;
  lint) shift; exec node node_modules/eslint/bin/eslint.js --max-warnings 0 -- "$@" ;;
  control-room) exec npm run test:control-room ;;
  living-map)
    # The older approved fixture used fixed dates with the live 30-day window.
    # Apply the same test-only clock correction only to the exact historical file.
    fixture=$(sha256sum scripts/living-map-tests.ts)
    if [ "${fixture%% *}" = "66728909fa72fd92466a1c2aee83ed73bdfe85d6d581b47b85bc856e05f729b9" ]; then
      git apply --unidiff-zero /input/living-map-fixture-clock.patch
    fi
    exec npm run test:living-map
    ;;
  metrics) exec npm run test:living-map-metric-reads ;;
  engineering-context)
    baseline=$(cat /input/revision)
    git init -q
    git index-pack --stdin < /source.pack > /dev/null
    printf '%s\n' "$baseline" > .git/shallow
    git update-ref refs/heads/workspace "$baseline"
    git symbolic-ref HEAD refs/heads/workspace
    git read-tree HEAD
    test "$(git rev-parse HEAD)" = "$baseline"
    exec npm run test:engineering-context
    ;;
  coordination-witness)
    mkdir -m 700 .engineering-acceptance
    cp /input/readiness-witness.ts /input/conflict-order-witness.ts .engineering-acceptance/
    exec node --import tsx --test .engineering-acceptance/*.ts
    ;;
  candidate-test) shift; exec node --import tsx --test "$@" ;;
  build) exec node node_modules/next/dist/bin/next build ;;
  *) exit 64 ;;
esac
