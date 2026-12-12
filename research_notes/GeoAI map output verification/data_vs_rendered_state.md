# Data-file checks vs rendered / live application state: evidence from GeoAI and adjacent domains

Researched 2026-12-12. Verification level is marked per item: **[P]** = read from the primary page in this session; **[S]** = taken from a search-result summary of the primary source, not opened; **[repo]** = from this repository's own docs. Items dated after mid-2026 could only be checked against the fetched page, not against independent knowledge. Nothing here repeats the benchmark table in `docs/research/benchmarks.md`; where the same papers appear, only error-analysis or validity facts are added.

## 1. Taxonomy of GeoAI output types, and how much real usage is state manipulation that leaves no data file

### Takeaway
Shipping GIS copilots embedded in web maps (Esri JS SDK agents, CARTO AI Agents) are mostly or entirely type-(d): they pan, zoom, filter, toggle and style, and by design produce no file at all, so a data-file check has nothing to read. Desktop/MCP agents (QGIS MCP, Felt MCP, ArcGIS Pro assistant) are mixed (a)+(c)+(d). No source gives usage-frequency shares; tool inventories are the only proxy found.

### Cited Findings
Type (d), interactive state, no artifact:
- Esri's JS SDK **navigation agent** (beta, SDK 5.0) only moves the view: geocode-and-go, bookmark / home / layer extent, go to features, set viewpoint (centre, zoom). Example prompts: "Go to the Golden Gate Bridge", "Zoom to a 1 to 24,000 scale", "Zoom in", "Go to the parks layer". Rotation, 3D tilt are out of scope. [P] — [Esri navigation agent reference](https://developers.arcgis.com/javascript/latest/references/ai-components/components/arcgis-assistant-navigation-agent/)
- Esri's **data exploration agent** (beta, SDK 5.0): "This agent can change the state of the map by filtering features in a layer"; it "cannot change the symbology of features or create new layers or export results of a query to a file" and "can currently only provide answers in text form". Example prompts: "Show all cities in the state of California.", "Emphasize the largest river on the map." So its only non-text effect is a layer filter. [P] — [Esri data exploration agent reference](https://developers.arcgis.com/javascript/latest/references/ai-components/components/arcgis-assistant-data-exploration-agent/)
- **CARTO AI Agents** tool list (undated page): 33 tools. 14 only change map/UI state (`set_map_center_and_zoom`, `set_map_center_and_zoom_to_layer`, `set_spatial_filter`, `add_marker`, `style_layer`, `set_layers_visibility`, `remove_layer`, three `filter_*_widget`, four `set_control_*`); 13 are read-backs of state (`get_map_coordinates`, `get_active_filters`, widget/control getters); `add_layer` renders a source as a layer; the three data tools (`execute_query`, `add_source`, `remove_source`) are **off by default** and need the "Query sources" capability. [P] — [CARTO: Working with tools](https://docs.carto.com/carto-user-manual/ai-agents/working-with-tools)
- **GeoLLM-Engine** (Apr 2024) has three intent categories: Load→Filter→Plot, UI/Web Navigation ("Can you zoom the map to Seattle, WA?"), Information Seeking. Success is judged on final system state, with map and UI views checked separately (zoomed area, open tabs). Category proportions are not published. [P] — [GeoLLM-Engine](https://arxiv.org/html/2404.15500)
- OSWorld's general-purpose checkers already include view-state predicates ("a setting in an application (e.g., a zoom level or time field)"), and Epoch lists "overly lax evaluators (e.g., accepting any zoom-out)" among the error types. [P] — [Epoch AI, OSWorld (30 Oct 2025)](https://epoch.ai/blog/osworld)

Mixed (a)/(c)/(d):
- **QGIS MCP** (jjsantos01): 15 tools — 5 read-only, state-changing `load_project`, `add_vector_layer`, `add_raster_layer`, `remove_layer`, `zoom_to_layer`; file-producing `save_project`, `render_map`; open-ended `execute_processing`, `execute_code`. The README's one demo prompt chains all types: load layers → zoom to raster → centroids to GeoJSON → quantile choropleth (5 classes, Spectral) → render PNG → save project. [P] — [qgis_mcp README](https://cdn.jsdelivr.net/gh/jjsantos01/qgis_mcp@main/README.md)
- **Felt MCP**: state/style tools include `update_map_properties` (basemap, default view, pan/zoom limits), `set_visibility`, `organize_layers` (group, reorder), `update_layer_properties` (FSL style), `generate_fsl`; data tools include `upload_contents_to_map`, `create_layer_from_felt_layers` (SQL), `edit_features`; read-backs include `render_map`, `export_map_image`, `inspect_layer`, `get_raster_stats`, `get_raster_histogram`, `sample_raster_value`. [P] — [Felt MCP help](https://help.felt.com/felt-ai/mcp). Felt announced "One endpoint, 30 tools"; a third-party connector lists 74 — counts conflict. [S] — [Felt blog](https://felt.com/blog/introducing-felt-mcp-server)
- **ArcGIS Pro assistant** (3.8 beta) modes: Help Q&A, "ArcGIS Pro Actions" (performs AI-assisted actions "if corresponding AI-assisted actions are available"), ArcPy code, Graph Query, Query Layer (SQL), Error Assistant. The page does not enumerate the actions and warns "Suggestions generated using artificial intelligence can be misleading or inaccurate." [P] — [ArcGIS Pro assistant doc](https://doc.esri.com/en/arcgis-pro-assistant/latest/index.html). Esri blog summaries say it can build charts, run analysis and change symbology, and create buffers. [S, Esri blog pages returned HTTP 403] — [Esri Nov 2026 blog](https://www.esri.com/arcgis-blog/products/arcgis/geoai/whats-new-in-geospatial-ai-november-2026)
- **Mapbox MCP**: directions, isochrones, geocoding, place search (data) plus "interactive map rendering" in the chat client; DevKit MCP does style management. [P] — [Mapbox Location AI overview](https://docs.mapbox.com/location-ai/overview/)

Type (a)/(c) in research benchmarks:
- **GeoBenchX** task groups "Merge – visualize" and "Process – merge – visualize" end in "a choropleth or bivariate map", yet "we evaluate only solution algorithm not the final response". [P] — [GeoBenchX](https://arxiv.org/html/2503.18129v2)
- **GISclaw** task T25 "create risk maps" was read by an agent as GeoJSON export rather than a PNG — the (a)-vs-(c) distinction is itself a source of task ambiguity. [P] — [GISclaw](https://arxiv.org/html/2603.26845)
- In **OSWorld-Science**'s six QGIS tasks, 13 of 66 runs succeed and "11 of the 13 compute the result with a script in the QGIS Python console or a terminal". [P] — [OSWorld-Science, App. D.2](https://arxiv.org/html/2609.39903). Epoch estimates ~15% of OSWorld tasks can be done terminal-only and ~30% more can substitute scripts for most GUI work. [P] — [Epoch AI](https://epoch.ai/blog/osworld)

### Inferences
- For (a) dataset and (b) number/text outputs, the artifact *is* the answer; file-level checks are the natural instrument. For (d) there is no file, so state-level checks are the only deterministic option. For (c) the "answer" lives partly in style/classification/legend state and partly in pixels. (e) 3D is barely served by any vendor agent found (Esri's navigation agent excludes tilt).
- Counting vendor tool surfaces: Esri's two built-in web-map agents are 100% state/text; CARTO's default configuration is state + read-back with data tools opt-in. This suggests embedded web-map copilots are predominantly (d), while research benchmarks are predominantly (a)/(b) — a mismatch between what is benchmarked and what is shipped. Tool counts are not usage frequencies.
- Agents that script around the GUI (11/13 in QGIS) still end by mutating the open project; an end-state snapshot is route-independent, a file check is not if the script never writes a file.

### Gaps
- No telemetry or survey quantifying what share of real copilot prompts are (d)-type. Vendors publish capabilities, not usage.
- Could not open Esri's "What's new in AI assistants" blogs (HTTP 403); the Map Viewer assistant's exact action list is unconfirmed. Google (Earth AI / Maps MCP) was not researched.

## 2. Documented failures where the data was right but the map was wrong (or vice versa)

### Takeaway
The strongest GIS-specific number: in GISclaw, 33–58% of visualizations failed the task even though the analytical pipeline completed. Adjacent chart work shows the mirror image (plausible render, wrong data). GIS agent papers name these failures qualitatively but almost never count them, and none found reports hidden-layer, unapplied-filter or stale-render frequencies.

### Cited Findings
Data/pipeline right, map wrong:
- GISclaw (Mar 2026): "33% of SA visualizations and 58% of DA visualizations receive task-completion scores ≤2, even when the underlying analytical pipeline ran to completion"; causes cited are missing legends, incorrect colour ramps, and extents that omit the area of interest. Judged by an unvalidated VLM (Gemini-2.5-Flash-Lite, 1–5 rubric). [P] — [GISclaw](https://arxiv.org/html/2603.26845)
- GISclaw T06: the agent called `plt.show()` instead of `plt.savefig()`, producing empty outputs; a prompt rule raised the score from 3.5 to 7.8. T07: models hardcoded EPSG:4326 instead of EPSG:28992, "produc[ing] near-blank visualizations". [P] — [GISclaw](https://arxiv.org/html/2603.26845)
- WebGIS cartography ablation (Transactions in GIS 2026): unguided LLM maps used raw counts so maps "mirrored population density rather than disease severity" (D1 1.67/2), flawed classification/palettes (D2 1.44/2), and scored 0.33/2 on uncertainty/provenance; total 6.22 vs 8.33 governed. Scored by three humans, no frequencies per error type. [P] — [Dual-Helix WebGIS](https://arxiv.org/html/2603.04390)
- Scale's verifier study (2 Sep 2026): a text-only pipeline scored a known-perfect memo 0.5 because charts were invisible to it; adding a vision step raised it to 0.98 and caught a flipped-sign chart bar (frontier model score fell to 0.35). [P] — [Scale Labs](https://labs.scale.com/blog/verifier-design-for-cua)
- Chart analogue: in VisEval (Jul 2024), GPT-4's code was invalid only 3.29% of the time but a further 21.44% of charts were "illegal" (wrong chart type, data, or order found by parsing the rendered SVG); GPT-3.5 8.79% invalid / 29.42% illegal; Gemini-Pro 14.35% / 34.06%. [P] — [VisEval](https://arxiv.org/html/2407.00981)

Render right-looking, data wrong:
- DEEPCHART (Aug 2026): "visually plausible charts often conceal data-level hallucinations"; in its Ecosystem domain average execution rate is 0.782 but visual accuracy 0.447; Claude 4.5 Opus has VAS 0.696 vs derived-data F1 0.283, Gemini 3 Pro 0.743 vs 0.453. [P] — [DEEPCHART](https://arxiv.org/html/2608.26757)
- GISAgentBench notes an undetected CRS mismatch "silently invalidates every distance, area, and intersection computed downstream". [S] — [GISAgentBench](https://arxiv.org/pdf/2608.01645)
- OSWorld-Science GEO_003: a run self-reported a residual of ~2.8 px while error at 104 independent check points was 216 px; "None of the eight runs that deliver footprints on GEO_004 checks whether all buildings are covered." [P] — [OSWorld-Science](https://arxiv.org/html/2609.39903)

Process vs outcome:
- GeoLLM-Engine: tool-call correctness and final-state success "are not mutually inclusive": GPT-3.5 CoT zero-shot 40.20% correctness vs 64.66% success; GPT-4 Turbo ReAct few-shot 84.31% vs 81.11%. [P] — [GeoLLM-Engine](https://arxiv.org/html/2404.15500)
- OSWorld-Science QGIS failure causes (53 failed runs): coordinate-frame mismatch so clicks miss (18), wrong model/prior instead of measurement (12), low recall with completion claim (9), no executable action (4), miscount/failed self-check (4), wrong field type or geometry (3), step limit (2), malformed action (1). None is a "data right, display wrong" category. [P] — [OSWorld-Science](https://arxiv.org/html/2609.39903)
- GABench names runtime errors qualitatively (CRS mismatches, invalid topology, format conflicts, file locking) with no counts, and reports no correlation between trajectory metrics and VLM map score. [P] — [GABench](https://arxiv.org/html/2604.13888). GeoBenchX's nine error types are all reasoning/data-handling, with no frequencies. [P] — [GeoBenchX](https://arxiv.org/html/2503.18129v2)

### Inferences
- The gap between "pipeline ran" and "map is right" is large where measured (GISclaw 33–58%; VisEval +21–34 points of illegal charts beyond execution failures), so a file/exit-code check materially overstates success for (c)-type tasks.
- The reported map-level faults — wrong extent, missing legend, wrong ramp, wrong classification, blank canvas from CRS — are mostly *state-expressible* (view extent, renderer type, class breaks, layer CRS, feature-in-view), not pixel-only. That supports a state model with symbology; it also means map-assert's current lack of a style matcher misses most of the documented (c) failures.
- Data checks catch the opposite failure (plausible picture, wrong numbers) that neither state nor pixels reveal. Both directions are documented.

### Gaps
- No GIS agent paper found quantifies: layer hidden or occluded by order, definition query/filter not applied, result written to disk but never added to the map, stale render. GIS Copilot's full text could not be fetched (HTML 404); its abstract gives no numeric success rates. LLM-Geo, MapGPT, CartoAgent, ScienceBoard error analyses were not read.
- GISclaw's map-quality numbers rest on an unvalidated VLM judge; the paper also reports unstable vision scores across three runs for one task (exact values unclear in the extracted text).

## 3. Adjacent domains: how they resolved "check the artifact or the render?"

### Takeaway
Every adjacent field ended up checking more than one layer: charts pair structured/trace checks with a render judge; computer-use benchmarks default to programmatic end-state checks and then spend heavily fixing them; CAD is moving from single-reference Chamfer/IoU to executable property tests; UI and map-engine testing use state assertions for logic and tolerance-banded golden images for rendering only.

### Cited Findings
Charts / plots:
- MatPlotBench (Feb 2024): GPT-4V scores the rendered figure against the ground-truth figure (0–100; blank = 0). Correlation with humans: Pearson r = 0.876 (GPT-4 outputs), 0.836 (GPT-3.5 outputs), n = 25 per subset over 100 resamples. Visual feedback to the agent adds ~7.7 points (53.44 → 61.16 for GPT-4): "Some errors… may be difficult to identify in the code but become apparent when observing the output figure". [P] — [MatPlotBench](https://arxiv.org/html/2402.11453v3)
- ChartMimic (Jun 2024): low-level metrics come from **tracing code execution** (text, layout, type, colour F1), not pixels; high-level is GPT-4o on the two images. Correlation with humans on 1,200 charts: low-level r = 0.7681, high-level r = 0.7041. Execution rate overstates quality: GPT-4o 93.2% executes vs 81.2 overall; Claude-3-opus 83.3 vs 60.3. CLIP score was dropped because it could not distinguish chart types. [P] — [ChartMimic](https://arxiv.org/html/2406.09961v2)
- VisEval: three layers — validity (executes and renders), legality (parse rendered SVG for type/data/order), readability (browser-simulated layout check for overflow/overlap, then GPT-4V 1–5). Checker validation: layout 100% accurate on 100 samples; scale-and-ticks 99% (92% without extracted ticks given to the VLM); overall readability SRCC 0.843 vs experts, with expert-pair agreement 0.782. [P] — [VisEval](https://arxiv.org/html/2407.00981)
- DEEPCHART: binary-rubric VLM judge agrees with humans at 94.1% accuracy, κ = 0.852 over 2,339 item judgments (chart-level Pearson 0.939), yet the benchmark still adds separate data-fidelity F1 because render scores hide data errors. [P] — [DEEPCHART](https://arxiv.org/html/2608.26757)
- Plot2Code computed text-match and rating only on executable samples, inflating scores for low-execution models; a re-evaluation assigns zero to failures. [S] — [From Charts to Code](https://arxiv.org/html/2510.17932v2)
- Design2Code compares generated vs reference **screenshots** with block-match, text, position, colour plus CLIP, and validates rankings with human evaluation. [S] — [Design2Code](https://arxiv.org/abs/2403.03163)

GUI / computer-use agents:
- OSWorld evaluates only final machine state. Epoch (Oct 2025): ~10% of tasks have serious errors (wrong gold answers, overly strict or overly lax evaluators); some web checks use exact XPaths and are brittle. [P] — [Epoch AI](https://epoch.ai/blog/osworld)
- OSWorld-Verified (28 Jul 2025): ~300 feedback items fixed by ~10 people over ~2 months; "we primarily modified only the evaluators"; fixes included 0–1 scores instead of binary for docx comparison, perceptual hashing for PDF image comparison, colour tolerance, unit conversion, accepting multiple valid end states. "providing reliable rewards consumes more human resources than we imagined." [P] — [XLANG blog](https://xlang.ai/blog/osworld-verified)
- ABC checklist (NeurIPS 2025): OSWorld had 13 of 46 Chrome-section problems broken (HTML-selector checks vs changed sites), a 28% absolute underestimate for UI-TARS; WebArena overestimates by 1.4–5.2% via its LLM-judge/substring issues; τ-bench's state check passes a do-nothing agent on 38% of airline tasks. [P] — [ABC paper](https://arxiv.org/html/2507.02825v5)
- Epoch's OSWorld 2.1 review (28 Sep 2026): 36 of 50 audited tasks (72%) had grader errors; 11 (22%) had whole-score errors (2 impossible, 4 false positive, 5 false negative); up to 50.4% of maximum score potentially affected. Examples: a faithful restyle lost ~20.4% for not matching a hidden reference pixel-by-pixel; a KiCad check required a track end within 0.1 mm of pad centre though any point on the pad connects; an LLM judge rejected "Salesforce License renewal" vs key "Salesforce License". [P] — [Epoch benchmark review](https://epoch.ai/benchmarks/osworld-2-1/review)
- AgentRewardBench (Apr 2025): vs expert labels, rule-based checkers have precision 83.8 / recall 55.9 overall (WebArena 79.0 / 53.8; VisualWebArena 85.2 / 58.2; WorkArena 100 / 91.9; AssistantBench precision 25.0); best LLM judge precision 69.8 — "no judge achieves above 70% precision". Rule-based success on WebArena 25.6 vs 42.3 by experts; VWA 17.4 vs 35.9. Judge input ablation (GPT-4o-mini): screenshot-only P 64.5 / R 78.3; accessibility-tree-only 61.5 / 86.1; both 62.1 / 81.7. [P] — [AgentRewardBench](https://arxiv.org/html/2504.08942v2)
- WebArena-Verified replaces "DOM-based evaluation" and "substring matching and LLM-as-judge" ("Fragile – breaks with UI changes") with network-event evaluation plus data-type-aware exact match of a structured agent response. [P] — [WebArena-Verified docs](https://servicenow.github.io/webarena-verified/evaluation). It reports ~11% fewer false negatives on its baseline agent. [S] — [NeurIPS 2025](https://neurips.cc/virtual/2025/124576)
- WebArena-Lite audit (NeurIPS 2026): human review recovered 5.45–8.49 percentage points of success missed by the evaluator. [P] — [NeurIPS 2026 abstract](https://neurips.cc/virtual/2026/172997)
- Scale (Sep 2026): programmatic checks are deterministic and cheap but "blind to anything they weren't written to check"; a VLM judge gave byte-identical outputs 0.0, 0.125 and 0.175; of 603 generated programmatic verifiers, corrupting the key number in 38 tasks made none fail (25 stayed at 1.0; 13 dropped 0.4–10.7% because weighted averaging diluted the error). Recommendation: hard boolean gates on core facts, deterministic checks where possible, a human-verified judge for the rest, and mutation-test the verifiers. [P] — [Scale Labs](https://labs.scale.com/blog/verifier-design-for-cua)

CAD / SVG:
- CADTests (May 2026): single-reference geometric similarity is "an ill-suited correctness criterion". Against human labels on 125 results (expert κ = 0.54): AUC Chamfer 0.663, CLIP 0.665, VLM judge 0.659, executable property tests 0.928; pass/fail accuracy VLM 0.474 vs tests 0.938. [P] — [CADTests](https://arxiv.org/html/2605.07807v1)
- Text-to-CadQuery normalises meshes before CD/F1/IoU, so those ignore absolute size and position; invalid outputs get IoU = 0 and stay in the denominator. Text2CAD-Bench pairs voxel IoU with a VLM over multi-view renders. [S] — [Text-to-CadQuery](https://arxiv.org/pdf/2505.06507), [Text2CAD-Bench](https://arxiv.org/html/2605.18430v1)
- SVG: StarVector uses render metrics (MSE, SSIM, LPIPS, DinoScore), with pixel and semantic metrics ranking methods differently; SVGauge argues FID/LPIPS/CLIPScore fail for SVG and validates against 2,461 human-annotated pairs; a 2026 paper notes render comparison misses the structural properties that make SVG editable. [S] — [StarVector](https://arxiv.org/pdf/2312.11556), [SVGauge](https://arxiv.org/html/2509.07127v1), [arXiv 2604.08809](https://arxiv.org/pdf/2604.08809v2)

UI testing and map-engine render tests:
- Practitioner guides attribute screenshot flakiness to animations, late fonts, dynamic content and sub-pixel anti-aliasing that varies by GPU/OS; advice is same-container baselines, masking, and a starting `maxDiffPixelRatio` around 0.01; DOM checks are described as "blind to render-only bugs". Vendor blogs with commercial interest. [S] — [Argos](https://argos-ci.com/blog/fix-flaky-visual-tests), [bug0](https://bug0.com/knowledge-base/playwright-visual-regression-testing)
- MapLibre GL JS render tests compare with pixelmatch against `expected.png`; "There can be multiple files with the `expected` prefix since the output can vary slightly with each platform"; failures retry. [P] — [MapLibre GL JS integration README](https://raw.githubusercontent.com/maplibre/maplibre-gl-js/main/test/integration/README.md). MapLibre Native keeps per-platform expectation directories and ignore lists. [P] — [MapLibre Native render tests](https://maplibre.org/maplibre-native/docs/book/render-tests.html)
- QGIS `QgsRenderChecker` has a per-channel colour tolerance (default 0) and allowed mismatch count; `QgsMultiRenderChecker` accepts several control images plus "anomaly" images defining allowed differences. [S, official API docs] — [QgsRenderChecker](https://qgis.org/pyqgis/3.38/core/QgsRenderChecker.html), [QgsMultiRenderChecker](https://qgis.org/pyqgis/3.34/core/QgsMultiRenderChecker.html)
- deck.gl's `SnapshotTestRunner` diffs against golden images with platform-specific overrides; OpenLayers render tests take a mismatched-pixel-ratio tolerance. [S] — [deck.gl](https://deck.gl/docs/api-reference/test-utils/snapshot-test-runner), [OpenLayers](https://cdn.jsdelivr.net/gh/openlayers/ol3@10.2.1/test/rendering/readme.md)

### Inferences
- Structured, deterministic checks on an intermediate representation track humans as well as or better than whole-image VLM scores where both were measured (ChartMimic 0.77 vs 0.70; CADTests 0.928 vs 0.659 AUC). MapState plays the role of ChartMimic's execution trace / VisEval's parsed SVG.
- Deterministic checkers err toward false negatives (recall 54–58% on WebArena/VWA; OSWorld-Verified; WebArena-Lite +5–8 points) because they encode one accepted end state. The fixes were the things map-assert already has — tolerances, partial credit, multiple accepted references — but they cost months of human audit.
- Single-reference IoU has the same weakness in CAD as in maps: many valid answers. Property assertions ("within X", "area ≈ Y", "count = n") aligned better with humans than similarity to one reference.
- Map engines themselves treat pixels as non-deterministic across platforms; pixel comparison across five different engines would be far worse, which argues against screenshots as the primary cross-engine instrument.

### Gaps
- PandasPlotBench, Text2Vis, nvBench, ChartCoder, WindowsAgentArena, AndroidWorld, TheAgentCompany, REAL were not read. Playwright/Percy/Applitools primary docs were not opened; the "state for logic, screenshots for look" split is practitioner consensus inferred from secondary blogs.
- No study found that directly compares a state-level and a render-level checker on the *same* map tasks.

## 4. VLM-as-judge for maps

### Takeaway
VLMs read thematic maps far below human level (roughly 20–50 points behind), and no GIS agent benchmark that uses a VLM map judge reports agreement with human cartographers. Narrow binary rubric questions fare much better than holistic scores, but that evidence is from charts, not maps.

### Cited Findings
- MapIQ (Jul/Oct 2025; choropleth, cartogram, proportional-symbol; 14,706 QA): humans beat MLLMs by 50.35 points on average (68.79 on "determine range"); best per-task figures 65.84% (Claude 3.5 Sonnet, regional comparison) and 61.89% (Qwen2-VL, retrieve value); flipping the colour scheme caused the steepest drops. [P] — [MapIQ](https://arxiv.org/html/2507.11625v2)
- MAPWise (Aug 2024; choropleths): GPT-4o 71.52% binary, 35.48% count, 55.75% range vs human 96.97 / 80.00 / 89.29; on continuous-legend maps count accuracy falls 56.10 → 25.00; on hatched maps binary falls ~70.26 → 49.78 and range 71.28 → 26.67; with imaginary place names list precision falls 49.58 → 26.89 (reliance on memorised geography). [P] — [MAPWise](https://arxiv.org/html/2409.00255v1)
- MapEval visual tasks: best 61.65% (Claude-3.5-Sonnet), GPT-4o 58.90%; humans 85.18% vs best model 50% on routing, 78.41% vs 47.73% on counting. [S] — [MapEval](https://arxiv.org/pdf/2501.00316)
- GISclaw and GABench both score maps with a VLM and report no human-agreement study; GABench scores each pair three times. [P] — [GISclaw](https://arxiv.org/html/2603.26845), [GABench](https://arxiv.org/html/2604.13888)
- Human ceiling: three evaluators scoring 15 LLM-made web maps on a 0/1/2 rubric reached 32% exact consensus, 91% adjacent agreement, mean pairwise Spearman 0.60. [P] — [Dual-Helix WebGIS](https://arxiv.org/html/2603.04390)
- Judge reliability elsewhere: best web-trajectory LLM judge precision 69.8% [P] — [AgentRewardBench](https://arxiv.org/html/2504.08942v2); a VLM judge on CAD renders 0.474 accuracy [P] — [CADTests](https://arxiv.org/html/2605.07807v1); identical outputs scored 0.0 / 0.125 / 0.175 [P] — [Scale Labs](https://labs.scale.com/blog/verifier-design-for-cua).
- Counter-evidence: decomposed binary rubric questions on charts reach κ = 0.852 [P] — [DEEPCHART](https://arxiv.org/html/2608.26757); VisEval's VLM tick check goes from 92% to 99% when given programmatically extracted tick values. [P] — [VisEval](https://arxiv.org/html/2407.00981)
- A COSIT 2026 paper reports recent OpenAI LMMs "still struggle with modality transfer" on a coloured-grid image↔text round trip. Abstract only, no numbers. [P] — [arXiv 2608.06948](https://arxiv.org/abs/2608.06948)

### Inferences
- A VLM cannot currently be trusted to verify value-level map content (which class a region is in, counts, ranges). Those are exactly what a state dump gives exactly.
- VisEval's pattern — hand the judge extracted structure — suggests the best use of a VLM is on top of a state snapshot, for residual holistic qualities (legibility, clutter), not instead of it.
- Human disagreement on absolute map quality (32% exact) bounds any judge; it is a reason to assert on objective state and leave aesthetics unscored.

### Gaps
- No published human-agreement study of a VLM judging agent-generated maps was found. MapBench, MapQA, MapVerse, CartoMapQA, FRIEDA numbers were not retrieved; "CartoMark" and "GeoChart" were not located. Most numbers predate 2026 frontier models.

## 5. What a state-level assertion cannot prove, what a data-file assertion cannot prove, and the validity framing

### Takeaway
Under the ABC framing, each check has outcome validity only for the claim it can observe: a file check proves the analysis, a state check proves what the application was told to show, and only pixels (or a human) prove what was actually seen. State checks have documented blind spots (unloaded tiles, collisions, client-side filters, evaluator brittleness) that must be declared rather than hidden.

### Cited Findings
- ABC definitions: outcome validity — "the evaluation result (e.g., tests or checks) truly indicates task success"; task validity — "a task should be solvable if and only if the agent possesses the target capability." State-matching items: ground-truth states "should include all possible outcomes achievable through successful task resolution" (O.g.1); include relevant and irrelevant states to catch out-of-scope changes (O.g.2); state space complex enough that trivial changes rarely pass (O.g.3). LLM judges need pilot accuracy and self-consistency checks (O.c.1). [P] — [ABC paper](https://arxiv.org/html/2507.02825v5)
- State ≠ pixels in MapLibre: `queryRenderedFeatures` excludes "Symbol features that have been hidden due to text or icon collision" and layers whose zoom range excludes the current zoom; "feature geometries may be split or duplicated across tile boundaries". `querySourceFeatures` covers only "all currently-loaded vector tiles and GeoJSON source tiles" and "does not check tiles outside the currently visible viewport". [P] — [MapLibre Map API](https://maplibre.org/maplibre-gl-js/docs/API/classes/Map/)
- map-assert's own declared limits: MapLibre style-layer filters and ArcGIS `layerView.filter` are not applied to snapshot features; vector-tile layers are flagged `partial`; `style` is raw engine values with no matcher; no screenshot or raster comparison; selection is unknowable on some engines. [repo] — `/home/user/map-assert/docs/design.md`
- State checkers fail too: HTML-selector state checks broke on 13 of 46 OSWorld Chrome tasks; a "state unchanged" criterion passed a do-nothing agent. [P] — [ABC paper](https://arxiv.org/html/2507.02825v5). An over-tight geometric tolerance (0.1 mm) and a pixel-exact reference both produced false negatives. [P] — [Epoch review](https://epoch.ai/benchmarks/osworld-2-1/review)
- Data/file checks can be insensitive: mutation of the key number left 38 of 38 tested verifiers passing or nearly so. [P] — [Scale Labs](https://labs.scale.com/blog/verifier-design-for-cua)
- File-level structure checks used for GIS outputs (feature count, CRS, column overlap) say nothing about display. [repo] — `/home/user/map-assert/docs/research/benchmarks.md`

### Inferences
What each level can establish (synthesis of the above, not a sourced table):

| Claim | Data file | Live state | Pixels / VLM |
|---|---|---|---|
| Geometry and attributes of the result are correct | yes | yes, if features are fully loaded and readable | no |
| Result is on the map, visible, in the right order, opaque enough | no | yes | yes, noisily |
| View shows the right place / feature in view | no | yes | weakly |
| Filter / selection applied | no | yes, where the engine exposes it and the adapter applies it | weakly |
| Classification, ramp, renderer type | no | yes, once a style model exists | VLM is unreliable (section 4) |
| Labels not collided, legend legible, basemap contrast, render bugs | no | no | yes |
| Agent used correct inputs and method | partly | no | no |

- "Data is enough" holds when the task's deliverable is a dataset or number and no claim is made about what a user sees. It fails for (d) tasks (no file exists) and understates failure for (c) tasks (section 2).
- A state check on a client-rendered vector layer is a superset of a data check only when features are complete; with `partial` tiles, IoU against state can be wrong even though the source file is right — an argument for asserting geometry on data and visibility/order/view on state, not for replacing one with the other.
- ABC's O.g.2 implies state assertions should also verify what did *not* change (other layers still present, basemap untouched); map-assert's exact-order and exact-selection matchers serve that.
- Published evaluator audits imply any state checker should be mutation-tested: perturb the reference state and confirm the score drops.

### Gaps
- No source measures how often engine state and rendered pixels disagree in practice (render bugs, stale frames). The ABC paper's remaining 62k characters and its per-benchmark appendix were not read.

## 6. Raster and 3D outputs: is there a "state vs data" distinction, and how is it tested?

### Takeaway
The distinction exists in principle (cell values vs stretch/colormap; geometry vs camera, extrusion, exaggeration) but this session found little direct evidence: GeoAI benchmarks test rasters as values only, rendering engines test 3D/raster display by golden images, and no agent benchmark asserts on raster display state or 3D scene state.

### Cited Findings
- Raster outputs in GeoAI benchmarks are checked at value level only (CRS, shape, Pearson r, mean relative error; pixel-wise tolerance), never on how they are displayed. [repo] — `/home/user/map-assert/docs/research/benchmarks.md`; GISclaw detail confirmed [P] — [GISclaw](https://arxiv.org/html/2603.26845)
- GISclaw pre-filters blank renders with a deterministic rule (≤5 unique colours) before the VLM — a cheap pixel-level sanity check alongside value checks. [P] — [GISclaw](https://arxiv.org/html/2603.26845)
- Felt's MCP exposes raster read-backs (`get_raster_stats`, `get_raster_histogram`, `sample_raster_value`) separately from style (`update_layer_properties` with FSL), i.e. values and display are separate surfaces for an agent. [P] — [Felt MCP help](https://help.felt.com/felt-ai/mcp)
- Rendering engines test output by image: deck.gl golden images with platform overrides [S] — [deck.gl](https://deck.gl/docs/api-reference/test-utils/snapshot-test-runner); QGIS render checker with colour tolerance, mismatch count, multiple control and anomaly images [S] — [QgsMultiRenderChecker](https://qgis.org/pyqgis/3.34/core/QgsMultiRenderChecker.html).
- 3D analogue from CAD: normalised Chamfer/IoU ignore absolute size and position, so papers add raw-coordinate checks; single-reference geometry aligns poorly with humans (AUC 0.663) compared with property tests (0.928). [S] — [Text-to-CadQuery](https://arxiv.org/pdf/2505.06507); [P] — [CADTests](https://arxiv.org/html/2605.07807v1)
- Vendor 3D agent support is thin: Esri's navigation agent lists 3D tilt as out of scope. [P] — [Esri navigation agent](https://developers.arcgis.com/javascript/latest/references/ai-components/components/arcgis-assistant-navigation-agent/). map-assert verified ArcGIS `SceneView` only for centre, heading, tilt and features. [repo] — `/home/user/map-assert/docs/design.md`

### Inferences
- For rasters the state layer would be small and enumerable (band selection, stretch min/max, colormap, nodata, resampling, opacity); asserting it as data is closer to the chart-trace approach that correlated best with humans than to golden images.
- For 3D, camera pose and layer state are assertable as state; extrusion expressions and terrain exaggeration are style state with the same "raw engine values" problem as 2D symbology. Whether the scene *looks* right is a golden-image problem that even engine maintainers handle with per-platform baselines.
- Demand evidence is weak: no vendor agent or benchmark found manipulates 3D scene state, so this is lower priority than 2D symbology.

### Gaps
- Not retrieved: CesiumJS test practice, `gdalcompare`, rasterio/xarray testing utilities, any benchmark scoring raster symbology or 3D scenes produced by agents, and 3D scene-generation metrics. These tools are known to exist but nothing about them was verified here.
