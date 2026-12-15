//! Connect metric inputs explicitly declared in dbt YAML. Constant expressions,
//! filters and opaque macros never produce guessed column mappings.
#[cfg(feature = "fs")]
use super::{json_str, json_tags, ColumnInfo, ColumnMapping, DbtGraph, EdgeKind, NodeType};
use super::{Node, Value};
#[cfg(feature = "fs")]
use std::collections::{BTreeMap, BTreeSet, HashMap};

#[cfg(feature = "fs")]
#[derive(Default)]
pub(super) struct MetricDefinitions {
    metrics: Vec<(Option<String>, Value)>,
    semantic: Vec<Value>,
}

pub(super) fn annotate(node: &mut Node, doc: &Value) {
    let value = |key: &str| doc.get(key).unwrap_or(&doc["type_params"][key]);
    for key in ["type", "agg", "filter", "window", "grain_to_date"] {
        if let Some(v) = value(key).as_str().map(str::trim).filter(|v| !v.is_empty()) {
            let key = if key == "type" { "metric_type" } else { key };
            node.metadata.insert(key.into(), v.into());
        }
    }
    for key in [
        "input_metric",
        "numerator",
        "denominator",
        "base_metric",
        "conversion_metric",
        "measure",
    ] {
        let input = name(value(key));
        if !input.is_empty() {
            node.metadata.insert(key.into(), input.into());
        }
    }
    let inputs = value("input_metrics")
        .as_array()
        .or_else(|| value("metrics").as_array());
    let mut labels = Vec::new();
    for input in inputs.into_iter().flatten() {
        let mut label = name(input).to_owned();
        if label.is_empty() {
            continue;
        }
        let alias = name(&input["alias"]);
        let offset = name(&input["offset_window"]);
        if !alias.is_empty() {
            label.push_str(&format!(" as {alias}"));
        }
        if !offset.is_empty() {
            label.push_str(&format!(" (offset {offset})"));
        }
        labels.push(label);
    }
    if !labels.is_empty() {
        node.metadata
            .insert("input_metrics".into(), labels.join(", ").into());
    }
    node.definition = match value("expr") {
        Value::String(value) => Some(value.trim().to_owned()),
        Value::Number(value) => Some(value.to_string()),
        _ => None,
    };
}

fn name(item: &Value) -> &str {
    item.as_str()
        .or_else(|| item["name"].as_str())
        .unwrap_or("")
        .trim()
}

#[cfg(feature = "fs")]
fn inputs(doc: &Value) -> BTreeSet<&str> {
    let keys = [
        "input_metric",
        "numerator",
        "denominator",
        "base_metric",
        "conversion_metric",
    ];
    let list = doc.get("input_metrics").unwrap_or(&doc["metrics"]);
    keys.into_iter()
        .map(|k| name(&doc[k]))
        .chain(list.as_array().into_iter().flatten().map(name))
        .filter(|v| !v.is_empty())
        .collect()
}

#[cfg(feature = "fs")]
fn mapping(from: &str, to: &str, transform: &str) -> ColumnMapping {
    ColumnMapping {
        source_column: from.into(),
        target_column: to.into(),
        transform: transform.into(),
    }
}

#[cfg(feature = "fs")]
fn field(graph: &DbtGraph, model: &str, expr: &str, output: &str) -> Option<ColumnMapping> {
    graph
        .nodes
        .get(model)?
        .columns
        .iter()
        .find(|c| c.name == expr)
        .map(|c| mapping(&c.name, output, "aggregation"))
}

#[cfg(feature = "fs")]
impl MetricDefinitions {
    pub(super) fn collect(&mut self, doc: &Value, parent: Option<String>) {
        if parent.is_none() {
            self.semantic.extend(
                doc["semantic_models"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .cloned(),
            );
        }
        for item in doc["metrics"].as_array().into_iter().flatten() {
            let Some(object) = item.as_object() else {
                continue;
            };
            let mut combined = item["type_params"].as_object().cloned().unwrap_or_default();
            combined.extend(object.clone());
            self.metrics.push((parent.clone(), Value::Object(combined)));
        }
    }

    pub(super) fn connect(
        self,
        project: &str,
        graph: &mut DbtGraph,
        resolve: &impl Fn(&str) -> Option<String>,
    ) {
        let mut measures: HashMap<String, Vec<String>> = HashMap::new();
        for doc in self.semantic {
            let label = json_str(&doc, "name");
            if label.is_empty() {
                continue;
            }
            let id = format!("semantic_model.{project}.{label}");
            let mut node = Node::new(&id, &label, &label, NodeType::DbtSemanticModel);
            node.description = json_str(&doc, "description");
            let model = resolve(&json_str(&doc, "model")).filter(|id| graph.nodes.contains_key(id));
            let mut mappings = Vec::new();
            for measure in doc["measures"].as_array().into_iter().flatten() {
                let key = json_str(measure, "name");
                if key.is_empty() {
                    continue;
                }
                measures.entry(key.clone()).or_default().push(id.clone());
                let expr = match measure.get("expr") {
                    Some(expr) => expr.as_str().unwrap_or("").trim(),
                    None => &key,
                };
                if let Some(col) = model.as_ref().and_then(|m| field(graph, m, expr, &key)) {
                    mappings.push(col);
                }
                node.columns.push(ColumnInfo {
                    name: key,
                    ..Default::default()
                });
            }
            graph.nodes.insert(id.clone(), node);
            if let Some(source) = model {
                graph.add_edge(&source, &id, EdgeKind::DbtRef, &mappings);
            } else {
                graph
                    .warnings
                    .push(format!("Semantic model {label} has an unresolved model."));
            }
        }

        // Register all metrics first. Derived metrics can reference later files.
        let mut declared = BTreeMap::new();
        for (model, doc) in self.metrics {
            let label = json_str(&doc, "name");
            if label.is_empty() {
                continue;
            }
            let id = format!("metric.{project}.{label}");
            if declared.contains_key(&id) {
                graph.warnings.push(format!(
                    "Duplicate metric {label}. Keeping the first declaration."
                ));
                continue;
            }
            let mut node = Node::new(&id, &label, &label, NodeType::DbtMetric);
            node.description = json_str(&doc, "description");
            node.tags = json_tags(&doc);
            annotate(&mut node, &doc);
            node.columns.push(ColumnInfo {
                name: label,
                ..Default::default()
            });
            graph.nodes.insert(id.clone(), node);
            declared.insert(id, (model, doc));
        }
        for (id, (model, doc)) in declared {
            let label = json_str(&doc, "name");
            if let Some(source) = model {
                if !graph.nodes.contains_key(&source) {
                    graph.warnings.push(format!(
                        "Metric {label} references an unavailable model {source}."
                    ));
                    continue;
                }
                let expr = graph.nodes[&id].definition.as_deref().unwrap_or(&label);
                let col = field(graph, &source, expr, &label);
                if let Some(mapping) = &col {
                    if let Some(metric) = graph.nodes.get_mut(&id) {
                        metric
                            .metadata
                            .insert("input_field".into(), mapping.source_column.clone().into());
                    }
                }
                graph.add_edge(&source, &id, EdgeKind::DbtRef, col.as_slice());
            }
            let measure = name(&doc["measure"]);
            if !measure.is_empty() {
                match measures.get(measure).map(Vec::as_slice) {
                    Some([source]) => graph.add_edge(
                        source,
                        &id,
                        EdgeKind::DbtRef,
                        &[mapping(measure, &label, "direct")],
                    ),
                    _ => graph.warnings.push(format!(
                        "Metric {label} has an unresolved measure {measure}."
                    )),
                }
            }
            for dependency in inputs(&doc) {
                let origin = format!("metric.{project}.{dependency}");
                if origin == id || !graph.nodes.contains_key(&origin) {
                    graph.warnings.push(format!(
                        "Metric {label} has an unresolved input {dependency}."
                    ));
                    continue;
                }
                let transform = if doc["type"] == "cumulative" {
                    "aggregation"
                } else {
                    "expression"
                };
                graph.add_edge(
                    &origin,
                    &id,
                    EdgeKind::DbtRef,
                    &[mapping(dependency, &label, transform)],
                );
            }
        }
    }
}
