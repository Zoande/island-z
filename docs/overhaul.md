# Island Z overhaul

## Measuring excavation

Run `npm run benchmark:excavation` in a Node 24 checkout after `npm ci`.
The harness creates a temporary world per scenario, runs a real server with
two local WebSocket peers, then closes the server and removes the temporary
saves. The JSON report goes to `artifacts/excavation.json`. No browser,
production files or existing saves are involved.

The fixture uses the same seed, size, player identities, directions and
request IDs for both movement modes. One player digs in four directions
around spawn. A separate pair strikes adjacent terrain cells at the same
time. Times include durable writes and local socket delivery, without GPU
work or internet latency. The owner and peer columns measure receipt of
the world event. The separate receipt column measures command confirmation.

### Baseline on 4ab1e68

| Stroke | World event per peer | Strict, owner ms | Trust, owner ms |
| --- | ---: | ---: | ---: |
| 1 | 866,253 B | 502 | 514 |
| 2 | 980,211 B | 514 | 426 |
| 3 | 511,317 B | 442 | 363 |
| 4 | 570,422 B | 414 | 303 |

The simultaneous pair hit different terrain cells 0.805 m apart. In both
modes one action succeeded and the other failed with a revision conflict.
These times are individual observations on the development VM. Compare
runs under consistent conditions. Use `npm run benchmark:excavation -- --check`
to enforce the target of 2 KiB per ordinary excavation event and successful
delivery of both concurrent actions.
