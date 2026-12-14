# Destruction and repair

The [overhaul guide](overhaul.md) covers the active prediction, transport
and persistence paths. This document also describes the original full-volume
mesher, which remains available for legacy and split objects.

Capture the mouse and hold **right-click** within four metres. The selected
tool determines the stroke shape, depth and cadence. With bare hands, small
fixtures can be dismantled. Hold **R** for repair or to backfill ground.
**T** rotates a building preview by 90 degrees. Select hotbar slots with
**1–9**. Losing focus or pointer lock stops work.

Cuts have interior faces, shadows, and collision openings. The player can pass
through a sufficiently wide and tall hole, but shallow scratches remain solid.

Repair adds supported material toward the original shape. It cannot repair
natural wood/rock, completely removed objects, or fill a player's capsule or
another object. Occupied door/window openings remain protected. Dismantling an
attachment leaves its opening; empty openings can be repaired. Floor grading is
an independent, persistent edit and survives destruction of its floor.

## Solids and terrain

`shared/volume.ts` defines versioned solid sources, sparse 8³ signed-distance
bricks, 2.5 cm samples, quantized distances, component masks, clip planes, and
deterministic subtract/restore brushes. Box, closed branch capsule, cylinder,
convex rock, and heightfield sources use the same interfaces. [Terrain mining](mining.md)
uses a separate 16-interval field in each touched one-metre cell.

Hermite samples and constrained dual contouring preserve structural edges
and smooth surfaces. Surface refinement locks material borders. A standing
tree retains its instanced skin outside the cut. The worker contours only
the affected regions. Foliage follows its branch when a piece falls. Local
terrain and object updates do not require a downloaded whole-tree template.

Support follows connected material and actual terrain/object contacts, including
alternate supports. Placement-parent IDs alone do not anchor an object. Severed
tree wood carries its foliage, topples, and can split into substantial saved
pieces after a hard impact. Tree pieces remain cuttable and colliding. Other
unsupported objects fall and disappear two seconds after settling, or after
15 seconds. Small, loose splinters can be discarded as part of the parent
volume. A compact client receives the changed coordinates and a checksum.
Large pieces retain individual physics and saved state.

Existing Rapier local-origin regions simulate falling pieces and query edited
solids. Client and server use identical cooked boxes for edited collision,
independent of detailed render meshes. Terrain movement/swimming retain their
settings. No new physics features or character-controller replacement is added.

## Authority and saving

Joined WSS commands carry input sequence and stable request ID. Server movement
supplies eye/feet/standing; the authority derives brushes and checks reach,
visibility, revision, cadence, repair eligibility and occupancy. HTTP POST world
commands are removed. Reliable edit events and compact receipts are independent
of bulk region baselines.

A worker predicts the edit and builds a local contour. The last confirmed
geometry remains visible until the replacement patch is ready. Multiple
pending strokes share one overlay. Rejection releases the overlay and
restores the previous draw. Final geometry and distant LODs follow separately. The server cooks
collision before durable activation, while connectivity continues asynchronously
after a cut is saved. Native 2.5 cm sampling preserves thin severing gaps. Spatial
contact propagation yields between batches and validates all read dependencies
before committing collapse.

The unified binary journal records a cut and its support-pending marker together.
Build/aperture changes are atomic. Compact receipts, unfinished support, grading,
openings, and fragment poses survive restart. Edited volumes hydrate by cell and
inactive records/caches have limits. Fragment poses use small motion records;
a delayed save cannot overwrite a newer live pose.

Client mesh results validate revision and volume identity. Partial region
snapshots compare per-object versions instead of rejecting an entire older
global revision. Client collision activation is independent of rendering jobs.
For compatible clients, ordinary cuts travel as local brush parameters,
a revision and a checksum. Full records remain available for recovery,
repairs and unsupported operations. Tiny disconnected pieces can use a
compact coordinate list. See [hosting and saved islands](overhaul.md#hosting-and-saved-islands)
for generator selection.

## Diagnostics and checks

Use `?profile=1` and `__island.perf.summary()` for CPU/GPU frame stages. Use
`__island.building.destruction.debugReport()` for input, aim, outstanding actions,
geometry queue, and timings. Console lines beginning `[destruction]` contain JSON
details. `/api/performance` reports server edit, support, geometry, and physics
timings. Resident geometry bytes are an allocation estimate.

```powershell
npm test
npm run build
npm run check:destruction
npm run check:prediction
npm run check:solids
npm run check:prop-preview -- --check
npm run benchmark:excavation -- --check
npm run profile -- voxel-depth depth-compare
```

The `check:destruction` and `check:prediction` scripts run a Chromium
client and protocol peer through a delayed region load, reconnect, seating,
two cuts on one wall, a multi-cell excavation and a reload. Both peers
compare the saved samples. The [overhaul benchmarks](overhaul.md#what-was-measured)
use separate WebSocket peers. They do not measure multiple rendering GPUs.
