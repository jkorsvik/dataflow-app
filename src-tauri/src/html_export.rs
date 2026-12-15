use crate::models::DataFlowGraph;

const VIEWER_HTML_TEMPLATE: &str = include_str!("../templates/viewer.html");

fn html_escape(input: &str) -> String {
    input
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

fn safe_json_for_script(payload: &str) -> String {
    payload.replace('<', "\\u003c")
}

pub fn render_html(
    graph: &DataFlowGraph,
    title: Option<&str>,
    theme: Option<&str>,
    focus: &[String],
) -> Result<String, String> {
    let resolved_title = title
        .filter(|t| !t.trim().is_empty())
        .map(|t| t.to_string())
        .unwrap_or_else(|| {
            graph
                .source
                .rsplit(['/', '\\'])
                .next()
                .filter(|s| !s.is_empty())
                .unwrap_or("DataFlow")
                .to_string()
        });

    let resolved_theme = match theme.unwrap_or("auto") {
        "light" => "light",
        "dark" => "dark",
        _ => "auto",
    };

    let payload_val = serde_json::json!({
        "title": resolved_title,
        "theme": resolved_theme,
        "focus": focus,
        "graph": graph,
    });
    let payload_json = serde_json::to_string(&payload_val).map_err(|e| e.to_string())?;

    // Insert user data once, without interpreting markers in the title or SQL.
    let (head, tail) = VIEWER_HTML_TEMPLATE
        .split_once("__DATAFLOW_PAYLOAD__")
        .ok_or("Viewer template has no payload slot")?;
    let mut html = head.replace("__TITLE__", &html_escape(&resolved_title));
    html.push_str(&safe_json_for_script(&payload_json));
    html.push_str(tail);
    Ok(html)
}
