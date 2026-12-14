# Island Z • Split Rock Cove

[Run the game](../README.md#run) · [Controls](#first-expedition) · [Saved islands](#hosting-and-saved-islands) · [Performance](#what-was-measured)

![The trail above the arch, with the in-game HUD](screens/arrival.png)

## First expedition

Start with empty hands. Right-click a tree and a rock to gather wood and stone.
Open **B**, craft a tool, move it to the hotbar and select it with **1–9**.
Aim at a surface within four metres and hold the right mouse button.

| Tool | Wood | Stone | Where to try it |
| --- | ---: | ---: | --- |
| Field shovel | 3 | 1 | Dig a wide rounded entrance on the beach |
| Stone pickaxe | 3 | 4 | Cut a narrower, deeper tunnel into the bank |
| Garden hoe | 3 | 1 | Sweep high spots at a consistent terrace height |
| Flint hatchet | 2 | 1 | Carve a chair leg, branch or mortise |
| Felling axe | 5 | 4 | Open a wedge in the trunk, then sever the remaining support |
| Stone hammer | 2 | 3 | Chip masonry or knock a recess into a wall |

**R** repairs a surviving structure or backfills missing ground with one unit
of dirt or sand. Selecting a material gives it priority. The server checks
player clearance. **E** opens the pack, a chest, or the recipes at a nearby
crafting desk. A desk costs ten wood. **F** operates fittings and lets a
survivor sit or rest. **F1** opens settings and **F2** hides the HUD.

![The sloped mouth of a trench with exposed soil and stone](screens/trench.png)

The wall below was cut with 73 axe strokes. The test pauses during the
last preview. You can see the freshly exposed wood and the arch beyond it.
The test also checks that the axe can trim narrow strips left between cuts.

![View of the arch through an axe-cut opening in a log wall](screens/cutaway.png)

## Building together

Build a raised deck on piles, snap on steps and porch rails, then add wall
panels, shutters and a pitched roof. Connect levels with stairs or
a ladder and sliding hatch. Try a brace in a mine or put a lantern on the
desk. The chest has twelve shared slots. Aim at it and press **E** to transfer
items. Store the crew's supplies before heading into the hills.

![Raised timber cabin with a covered interior and open porch](screens/lodge.png)

![A lit lantern and the joinery inside the workshop](screens/workshop.png)

![Four equipped survivors outside the lodge, including a seated survivor](screens/crew.png)

## Landscape

New worlds have a sheltered arrival cove with a coastal trail. Look for the
swim-through arch, the hillside gallery and the forest pools. The terrain
generator adapts landmarks to island size and watercourses. Smaller islands
and valleys already occupied by a river can omit features. Moisture, altitude
and exposure vary the tree species, understory, flowers and fallen logs.
Weather follows the shared island age. Players may override daylight locally.

![A stream in the forest below Twin Falls](screens/brook.png)

These are WebGPU screenshots from the game, using a disposable 4,096 m
island with seed `island-z`. The cabin, characters and excavation are staged
test fixtures. A fresh save starts with an open shore. For example, run
`npm run check:landscape -- --view=crew --quality=high --hour=11 --age=60`
or choose `shore`, `brook`, `arch`, `grotto`, `lodge`, `workshop`, `cutaway` or
`trench`. Add `--hud` to include the player interface. Each run creates a
temporary save and writes a PNG and a JSON report in `artifacts/`.

## Hosting and saved islands

The default configuration is a 30.72 km island. Install with Node 24 and
`npm ci`. Start `npm run server` and `npm run dev` in separate terminals.
The client is at <http://127.0.0.1:5173/>. Use two browser profiles for two
players because identity is remembered per browser profile.

For a trusted group, set `ANTI_CHEAT_ENABLED=false` in the server's environment
or local `.env` before startup. This mode trusts bounded movement snapshots
and relaxes several action checks. Keep the default strict mode for public
servers. Both modes persist the canonical world, inventory and player health.

Stop the server and back up the entire save directory before upgrading. Keep
the seed, size and `WORLD_SAVE_DIR` unchanged to reopen an island. With no
explicit version the host checks for an existing `island-v9` world first,
then `island-v8`, then creates a fresh v9 island. Existing v8 islands keep
their shoreline, placement and generator. To try the new terrain separately,
use a new `WORLD_SAVE_DIR`. The generator, seed and size all enter the save
key. A config can pin `"generatorVersion": "island-v8"` or `"island-v9"`.

## How edits travel

* Untouched terrain comes from the generator. [Excavation](mining.md) stores
  changed runs of signed distances in one-metre cells. Peers receive a seeded
  stroke and checksums, then reconstruct the changed cells locally. Missing
  or divergent baselines trigger a regional refresh.
* The client starts a local prediction before waiting for a round trip.
  The server resolves concurrent cuts against committed material, records
  the change and publishes it. A rejection restores the confirmed surface.
* A tree or a piece of furniture retains its authored skin until struck.
  A sparse 25 mm field describes the local cut. Matching confirmed surfaces
  can lend their geometry to subsequent previews. Support checks separate
  substantial falling pieces. Tiny detached chips can be removed with a
  compact sample update while the remaining object stays repairable.
* Building regions cover 512 m. Ground streams in 64 m tiles with a 256 m
  prefetch radius. Nearby simulation and rendering maintain smaller working
  sets. Paged checkpoints let the journal continue accepting edits during a save.
* [GPU scenery pages](gpu-culling.md) share visibility across material parts.
  The soil mask and plant visibility can change locally without rebuilding
  the forest. The server never waits for a client to render a mesh.

## What was measured

The following are observations on a development VM using loopback sockets.
They represent workload-specific samples. Internet latency, storage and
hardware will change these figures.

| Check | Result |
| --- | --- |
| 32 peers, strict movement, three simultaneous shovel rounds | 96 of 96 accepted, mean 549 bytes per event, 382 ms p95 command confirmation |
| Same test, trusted movement | 96 of 96 accepted, mean 548 bytes, 192 ms p95 command confirmation |
| Log wall, 22 consecutive axe strokes in an isolated browser worker | 113 ms to 37 ms p95 preview, averaging 2,202 new triangles per stroke after reuse |
| 57 cuts through a log wall, followed by support analysis | 23 loose chips, 737-byte cleanup event in the compact fixture, down from 2.54 MB |
| Excavated trench, 270 strokes and 78 changed cells | 42,120 triangles after simplification, 10 ground draw groups, 983,872 bytes of ground buffers |
| Scenery culling in that view | Two compute dispatches for 607 scenery draw batches, byte-identical screenshot to the earlier culler |

The browser used Chromium with software WebGPU. A worker preview measures
time to usable geometry. Actual presentation also includes queueing and
rendering. Full-game preview times on that software adapter can exceed
50 ms. Desktop GPU FPS and internet play latency remain unmeasured.

### Reproduce the checks

```sh
npm test -- --maxWorkers=2
npm run build
npm run build:server
npm run check:multiplayer
npm run check:multiplayer -- --trust
npm run check:network-worker
npm run check:ground-preview -- --check
npm run check:prop-preview -- --check
npm run check:gpu-culling
npm run check:inventory
npm run check:interface
npm run benchmark:excavation -- --check --stages --players=32 --tool=shovel --rounds=3
npm run benchmark:settlement -- --tiled --readers=8 --trust
```

The browser checks expect Chromium, normally at `/usr/bin/chromium`.
Use a quiet machine for latency checks. The production client build also
checks Pages asset sizes. The server bundle runs with `npm run start:server`.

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
