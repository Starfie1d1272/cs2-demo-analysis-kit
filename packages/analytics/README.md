# @cs2dak/analytics

Domain insights and projections over DAK match facts: economy conversion, player and team summaries, mechanics, map roles, tactical findings, and cross-map stats adapters.

The package derives rating inputs and cross-domain insights from canonical facts. Rating formulas belong to rating; spatial and engagement analysis belongs to tactics. Inputs explicitly carry Demo packages, canonical facts, or already aggregated rows. Core remains the owner of event attribution; `@cs2-toolkit/stats` aggregates frozen round and performance facts across maps. Output UI models belong to `@cs2dak/presentation`.

```ts
import { buildMatchBuyQuality } from '@cs2dak/analytics';

const buyQuality = buildMatchBuyQuality(economyRows, rounds);
```

`rounds` is the frozen `DemoPackage.rounds` input used for shared pistol and R2 statistics.

`buildMatchWorkspaceFromAnalysis(pkg, analysis, performanceFacts, options?)` projects a workspace from an existing analysis bundle. Use `@cs2dak/pipeline` when starting from a raw DemoPackage. Consumers that already have UI models install `@cs2dak/presentation` and `@cs2dak/react` directly.

The root publishes compiled ESM and declarations. No filesystem, network, storage, or product navigation is owned here.

The optional `DemoViewOptions` supplies `radarImageUrl` and `lowerRadarImageUrl`; omitted URLs become `null`. Asset paths belong to the embedding product.

The `workspace-0.4` result (and `AnalysisBundle` `cs2-demo-analysis-kit/2.0`) includes required `buyQuality`, per-player `roundSummary`, and `reportHighlights`, and nullable `timeline[].clockSeconds` during freeze or missing rounds. Legacy `1.0` / `workspace-0.2` JSON files should be rebuilt from the original v3 ZIP. Presentation formats these precomputed results. The workspace join checks the source hash, schema/map/tickrate/team metadata, canonical player-round rows and scoreboard roster before projection. This detects mismatched inputs; it is not authentication or a general tamper-proof payload check.

For replay without result analysis, `buildWorkspaceReplay(pkg)` uses `createReplaySource` from `@cs2dak/core`. It materializes every available round for Studio and applies weapon display names to frame and kill rows. Each frame retains the original identifier in `weaponKey` for classification. For a single round, use `loadReplaySourceFromZip` from `@cs2dak/demo-io` and call `source.round(roundNumber)` on the Core context. This path retains raw weapon identifiers and skips the analysis bundle.
