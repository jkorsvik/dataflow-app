use crate::models::{
    merge_column_mappings, ColumnLineageEdge, ColumnMapping, ColumnTraceResult, DataFlowGraph,
    Dialect, Edge, EdgeKind, GraphStats, Node, NodeType, PathsBetweenResult,
};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet, VecDeque};

type Adjacency = (HashMap<String, BTreeSet<String>>, HashMap<String, BTreeSet<String>>);

fn adjacency(graph: &DataFlowGraph) -> Adjacency {
    let valid: HashSet<&str> = graph.nodes.iter().map(|n| n.id.as_str()).collect();
    let mut down: HashMap<String, BTreeSet<String>> = HashMap::new();
    let mut up: HashMap<String, BTreeSet<String>> = HashMap::new();
    for id in &valid {
        down.insert((*id).to_string(), BTreeSet::new());
        up.insert((*id).to_string(), BTreeSet::new());
    }
    for e in &graph.edges {
        if valid.contains(e.source.as_str()) && valid.contains(e.target.as_str()) && e.source != e.target {
            if let Some(s) = down.get_mut(&e.source) {
                s.insert(e.target.clone());
            }
            if let Some(t) = up.get_mut(&e.target) {
                t.insert(e.source.clone());
            }
        }
    }
    (down, up)
}

pub fn find_cycles(graph: &DataFlowGraph) -> Vec<Vec<String>> {
    let (down, _) = adjacency(graph);
    let mut index: usize = 0;
    let mut indices: HashMap<String, usize> = HashMap::new();
    let mut lowlink: HashMap<String, usize> = HashMap::new();
    let mut stack: Vec<String> = Vec::new();
    let mut on_stack: HashSet<String> = HashSet::new();
    let mut sccs: Vec<Vec<String>> = Vec::new();

    #[allow(clippy::too_many_arguments)]
    fn strongconnect(
        v: &str,
        down: &HashMap<String, BTreeSet<String>>,
        index: &mut usize,
        indices: &mut HashMap<String, usize>,
        lowlink: &mut HashMap<String, usize>,
        stack: &mut Vec<String>,
        on_stack: &mut HashSet<String>,
        sccs: &mut Vec<Vec<String>>,
    ) {
        indices.insert(v.to_string(), *index);
        lowlink.insert(v.to_string(), *index);
        *index += 1;
        stack.push(v.to_string());
        on_stack.insert(v.to_string());

        if let Some(neighbors) = down.get(v) {
            for w in neighbors {
                if !indices.contains_key(w.as_str()) {
                    strongconnect(w, down, index, indices, lowlink, stack, on_stack, sccs);
                    let w_low = lowlink[w.as_str()];
                    if let Some(v_low) = lowlink.get_mut(v) {
                        *v_low = (*v_low).min(w_low);
                    }
                } else if on_stack.contains(w.as_str()) {
                    let w_idx = indices[w.as_str()];
                    if let Some(v_low) = lowlink.get_mut(v) {
                        *v_low = (*v_low).min(w_idx);
                    }
                }
            }
        }

        if lowlink[v] == indices[v] {
            let mut comp = Vec::new();
            while let Some(w) = stack.pop() {
                on_stack.remove(&w);
                let done = w == v;
                comp.push(w);
                if done {
                    break;
                }
            }
            if comp.len() > 1 {
                comp.sort();
                sccs.push(comp);
            }
        }
    }

    let mut keys: Vec<String> = down.keys().cloned().collect();
    keys.sort();
    for k in keys {
        if !indices.contains_key(&k) {
            strongconnect(
                &k,
                &down,
                &mut index,
                &mut indices,
                &mut lowlink,
                &mut stack,
                &mut on_stack,
                &mut sccs,
            );
        }
    }
    sccs.sort();
    sccs
}

pub fn compute_stats(graph: &DataFlowGraph) -> GraphStats {
    let (down, up) = adjacency(graph);
    let mut databases: BTreeMap<String, usize> = BTreeMap::new();
    let mut types: BTreeMap<String, usize> = BTreeMap::new();
    let mut roots = Vec::new();
    let mut leaves = Vec::new();
    let mut orphans = Vec::new();

    let mut sorted_nodes: Vec<&Node> = graph.nodes.iter().collect();
    sorted_nodes.sort_by(|a, b| a.id.cmp(&b.id));

    for node in sorted_nodes {
        *types.entry(node.node_type.as_str().to_string()).or_insert(0) += 1;
        if !node.database.is_empty() && node.node_type != NodeType::Cte {
            *databases.entry(node.database.clone()).or_insert(0) += 1;
        }
        let in_deg = up.get(&node.id).map(|s| s.len()).unwrap_or(0);
        let out_deg = down.get(&node.id).map(|s| s.len()).unwrap_or(0);
        if in_deg == 0 && out_deg == 0 {
            orphans.push(node.id.clone());
        } else if in_deg == 0 {
            roots.push(node.id.clone());
        } else if out_deg == 0 {
            leaves.push(node.id.clone());
        }
    }

    let valid: HashSet<&str> = graph.nodes.iter().map(|n| n.id.as_str()).collect();
    let edge_count = graph
        .edges
        .iter()
        .filter(|e| valid.contains(e.source.as_str()) && valid.contains(e.target.as_str()) && e.source != e.target)
        .count();

    GraphStats {
        node_count: graph.nodes.len(),
        edge_count,
        databases,
        types,
        roots,
        leaves,
        orphans,
        cycles: find_cycles(graph),
    }
}

pub fn resolve_node_ids(graph: &DataFlowGraph, queries: &[String]) -> (Vec<String>, Vec<String>) {
    let mut resolved = Vec::new();
    let mut seen = HashSet::new();
    let mut missing = Vec::new();

    for q in queries {
        let q_low = q.to_lowercase();
        let mut found: Vec<String> = graph
            .nodes
            .iter()
            .filter(|n| n.id == *q)
            .map(|n| n.id.clone())
            .collect();
        if found.is_empty() {
            found = graph
                .nodes
                .iter()
                .filter(|n| n.id.to_lowercase() == q_low || n.full_name.to_lowercase() == q_low)
                .map(|n| n.id.clone())
                .collect();
        }
        if found.is_empty() {
            found = graph
                .nodes
                .iter()
                .filter(|n| n.label.to_lowercase() == q_low)
                .map(|n| n.id.clone())
                .collect();
        }
        if found.is_empty() {
            missing.push(q.clone());
        } else {
            for id in found {
                if seen.insert(id.clone()) {
                    resolved.push(id);
                }
            }
        }
    }

    (resolved, missing)
}

fn bfs(adj: &HashMap<String, BTreeSet<String>>, start: &str, max_depth: Option<usize>) -> BTreeSet<String> {
    let mut visited = BTreeSet::new();
    let mut queue: VecDeque<(String, usize)> = VecDeque::new();
    queue.push_back((start.to_string(), 0));
    while let Some((cur, depth)) = queue.pop_front() {
        if let Some(max_d) = max_depth {
            if depth >= max_d {
                continue;
            }
        }
        if let Some(neighbors) = adj.get(&cur) {
            for nxt in neighbors {
                if nxt != start && visited.insert(nxt.clone()) {
                    queue.push_back((nxt.clone(), depth + 1));
                }
            }
        }
    }
    visited
}

pub fn ancestors(graph: &DataFlowGraph, node_id: &str, max_depth: Option<usize>) -> BTreeSet<String> {
    let (_, up) = adjacency(graph);
    if !up.contains_key(node_id) {
        return BTreeSet::new();
    }
    bfs(&up, node_id, max_depth)
}

pub fn descendants(graph: &DataFlowGraph, node_id: &str, max_depth: Option<usize>) -> BTreeSet<String> {
    let (down, _) = adjacency(graph);
    if !down.contains_key(node_id) {
        return BTreeSet::new();
    }
    bfs(&down, node_id, max_depth)
}

pub fn paths_between(graph: &DataFlowGraph, start_id: &str, end_id: &str) -> PathsBetweenResult {
    let valid: HashSet<&str> = graph.nodes.iter().map(|n| n.id.as_str()).collect();
    if !valid.contains(start_id) || !valid.contains(end_id) {
        return PathsBetweenResult::default();
    }
    if start_id == end_id {
        return PathsBetweenResult {
            node_ids: vec![start_id.to_string()],
            edges: Vec::new(),
        };
    }
    let mut forward = descendants(graph, start_id, None);
    forward.insert(start_id.to_string());
    if !forward.contains(end_id) {
        return PathsBetweenResult::default();
    }
    let mut backward = ancestors(graph, end_id, None);
    backward.insert(end_id.to_string());
    let on_path: BTreeSet<String> = forward.intersection(&backward).cloned().collect();
    let edges: Vec<Edge> = graph
        .edges
        .iter()
        .filter(|e| e.source != e.target && on_path.contains(&e.source) && on_path.contains(&e.target))
        .cloned()
        .collect();
    PathsBetweenResult {
        node_ids: on_path.into_iter().collect(),
        edges,
    }
}

pub fn trace_column_lineage(graph: &DataFlowGraph, node_id: &str, column_name: &str) -> ColumnTraceResult {
    let (resolved, missing) = resolve_node_ids(graph, &[node_id.to_string()]);
    if !missing.is_empty() || resolved.is_empty() || column_name.trim().is_empty() {
        return ColumnTraceResult {
            origin: [node_id.to_string(), column_name.to_string()],
            nodes: Vec::new(),
            edges: Vec::new(),
        };
    }

    let root_id = resolved[0].clone();
    let node_map: HashMap<&str, &Node> = graph.nodes.iter().map(|n| (n.id.as_str(), n)).collect();
    let col_low = column_name.trim().to_lowercase();
    let mut canonical_col = column_name.trim().to_string();
    if let Some(root_nd) = node_map.get(root_id.as_str()) {
        for c in &root_nd.columns {
            if c.name.to_lowercase() == col_low {
                canonical_col = c.name.clone();
                break;
            }
        }
    }

    let canon_col = |nid: &str, cname: &str| -> String {
        if let Some(nd) = node_map.get(nid) {
            let low = cname.to_lowercase();
            for c in &nd.columns {
                if c.name.to_lowercase() == low {
                    return c.name.clone();
                }
            }
        }
        cname.to_string()
    };

    type ColEntry = (String, String, String, String);
    let mut down_adj: HashMap<(String, String), Vec<ColEntry>> = HashMap::new();
    let mut up_adj: HashMap<(String, String), Vec<ColEntry>> = HashMap::new();
    for edge in &graph.edges {
        for m in &edge.column_lineage {
            let sc = canon_col(&edge.source, &m.source_column);
            let tc = canon_col(&edge.target, &m.target_column);
            down_adj
                .entry((edge.source.clone(), sc.to_lowercase()))
                .or_default()
                .push((edge.target.clone(), tc.clone(), sc.clone(), m.transform.clone()));
            up_adj
                .entry((edge.target.clone(), tc.to_lowercase()))
                .or_default()
                .push((edge.source.clone(), sc, tc, m.transform.clone()));
        }
    }

    let mut visited_nodes: BTreeMap<(String, String), [String; 2]> = BTreeMap::new();
    visited_nodes.insert(
        (root_id.clone(), col_low.clone()),
        [root_id.clone(), canonical_col.clone()],
    );
    let mut traced_edges: BTreeMap<(String, String, String, String, String), ColumnLineageEdge> =
        BTreeMap::new();

    // Upstream BFS
    let mut up_q: VecDeque<(String, String)> = VecDeque::new();
    let mut seen_up: HashSet<(String, String)> = HashSet::new();
    up_q.push_back((root_id.clone(), canonical_col.clone()));
    seen_up.insert((root_id.clone(), col_low.clone()));
    while let Some((cur_id, cur_col)) = up_q.pop_front() {
        if let Some(nexts) = up_adj.get(&(cur_id.clone(), cur_col.to_lowercase())) {
            for (src_id, src_col, tgt_col, tx) in nexts {
                let ek = (
                    src_id.clone(),
                    src_col.to_lowercase(),
                    cur_id.clone(),
                    tgt_col.to_lowercase(),
                    tx.clone(),
                );
                traced_edges.insert(
                    ek,
                    ColumnLineageEdge {
                        source: src_id.clone(),
                        source_column: src_col.clone(),
                        target: cur_id.clone(),
                        target_column: tgt_col.clone(),
                        transform: tx.clone(),
                    },
                );
                let nk = (src_id.clone(), src_col.to_lowercase());
                visited_nodes.insert(nk.clone(), [src_id.clone(), src_col.clone()]);
                if seen_up.insert(nk) {
                    up_q.push_back((src_id.clone(), src_col.clone()));
                }
            }
        }
    }

    // Downstream BFS
    let mut down_q: VecDeque<(String, String)> = VecDeque::new();
    let mut seen_down: HashSet<(String, String)> = HashSet::new();
    down_q.push_back((root_id.clone(), canonical_col.clone()));
    seen_down.insert((root_id.clone(), col_low));
    while let Some((cur_id, cur_col)) = down_q.pop_front() {
        if let Some(nexts) = down_adj.get(&(cur_id.clone(), cur_col.to_lowercase())) {
            for (tgt_id, tgt_col, src_col, tx) in nexts {
                let ek = (
                    cur_id.clone(),
                    src_col.to_lowercase(),
                    tgt_id.clone(),
                    tgt_col.to_lowercase(),
                    tx.clone(),
                );
                traced_edges.insert(
                    ek,
                    ColumnLineageEdge {
                        source: cur_id.clone(),
                        source_column: src_col.clone(),
                        target: tgt_id.clone(),
                        target_column: tgt_col.clone(),
                        transform: tx.clone(),
                    },
                );
                let nk = (tgt_id.clone(), tgt_col.to_lowercase());
                visited_nodes.insert(nk.clone(), [tgt_id.clone(), tgt_col.clone()]);
                if seen_down.insert(nk) {
                    down_q.push_back((tgt_id.clone(), tgt_col.clone()));
                }
            }
        }
    }

    ColumnTraceResult {
        origin: [root_id, canonical_col],
        nodes: visited_nodes.into_values().collect(),
        edges: traced_edges.into_values().collect(),
    }
}

pub fn topological_order(graph: &DataFlowGraph, subset: Option<&HashSet<String>>) -> (Vec<String>, Vec<Vec<String>>) {
    let all_ids: HashSet<String> = graph.nodes.iter().map(|n| n.id.clone()).collect();
    let node_ids: HashSet<String> = match subset {
        Some(sub) => sub.intersection(&all_ids).cloned().collect(),
        None => all_ids,
    };
    let mut down: HashMap<String, BTreeSet<String>> = HashMap::new();
    let mut in_deg: HashMap<String, usize> = HashMap::new();
    for id in &node_ids {
        down.insert(id.clone(), BTreeSet::new());
        in_deg.insert(id.clone(), 0);
    }
    for e in &graph.edges {
        if node_ids.contains(&e.source) && node_ids.contains(&e.target) && e.source != e.target {
            if let Some(targets) = down.get_mut(&e.source) {
                if targets.insert(e.target.clone()) {
                    *in_deg.entry(e.target.clone()).or_insert(0) += 1;
                }
            }
        }
    }

    let mut ready: BTreeSet<String> = in_deg
        .iter()
        .filter_map(|(id, deg)| if *deg == 0 { Some(id.clone()) } else { None })
        .collect();
    let mut order = Vec::new();
    while let Some(u) = ready.pop_first() {
        order.push(u.clone());
        if let Some(vs) = down.get(&u) {
            for v in vs {
                if let Some(d) = in_deg.get_mut(v) {
                    *d -= 1;
                    if *d == 0 {
                        ready.insert(v.clone());
                    }
                }
            }
        }
    }

    let ordered_set: HashSet<String> = order.iter().cloned().collect();
    let mut remaining: Vec<String> = node_ids
        .iter()
        .filter(|id| !ordered_set.contains(*id))
        .cloned()
        .collect();
    remaining.sort();

    let mut cycle_groups = Vec::new();
    if !remaining.is_empty() {
        let rem_set: HashSet<String> = remaining.iter().cloned().collect();
        let sub = DataFlowGraph {
            nodes: graph.nodes.iter().filter(|n| rem_set.contains(&n.id)).cloned().collect(),
            edges: graph
                .edges
                .iter()
                .filter(|e| rem_set.contains(&e.source) && rem_set.contains(&e.target))
                .cloned()
                .collect(),
            ..Default::default()
        };
        cycle_groups = find_cycles(&sub);
        order.extend(remaining);
    }

    (order, cycle_groups)
}

pub fn generate_drop_script(
    graph: &DataFlowGraph,
    targets: &[String],
    cascade: bool,
    include_dependents: bool,
    dialect: Option<Dialect>,
) -> String {
    let (resolved, _) = resolve_node_ids(graph, targets);
    let resolved_dialect = dialect.unwrap_or(graph.dialect);
    let mut lines = vec![
        format!("-- DataFlow DROP script ({}) — reverse topological order", resolved_dialect.as_str()),
        format!("-- Requested targets: {}", targets.join(", ")),
    ];

    if resolved.is_empty() {
        lines.push("-- No matching droppable objects found.".to_string());
        return lines.join("\n");
    }

    let node_map: HashMap<&str, &Node> = graph.nodes.iter().map(|n| (n.id.as_str(), n)).collect();
    let explicit: HashSet<String> = resolved.iter().cloned().collect();
    let mut drop_set: HashSet<String> = explicit;

    if include_dependents {
        for nid in &resolved {
            for d in descendants(graph, nid, None) {
                if let Some(dn) = node_map.get(d.as_str()) {
                    let mat = dn
                        .metadata
                        .get("materialized")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim()
                        .to_lowercase();
                    if mat != "ephemeral"
                        && !matches!(
                            dn.node_type,
                            NodeType::Cte
                                | NodeType::DbtExposure
                                | NodeType::DbtMetric
                                | NodeType::DbtSemanticModel
                                | NodeType::DbtAnalysis
                                | NodeType::DbtSavedQuery
                                | NodeType::Datasource
                        )
                    {
                        drop_set.insert(d);
                    }
                }
            }
        }
    }

    let (topo, cycles) = topological_order(graph, Some(&drop_set));
    if !cycles.is_empty() {
        let cycle_str: Vec<String> = cycles.iter().map(|c| c.join(" -> ")).collect();
        lines.push(format!("-- WARNING: Dependency cycles detected ({}).", cycle_str.join("; ")));
    }

    let suffix = if cascade && !matches!(resolved_dialect, Dialect::Mysql | Dialect::Tsql) {
        " CASCADE"
    } else {
        ""
    };

    for nid in topo.into_iter().rev() {
        if let Some(node) = node_map.get(nid.as_str()) {
            let mat = node
                .metadata
                .get("materialized")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_lowercase();
            if mat == "ephemeral"
                || matches!(
                    node.node_type,
                    NodeType::Cte
                        | NodeType::DbtExposure
                        | NodeType::DbtMetric
                        | NodeType::DbtSemanticModel
                        | NodeType::DbtAnalysis
                        | NodeType::DbtSavedQuery
                        | NodeType::Datasource
                )
            {
                continue;
            }
            let kw = drop_object_keyword(node.node_type, &mat, resolved_dialect);
            lines.push(format!("DROP {kw} IF EXISTS {}{suffix};", node.full_name));
        }
    }

    lines.join("\n")
}

fn drop_object_keyword(node_type: NodeType, mat: &str, dialect: Dialect) -> &'static str {
    if node_type == NodeType::DynamicTable
        || matches!(mat, "dynamic_table" | "streaming_table" | "summary")
    {
        if mat == "streaming_table" {
            "STREAMING TABLE"
        } else if dialect == Dialect::Denodo && mat == "summary" {
            "SUMMARY"
        } else {
            "DYNAMIC TABLE"
        }
    } else if mat == "materialized_view" || node_type == NodeType::MaterializedView {
        "MATERIALIZED VIEW"
    } else if mat == "external_table" {
        "EXTERNAL TABLE"
    } else if mat == "foreign_table" {
        "FOREIGN TABLE"
    } else if dialect == Dialect::Denodo && mat == "interface_view" {
        "INTERFACE VIEW"
    } else if dialect == Dialect::Denodo && mat == "materialized_table" {
        "MATERIALIZED TABLE"
    } else if dialect == Dialect::Denodo && mat == "remote_table" {
        "REMOTE TABLE"
    } else if node_type == NodeType::Function {
        if mat == "macro" {
            "MACRO"
        } else {
            "FUNCTION"
        }
    } else if node_type == NodeType::Procedure {
        "PROCEDURE"
    } else if node_type == NodeType::Stream {
        "STREAM"
    } else if node_type == NodeType::Task {
        "TASK"
    } else if node_type == NodeType::Stage {
        "STAGE"
    } else if node_type == NodeType::Wrapper {
        "WRAPPER"
    } else if matches!(node_type, NodeType::View | NodeType::BaseView)
        || matches!(mat, "view" | "temp_view" | "secure_view")
    {
        "VIEW"
    } else if node_type == NodeType::DbtModel {
        match mat {
            "table" | "incremental" | "microbatch" => "TABLE",
            "materialized_view" => "MATERIALIZED VIEW",
            "dynamic_table" => "DYNAMIC TABLE",
            "streaming_table" => "STREAMING TABLE",
            _ => "VIEW",
        }
    } else {
        "TABLE"
    }
}

pub fn render_mermaid(graph: &DataFlowGraph, direction: &str) -> String {
    let dir_upper = direction.to_uppercase();
    let dir = match dir_upper.as_str() {
        "LR" | "RL" | "TB" | "TD" | "BT" => dir_upper.as_str(),
        _ => "LR",
    };
    let safe_id = |raw: &str| -> String {
        let mut out = String::from("n_");
        for ch in raw.chars() {
            if ch.is_ascii_alphanumeric() || ch == '_' {
                out.push(ch);
            } else {
                out.push('_');
            }
        }
        out
    };

    let mut lines = vec![format!("flowchart {dir}")];
    for node in &graph.nodes {
        let lbl = node.label.replace('"', "'");
        let mid = safe_id(&node.id);
        match node.node_type {
            NodeType::Table | NodeType::DbtSeed | NodeType::BaseView | NodeType::Datasource => {
                lines.push(format!("  {mid}[(\"{lbl}\")]"))
            }
            NodeType::DynamicTable | NodeType::DbtExposure | NodeType::DbtMetric => {
                lines.push(format!("  {mid}([\"{lbl}\"])"))
            }
            NodeType::Function
            | NodeType::Procedure
            | NodeType::Task
            | NodeType::MaterializedView
            | NodeType::DbtSnapshot
            | NodeType::DbtSemanticModel => lines.push(format!("  {mid}[[\"{lbl}\"]]")),
            NodeType::Cte | NodeType::Wrapper | NodeType::Stream | NodeType::Stage => {
                lines.push(format!("  {mid}{{{{\"{lbl}\"}}}}"))
            }
            NodeType::DbtAnalysis | NodeType::DbtSavedQuery => {
                lines.push(format!("  {mid}(\"{lbl}\")"))
            }
            _ => lines.push(format!("  {mid}[\"{lbl}\"]")),
        }
    }
    for edge in &graph.edges {
        let src = safe_id(&edge.source);
        let tgt = safe_id(&edge.target);
        match edge.kind {
            EdgeKind::ForeignKey => lines.push(format!("  {src} -. fk .-> {tgt}")),
            EdgeKind::Implementation => lines.push(format!("  {src} -. impl .-> {tgt}")),
            EdgeKind::WrapperSource => lines.push(format!("  {src} -. wrapper .-> {tgt}")),
            EdgeKind::Association => lines.push(format!("  {src} <-- assoc --> {tgt}")),
            EdgeKind::DbtSource => lines.push(format!("  {src} -. source .-> {tgt}")),
            _ => lines.push(format!("  {src} --> {tgt}")),
        }
    }
    lines.join("\n")
}

pub fn merge_graphs(mut base: DataFlowGraph, incoming: DataFlowGraph) -> DataFlowGraph {
    let mut node_map: BTreeMap<String, Node> = base
        .nodes
        .into_iter()
        .map(|n| (n.id.clone(), n))
        .collect();
    for node in incoming.nodes {
        if let Some(existing) = node_map.get_mut(&node.id) {
            existing.merge_from(node);
        } else {
            node_map.insert(node.id.clone(), node);
        }
    }

    let mut edge_map: BTreeMap<(String, String, EdgeKind), Vec<ColumnMapping>> = BTreeMap::new();
    for edge in base.edges.into_iter().chain(incoming.edges) {
        if edge.source == edge.target {
            continue;
        }
        let key = (edge.source, edge.target, edge.kind);
        match edge_map.get_mut(&key) {
            None => {
                edge_map.insert(key, merge_column_mappings(&[], &edge.column_lineage));
            }
            Some(existing) => {
                *existing = merge_column_mappings(existing, &edge.column_lineage);
            }
        }
    }

    for w in incoming.warnings {
        if !base.warnings.contains(&w) {
            base.warnings.push(w);
        }
    }

    let mut merged = DataFlowGraph {
        version: "2.1".to_string(),
        source: if base.source.is_empty() { incoming.source } else { base.source },
        dialect: if base.dialect == Dialect::Auto { incoming.dialect } else { base.dialect },
        nodes: node_map.into_values().collect(),
        edges: edge_map
            .into_iter()
            .map(|((source, target, kind), column_lineage)| Edge {
                source,
                target,
                kind,
                column_lineage,
            })
            .collect(),
        warnings: base.warnings,
        stats: GraphStats::default(),
    };
    merged.stats = compute_stats(&merged);
    merged
}
