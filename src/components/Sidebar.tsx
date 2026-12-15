import { quantity } from "../lib/format";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  CircleMinus,
  Columns3,
  Database,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import { resolveNodeLensColor } from "../lib/architectureMetrics";
import { searchNodes } from "../lib/fuzzy";
import {
  getNodeAccess,
  getNodeDatabase,
  getNodeFolderAtDepth,
  getNodeMaterialization,
  getNodeObjectClass,
  getNodeOwner,
  getNodePackage,
  MATERIALIZATION_META,
  nodeSchemaKey,
  NODE_TYPE_META,
  OBJECT_CLASS_META,
} from "../lib/graphUtils";
import type { DataFlowGraph, FilterState, GraphNode } from "../types/graph";
import type { SelectorResult } from "../lib/selectors";
import { Dialog, ObjectIcon } from "./Primitives";

interface Props {
  graph: DataFlowGraph;
  visibleNodes: GraphNode[];
  filters: FilterState;
  onFiltersChange: (next: FilterState) => void;
  onReset: () => void;
  hasActiveFilters: boolean;
  selectorResult?: SelectorResult;
  blastRadiusMap: Map<string, number>;
  maxBlastRadius: number;
  selectedId: string | null;
  droppedIds: string[];
  onSelectNode: (nodeId: string) => void;
  mobileSheet: boolean;
}

type Include =
  | "databases"
  | "schemas"
  | "folders"
  | "classes"
  | "materializations"
  | "owners"
  | "tags"
  | "accesses"
  | "packages";
type Exclude =
  | "excludedDatabases"
  | "excludedSchemas"
  | "excludedFolders"
  | "excludedClasses"
  | "excludedTags";

interface Facet {
  field: Include;
  exclude?: Exclude;
  title: string;
  values: (node: GraphNode) => string[];
  label?: (key: string) => string;
}

const facets: Facet[] = [
  {
    field: "schemas",
    exclude: "excludedSchemas",
    title: "Schemas",
    values: (node) => [nodeSchemaKey(node)],
  },
  {
    field: "databases",
    exclude: "excludedDatabases",
    title: "Databases",
    values: (node) => [getNodeDatabase(node)],
  },
  {
    field: "classes",
    exclude: "excludedClasses",
    title: "Object classes",
    values: (node) => [getNodeObjectClass(node)],
    label: (key) => OBJECT_CLASS_META[key]?.label || key,
  },
  {
    field: "folders",
    exclude: "excludedFolders",
    title: "Folders",
    values: (node) => [
      ...new Set([
        getNodeFolderAtDepth(node, 1),
        getNodeFolderAtDepth(node, 2),
        getNodeFolderAtDepth(node),
      ]),
    ],
  },
  {
    field: "materializations",
    title: "Materialization",
    values: (node) => [getNodeMaterialization(node)],
    label: (key) => MATERIALIZATION_META[key]?.label || key,
  },
  { field: "owners", title: "Owners", values: (node) => [getNodeOwner(node)] },
  { field: "tags", exclude: "excludedTags", title: "Tags", values: (node) => node.tags },
  { field: "accesses", title: "Access", values: (node) => [getNodeAccess(node)] },
  { field: "packages", title: "Packages", values: (node) => [getNodePackage(node)] },
];

function FilterGroup({
  facet,
  options,
  filters,
  update,
}: {
  facet: Facet;
  options: [string, number][];
  filters: FilterState;
  update: Props["onFiltersChange"];
}) {
  const { field, title, label, exclude } = facet;
  const include = filters[field] ?? [];
  const omitted = exclude ? (filters[exclude] ?? []) : [];
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState(
    field === "schemas" || field === "classes" || include.length + omitted.length > 0,
  );
  function toggle(value: string, minus: boolean) {
    const next = { ...filters };
    next[field] =
      minus || include.includes(value) ? include.filter((v) => v !== value) : [...include, value];
    if (exclude)
      next[exclude] =
        minus && !omitted.includes(value) ? [...omitted, value] : omitted.filter((v) => v !== value);
    update(next);
  }
  return (
    <section className="filter-section">
      <button className="tree-toggle" aria-expanded={expanded} onClick={() => setExpanded((v) => !v)}>
        {expanded ? <ChevronDown /> : <ChevronRight />} {title}
        <span>
          {include.length + omitted.length ? include.length + omitted.length + " / " : ""}
          {options.length}
        </span>
      </button>
      {expanded && (
        <div className="filter-options">
          {options.length > 8 && (
            <label className="inline-search">
              <Search />
              <input
                type="search"
                aria-label={"Find " + title}
                placeholder={"Find " + title.toLowerCase()}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
          )}
          {options
            .filter(([key]) => key.toLowerCase().includes(query.trim().toLowerCase()))
            .map(([key, count]) => {
              const active = include.includes(key);
              const negative = omitted.includes(key);
              const name = label?.(key) || key;
              return (
                <div key={key} className="filter-row" data-omit={negative}>
                  <button
                    type="button"
                    title={name}
                    aria-pressed={active}
                    onClick={(e) => toggle(key, Boolean(exclude && e.altKey))}
                  >
                    <span className="tick">{active && <Check />}</span>
                    <span>{name}</span>
                    <small>{count}</small>
                  </button>
                  {exclude && (
                    <button
                      className="minus-btn"
                      onClick={() => toggle(key, true)}
                      aria-pressed={negative}
                      aria-label={"Exclude " + name}
                      title={"Exclude " + name}
                    >
                      <CircleMinus />
                    </button>
                  )}
                </div>
              );
            })}
        </div>
      )}
    </section>
  );
}

function Filters({ graph, filters, onFiltersChange, selectorResult, hasActiveFilters, onReset }: Props) {
  const groups = useMemo(() => {
    const options = facets.map((facet) => {
      const counts = new Map<string, number>();
      for (const node of graph.nodes) {
        for (const key of facet.values(node)) if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      return { facet, options: [...counts.entries()].sort(([a], [b]) => a.localeCompare(b)) };
    });
    return options.filter(
      ({ facet, options }) =>
        options.length && (facet.field !== "databases" || graph.nodes.some((n) => n.database && n.schema)),
    );
  }, [graph]);
  return (
    <div className="sidebar-scroll">
      <div className="selector-field">
        <label className="inline-search">
          <SlidersHorizontal />
          <input
            type="search"
            aria-label="Filter graph by selector"
            placeholder="Name or selector…"
            value={filters.selectorQuery ?? ""}
            onChange={(e) => onFiltersChange({ ...filters, selectorQuery: e.target.value })}
          />
        </label>
        {selectorResult && !selectorResult.valid && <p role="alert">{selectorResult.error}</p>}
        <div>
          <details>
            <summary>Selector help</summary>
            <p>
              Try <code>schema:gold</code>, <code>tag:finance</code>, <code>owner:team</code> or{" "}
              <code>+orders+</code> for both directions.
            </p>
            <p>Select values to include them. The minus button excludes a value.</p>
          </details>
          {hasActiveFilters && (
            <button className="text-action" onClick={onReset}>
              Reset all
            </button>
          )}
        </div>
      </div>
      {groups.map(({ facet, options }) => (
        <FilterGroup
          key={facet.field}
          facet={facet}
          options={options}
          filters={filters}
          update={onFiltersChange}
        />
      ))}
      <div className="display-options">
        {(
          [
            ["showCtes", "Show CTEs"],
            ["hideOrphans", "Hide isolated objects"],
            ["showColumnEdges", "Show column links"],
            ["highlightCycles", "Highlight cycles"],
          ] as const
        ).map(([key, title]) => (
          <label key={key}>
            {title}
            <input
              type="checkbox"
              checked={filters[key]}
              onChange={(e) => onFiltersChange({ ...filters, [key]: e.target.checked })}
            />
          </label>
        ))}
        {filters.showColumnEdges && (
          <p className="filter-note">
            Column links connect visible fields on expanded cards in the horizontal layout.
          </p>
        )}
      </div>
    </div>
  );
}

function Explorer({
  visibleNodes,
  selectedId,
  droppedIds,
  filters,
  blastRadiusMap,
  maxBlastRadius,
  onSelectNode,
}: Props) {
  const [query, setQuery] = useState("");
  const [closed, setClosed] = useState(() => new Set<string>());
  const [limit, setLimit] = useState(250);
  const selected = useRef<HTMLButtonElement>(null);
  const { groups, count } = useMemo(() => {
    const list = query.trim()
      ? searchNodes(visibleNodes, query, visibleNodes.length).map((hit) => hit.node)
      : visibleNodes;
    const groups = new Map<string, GraphNode[]>();
    for (const node of list.slice(0, limit)) {
      const key = nodeSchemaKey(node) || node.folder || (node.type === "cte" ? "CTEs" : "Other objects");
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(node);
    }
    return { groups, count: list.length };
  }, [visibleNodes, query, limit]);
  useEffect(() => {
    selected.current?.scrollIntoView({ block: "nearest" });
  }, [selectedId]);
  const lens = filters.colorLens ?? "layer";
  return (
    <>
      <div className="object-filter">
        <label className="inline-search">
          <Search />
          <input
            type="search"
            aria-label="Filter objects"
            placeholder="Filter objects"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setLimit(250);
            }}
          />
        </label>
      </div>
      <div className="sidebar-scroll object-tree">
        {!count && <p className="empty-message">No matching objects.</p>}
        {[...groups].map(([schema, nodes]) => {
          const expanded = !closed.has(schema);
          return (
            <div className="object-group" key={schema}>
              <button
                type="button"
                className="tree-toggle"
                aria-expanded={expanded}
                title={schema}
                onClick={() => {
                  const next = new Set(closed);
                  if (expanded) next.add(schema);
                  else next.delete(schema);
                  setClosed(next);
                }}
              >
                {expanded ? <ChevronDown /> : <ChevronRight />} <Database />
                <b>{schema}</b>
                <span>{nodes.length}</span>
              </button>
              {expanded &&
                nodes.map((node) => {
                  const isSelected = node.id === selectedId;
                  const cols = node.columns?.length ?? 0;
                  return (
                    <button
                      type="button"
                      key={node.id}
                      ref={isSelected ? selected : null}
                      aria-pressed={isSelected}
                      className="object-row"
                      data-marked={droppedIds.includes(node.id)}
                      title={
                        node.full_name +
                        " · " +
                        NODE_TYPE_META[node.type]?.label +
                        " · " +
                        quantity(cols, "column")
                      }
                      onClick={() => onSelectNode(node.id)}
                    >
                      {lens === "layer" ? (
                        <ObjectIcon type={node.type} />
                      ) : (
                        <i
                          style={{
                            background: resolveNodeLensColor(node, lens, blastRadiusMap, maxBlastRadius),
                          }}
                        />
                      )}
                      <span>{node.label}</span>
                      {!!cols && <small aria-label={quantity(cols, "column")}>{cols}</small>}
                    </button>
                  );
                })}
            </div>
          );
        })}
        {count > limit && (
          <button className="btn ghost" onClick={() => setLimit((n) => n + 250)}>
            Show more ({count - limit} left)
          </button>
        )}
      </div>
    </>
  );
}

function Coverage({ graph, onSelectNode }: Props) {
  const [open, setOpen] = useState(false);
  const { missing, columns, schemas } = useMemo(
    () => ({
      missing: graph.edges.filter((e) => !e.column_lineage?.length),
      columns: graph.nodes.reduce((total, node) => total + (node.columns?.length ?? 0), 0),
      schemas: new Set(graph.nodes.map(nodeSchemaKey).filter(Boolean)).size,
    }),
    [graph],
  );
  const mapped = graph.edges.length - missing.length;
  return (
    <>
      <button
        className="coverage"
        onClick={() => setOpen(true)}
        title="Inspect graph coverage and parser warnings"
      >
        {graph.warnings.length ? <AlertTriangle /> : <Columns3 />}
        <span>
          {mapped} of {quantity(graph.edges.length, "link")} mapped
          {!!graph.warnings.length && <b>{quantity(graph.warnings.length, "parser warning")}</b>}
        </span>
        <ChevronRight />
      </button>
      {open && (
        <Dialog
          title="Lineage coverage"
          subtitle={[
            quantity(graph.nodes.length, "object"),
            quantity(schemas, "schema"),
            quantity(columns, "column"),
          ].join(" · ")}
          onClose={() => setOpen(false)}
          className="coverage-dialog"
        >
          <div className="dialog-scroll">
            <p>
              <b>
                {mapped} of {quantity(graph.edges.length, "link")}
              </b>{" "}
              with at least one column mapping. Partial mappings can still omit expressions, joins and other
              dependencies.
            </p>
            {graph.warnings.map((warning, i) => (
              <p className="inline-note" key={i}>
                {warning}
              </p>
            ))}
            {!!missing.length && (
              <>
                <h3>Links without column mappings</h3>
                {missing.map((edge, i) => (
                  <button
                    key={i}
                    onClick={() => {
                      onSelectNode(edge.target);
                      setOpen(false);
                    }}
                  >
                    <span>{edge.source}</span>
                    <ArrowRight />
                    <span>{edge.target}</span>
                    <ChevronRight />
                  </button>
                ))}
              </>
            )}
          </div>
        </Dialog>
      )}
    </>
  );
}

export function Sidebar(props: Props) {
  const sheet = props.mobileSheet && !props.selectedId;
  const [collapsed, setCollapsed] = useState(
    () => window.innerWidth < 850 && !(sheet && window.innerWidth <= 660),
  );
  const [tab, setTab] = useState<"objects" | "filters">("objects");
  const { graph, filters, onFiltersChange, visibleNodes, hasActiveFilters } = props;
  useEffect(() => {
    const media = matchMedia("(max-width: 849px)");
    const portrait = matchMedia("(max-width: 660px) and (min-height: 560px)");
    const resize = () => setCollapsed(media.matches && !(portrait.matches && sheet));
    resize();
    media.addEventListener("change", resize);
    portrait.addEventListener("change", resize);
    return () => {
      media.removeEventListener("change", resize);
      portrait.removeEventListener("change", resize);
    };
  }, [sheet]);
  useEffect(() => {
    if (props.selectedId && window.innerWidth < 1150) setCollapsed(true);
  }, [props.selectedId]);
  const api = {
    ...props,
    onSelectNode: (id: string) => {
      props.onSelectNode(id);
      if (window.innerWidth < 850) setCollapsed(true);
    },
  };
  if (collapsed)
    return (
      <button
        className="btn icon show-sidebar"
        title="Show filters and objects"
        aria-label="Show filters and objects"
        aria-expanded={false}
        onClick={() => setCollapsed(false)}
      >
        <PanelLeftOpen />
      </button>
    );

  return (
    <aside className={"explorer" + (sheet ? " object-sheet" : "")} aria-label="Object explorer">
      <div className="line-tabs">
        <button aria-pressed={tab === "objects"} onClick={() => setTab("objects")}>
          Objects ({visibleNodes.length})
        </button>
        <button aria-pressed={tab === "filters"} onClick={() => setTab("filters")}>
          Filters{hasActiveFilters && <i title="Active filters" />}
        </button>
        <button
          className="btn icon ghost"
          title="Hide filters and objects"
          aria-label="Hide filters and objects"
          aria-expanded={true}
          onClick={() => setCollapsed(true)}
        >
          <PanelLeftClose />
        </button>
      </div>
      {!!graph.stats.cycles.length && (
        <button
          className="cycle-alert"
          onClick={() => onFiltersChange({ ...filters, highlightCycles: !filters.highlightCycles })}
        >
          <AlertTriangle /> {graph.stats.cycles.length} cycles ·{" "}
          {filters.highlightCycles ? "Hide highlights" : "Highlight"}
        </button>
      )}
      {tab === "objects" ? <Explorer {...api} /> : <Filters {...api} />}
      <Coverage {...api} />
    </aside>
  );
}
