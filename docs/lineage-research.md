# Designing DataFlow for a lineage review

A reviewer should be able to answer three questions without leaving the file. Where did this number come from? What depends on it? What changed since the last review?

## Research method

I compared nine tools and the OpenLineage specification using first-party documentation, design decisions and published interface captures. The links below pin the revisions reviewed on 15 December 2026. The comparison covers documented behavior. It does not measure competitor performance, subscription availability or user preferences. The hands-on work used DataFlow and its bundled examples.

I prioritized patterns that help answer those three questions, have supporting evidence in a SQL file or manifest, and work in a downloaded report. The home screen offers a real trace. The graph keeps search in reach. Reports, comparison and architecture views open on demand. A reader can go back without reconstructing a filtered view.

## What informed the design

| Product and evidence | What works well | DataFlow decision |
| --- | --- | --- |
| dbt Catalog · [Explore][dbt-find] · [Column evolution][dbt-field] · [Exposures][dbt-bi] | Search can start with a field or code fragment. A column's path distinguishes a reused value, a rename and a transformation. Exposures give the downstream path a business endpoint. | Global search ranks exact fields and searches object names, SQL and documentation. Select a field to see recorded mappings and the target definition. Show exposures when supplied by dbt. |
| DataHub · [Impact][hub-impact] · [Group by][hub-groups] · [Filters][hub-filter] | Distance, ownership, type and a filtered CSV turn a graph into a review list. Grouping can preserve connectivity through hidden assets. | Count each reachable object once at its shortest distance. Offer direct, indirect and all, plus one shortest path per result. Default graph edges are direct. Bridging hidden objects and showing neighbors are explicit choices. |
| OpenMetadata · [Settled zoom][om-zoom] · [Weighted edges][om-weight] · [Canvas evidence][om-preview] | Waiting for a zoom gesture to settle avoids several successive drills. A weight explains how many asset links a grouped connection represents. | Start the large banking example with 16 first-level groups. Show grouped link counts, expand near the pointer after zoom settles, and keep manual controls. A group count describes connections, never row volume. |
| Recce · [Lineage diff][recce-diff] · [Impact radius][recce-radius] · [Interface][recce-screen] | Distinguishing modified resources from downstream impact gives reviewers a way to prioritize. Recce also documents fine-grained column impact. | Compare local snapshots by ID, show old and new definitions, and label unchanged downstream objects separately. Impact in this comparison is object-level. Use a field trace for column evidence. |
| AltimateAI Power User for dbt · [Code transformations][power] · [Interface][power-screen] | Code beside the path lets a reader inspect the transformation in context. | Expand one mapping to see the source, target, hop count and available SQL. The target name is highlighted as a reading aid. A missing definition is labeled. |
| SQLMesh · [Historical browser guide][mesh] · [Connected selection][mesh-screen] | Its connected selection makes a busy graph legible. The guide explicitly marks this browser UI deprecated. | Temporary trace, focused path and architecture selections have a visible scope and a return action. Escape restores the previous context. |
| Marquez · [Column lineage][marquez] and the [OpenLineage column facet][ol] | A relationship can describe value flow or an indirect dependency. The distinction matters when a join changes which rows qualify. | Preserve the parser's mapping type. A join key gets an explanation. An unmapped table link stays visible in coverage and never creates a fabricated field link. |
| Microsoft Fabric · [Lineage][fabric-graph] · [Impact and privacy][fabric-impact] | Workspace boundaries, permission limits and immediate versus transitive consumers are visible parts of an impact report. | State the report scope. Graph filters are presentation controls. Offer a structure-only share and explain what remains visible. A downloaded file has no service-side permissions. |
| Apache Superset · [Search and filters][superset-filter] · [Exploration][superset-explore] | Independent search and filter resets, pivoted summaries and exportable results help reviewers narrow a question. | Keep object filtering separate from global search. Let a reader reset filters, inspect a matrix cell or coupling pair, open its graph, then return to the same selection. |

## What changed on the same examples

The before and after views used a 1440 × 900 Chromium viewport. These are fixture observations, with no claim about task completion times.

| Task | Earlier behavior | Current check |
| --- | --- | --- |
| Read Snowflake on first open | The fit indicator showed 45%. | The graph fits at 63% with 19 objects and 20 links. |
| Investigate `gold.mv_daily_gmv.gmv_usd` | The inspector listed columns, leaving the transformation to be located in SQL. | Search for `gmv_usd` and open the first step. The trace has five upstream and one downstream mapping. The target SQL includes `SUM(f.amount_usd)`. |
| Find an upstream owner or dependency | The canvas showed relationships without an exportable, distance-filtered report. | The view has ten upstream objects, one direct. Indirect plus `raw` yields four rows. Following a path and returning preserves the report. |
| Review a definition change | File-to-file comparison required an external diff. | A synthetic baseline using `MAX` instead of `SUM` produces one modified view and one potentially affected downstream report. A metadata-only change does not propagate. |
| Inspect the banking warehouse | The initial display split the graph into 41 detailed groups. | 180 objects and 234 links open as 16 groups. Coverage reports that 211 links have at least one mapping. |
| Review cross-schema dependencies | Treating a general SQL view as an architectural layer generated six misleading findings on Snowflake. | Layer checks use declared or dbt-derived evidence. A pair of opposite group relationships alone cannot establish an object cycle. |
| Share a report | A full export could include the source file path, SQL and private descriptions. | The optional structural projection drops those fields. It keeps names, types, keys, relationships and their mapping categories. Recipients can still learn the structure of the system. |

## Check a number defined outside SQL

The dbt [metric definitions][dbt-metrics] and [semantic models][dbt-models] explain why a metric can depend on other metrics, a filtered expression or a time window. A reviewer needs the definition behind each step. In the [orders example](../examples/dbt_orders), search for `weekly_sales` and select **Trace column**. The first step shows the one-week window. Expand `gross_sales` to see `gross_sales - deductions`, where `deductions` refers to `discount`. Selecting **dbt Metric** instead opens the object. The search result shows the package ID to distinguish projects that use the same name.

I also tested the two parsers on the 34 project, model and seed files from [dbt Labs' Jaffle Shop][jaffle] without compiling templates or connecting to a warehouse. Both returned the same graph with 80 objects including 23 metrics, 76 links and 283 field mappings. Of the 76 links, 63 had field mappings. Both reported five models with unresolved macros. This checks agreement between parsers. Runtime behavior still needs validation against actual data.

To reproduce, use a clean checkout of the linked revision, with no generated manifest. From the app repository, run `bun scripts/check-parity.ts ../dataflow-generator ../jaffle-shop` after the [verification prerequisites](../README.md#verification).

[dbt-metrics]: https://github.com/dbt-labs/docs.getdbt.com/blob/61d18381093e47ea14b66929f394b25b365cdb9e/website/docs/docs/build/metrics-overview.md
[dbt-models]: https://github.com/dbt-labs/docs.getdbt.com/blob/61d18381093e47ea14b66929f394b25b365cdb9e/website/docs/docs/build/semantic-models.md
[jaffle]: https://github.com/dbt-labs/jaffle-shop/tree/5beb145b00f5465ec759cfcdd9745e858818cf95

## Boundaries that affect decisions

- **Evidence quality.** Coverage counts links with one or more mappings. Even complete link coverage can miss individual expressions, macros, dynamic SQL and runtime consumers. Start from a compiled dbt manifest when available. Inspect warnings and target SQL before acting.
- **Change detection.** Matching uses object IDs. A changed ID usually appears as an addition and a removal. Definition comparison is textual after trimming and normalizing line endings. Two structurally identical files can produce different data. Comparing a structure-only file limits both sides to structural fields.
- **Scope.** Impact walks the loaded graph independently of the visible diagram. A graph imported from a focused export already has a narrower boundary. A saved workspace is a local snapshot. Reload the source to update it.
- **Release evidence.** The [verification steps](../README.md#verification) cover local parsing, keyboard and touch interaction, change detection, report exports and offline reopening. The [release workflow](../.github/workflows/release.yml) exercises Windows, macOS and Linux packages. Publisher signing, testing with assistive technology and validating representative warehouse samples remain separate checks.

[dbt-find]: https://github.com/dbt-labs/docs.getdbt.com/blob/61d18381093e47ea14b66929f394b25b365cdb9e/website/docs/docs/explore/explore-projects.md
[dbt-field]: https://github.com/dbt-labs/docs.getdbt.com/blob/61d18381093e47ea14b66929f394b25b365cdb9e/website/docs/docs/explore/column-level-lineage.md
[dbt-bi]: https://github.com/dbt-labs/docs.getdbt.com/blob/61d18381093e47ea14b66929f394b25b365cdb9e/website/docs/docs/explore/view-downstream-exposures.md
[hub-impact]: https://github.com/datahub-project/datahub/blob/34338b1e8b6cfa2a3a48d4fb06e987180c4340a4/docs/act-on-metadata/impact-analysis.md
[hub-groups]: https://github.com/datahub-project/datahub/blob/34338b1e8b6cfa2a3a48d4fb06e987180c4340a4/docs/features/feature-guides/lineage-group-by/using-group-by.md
[hub-filter]: https://github.com/datahub-project/datahub/blob/34338b1e8b6cfa2a3a48d4fb06e987180c4340a4/docs/features/feature-guides/lineage-group-by/filtering-grouped-lineage.md
[om-zoom]: https://github.com/open-metadata/OpenMetadata/blob/db6d3a228eca6f36ede3445aee24f1be4f2ce9fe/docs/decisions/2026-10-27-lineage-semantic-zoom-drills-at-35-percent-after-settling.md
[om-weight]: https://github.com/open-metadata/OpenMetadata/blob/db6d3a228eca6f36ede3445aee24f1be4f2ce9fe/docs/decisions/2026-11-13-lineage-scene-edges-weigh-the-asset-edges-they-stand-for.md
[om-preview]: https://github.com/open-metadata/OpenMetadata/blob/db6d3a228eca6f36ede3445aee24f1be4f2ce9fe/docs/decisions/2026-11-26-lineage-canvas-hit-tests-trigger-pipeline-previews.md
[recce-diff]: https://github.com/DataRecce/recce-docs/blob/a27a299f4a56d97693c2e61d010fa38bcfcf115a/docs/what-you-can-explore/lineage-diff.md
[recce-radius]: https://github.com/DataRecce/recce-docs/blob/a27a299f4a56d97693c2e61d010fa38bcfcf115a/docs/what-you-can-explore/impact-radius.md
[recce-screen]: https://github.com/DataRecce/recce-docs/blob/a27a299f4a56d97693c2e61d010fa38bcfcf115a/docs/assets/images/features/lineage-diff.png
[power]: https://github.com/AltimateAI/vscode-dbt-power-user/blob/46ed31465a1b7250898c8c49e7c43e9525a3601d/documentation/docs/discover/viewlineage.md
[power-screen]: https://github.com/AltimateAI/vscode-dbt-power-user/blob/46ed31465a1b7250898c8c49e7c43e9525a3601d/documentation/docs/discover/images/lineageSaaS.png
[mesh]: https://github.com/TobikoData/sqlmesh/blob/04cc63cd68fd8bd759f138bccab58564fd136c51/docs/guides/ui.md
[mesh-screen]: https://github.com/TobikoData/sqlmesh/blob/04cc63cd68fd8bd759f138bccab58564fd136c51/docs/guides/ui/ui-guide_lineage-all-connected.png
[marquez]: https://github.com/MarquezProject/marquez/blob/180f37b22387146187af1ef0279e3ee1d1ccd789/docs/blog/2022-10-25-column-lineage-demo.mdx
[ol]: https://github.com/OpenLineage/OpenLineage/blob/807fcc5a0d20df0f3b263e660d1818e78d7c1382/spec/facets/ColumnLineageDatasetFacet.json
[fabric-graph]: https://github.com/MicrosoftDocs/fabric-docs/blob/492ae7055a2627a27fb2e315c755362d8cdc092b/docs/governance/lineage.md
[fabric-impact]: https://github.com/MicrosoftDocs/fabric-docs/blob/492ae7055a2627a27fb2e315c755362d8cdc092b/docs/governance/impact-analysis.md
[superset-filter]: https://github.com/apache/superset/blob/c20e7c751bcb598a641f752b6e6f9ab2358f077d/docs/developer_docs/guidelines/frontend/list-view-search-and-filters.md
[superset-explore]: https://github.com/apache/superset/blob/c20e7c751bcb598a641f752b6e6f9ab2358f077d/docs/docs/using-superset/exploring-data.mdx
