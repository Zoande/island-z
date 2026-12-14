# Terrain mining

Capture the mouse and hold right-click while aiming at ground within four
metres. An empty hand scrapes material. The [tool catalogue](../shared/tools.ts)
sets each shape and cadence.

| Tool | Shape | Nominal radius | Depth | Swing interval |
| --- | --- | ---: | ---: | ---: |
| Shovel | Rounded scoop | 47 cm | 37 cm | 385 ms |
| Pickaxe | Tapered point | 25.5 cm | 68 cm | 435 ms |
| Hammer | Chipped fracture | 31 cm | 26.5 cm | 410 ms |
| Hoe | Flat terrace | 53 cm | Follows the held height | 320 ms |

The scoop makes a practical entrance to a mine. Aim the pickaxe into the exposed
bank to extend it horizontally. A successful dig can yield dirt, sand or stone.
Hold **R** over missing ground to pack it back toward its initial shape. Backfill
spends one unit of dirt or sand on success. A selected stack has priority,
then dirt, then sand. Occupied ground cannot be filled through a player.

## Field and surface

The seed defines the original surface. Only touched one-metre cells need a
mutable signed distance field. Each axis has 16 intervals and 17 sample
positions, including the shared boundary. Distances use 0.1 mm units.
The same world-space brush and seeded irregularities reach both sides of
a cell boundary. Changed runs are stored relative to the original field.

A worker extracts the surface with a tetrahedral case table. Background
simplification locks borders and respects normals and material weights.
The renderer stages affected cells together, masks the corresponding base
terrain and batches nearby meshes. Changes to a plant's root update its
visibility and shadow. The terrain field still controls collision, including
the roof of a tunnel, even after mesh simplification.

## Multiplayer

A client worker predicts the stroke immediately. The server validates the
action and recomputes overlapping edits against the latest committed cells.
The journal records the result before the player receives confirmation.
Peers reconstruct the stroke and compare per-cell digests. A missing or
divergent baseline initiates regional recovery. Ground streams through
`/api/ground` separately from the larger building regions. The network
worker keeps movement and remote poses flowing while pages arrive.

Run `npm run check:ground-preview -- --check` to measure worker latency.
Use `npm run benchmark:settlement -- --tiled --readers=8 --trust` to test
rejoining a populated region while another player digs.
