use dataflow_core::graph::{
    generate_drop_script, paths_between, render_mermaid, trace_column_lineage,
};
use dataflow_core::models::{DataFlowGraph, Dialect};
use dataflow_core::parsers::parse_content;
use dataflow_core::samples::get_samples;
use serde::{Deserialize, Serialize};
use std::sync::Mutex;

static RESULT_BUF: Mutex<Vec<u8>> = Mutex::new(Vec::new());

#[derive(Deserialize)]
#[serde(tag = "cmd", rename_all = "snake_case")]
enum WasmRequest {
    ParseSqlText {
        content: String,
        #[serde(default)]
        dialect: String,
        #[serde(default)]
        source_name: String,
    },
    GetSamples,
    ExportMermaid {
        graph: DataFlowGraph,
        #[serde(default = "default_direction")]
        direction: String,
    },
    GenerateDropScript {
        graph: DataFlowGraph,
        targets: Vec<String>,
        #[serde(default)]
        cascade: bool,
        #[serde(default = "default_true")]
        include_dependents: bool,
        dialect: Option<String>,
    },
    TraceColumnLineage {
        graph: DataFlowGraph,
        node_id: String,
        column_name: String,
    },
    PathsBetween {
        graph: DataFlowGraph,
        start_id: String,
        end_id: String,
    },
}

fn default_direction() -> String {
    "LR".to_string()
}

fn default_true() -> bool {
    true
}

#[derive(Serialize)]
struct WasmResponse<T: Serialize> {
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    data: Option<T>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

fn set_result(bytes: Vec<u8>) {
    if let Ok(mut guard) = RESULT_BUF.lock() {
        *guard = bytes;
    }
}

fn ok_json<T: Serialize>(value: T) -> i32 {
    let payload = serde_json::to_vec(&WasmResponse {
        ok: true,
        data: Some(value),
        error: None,
    })
    .unwrap_or_else(|e| {
        format!(r#"{{"ok":false,"error":"Serialization error: {e}"}}"#).into_bytes()
    });
    set_result(payload);
    0
}

fn err_json(msg: impl Into<String>) -> i32 {
    let payload = serde_json::to_vec(&WasmResponse::<()> {
        ok: false,
        data: None,
        error: Some(msg.into()),
    })
    .unwrap_or_else(|_| br#"{"ok":false,"error":"Unknown error"}"#.to_vec());
    set_result(payload);
    1
}

pub fn handle_request_json(input: &str) -> String {
    let code = dispatch_str(input);
    let _ = code;
    RESULT_BUF
        .lock()
        .map(|b| String::from_utf8_lossy(&b).to_string())
        .unwrap_or_default()
}

fn dispatch_str(input: &str) -> i32 {
    let req: WasmRequest = match serde_json::from_str(input) {
        Ok(r) => r,
        Err(e) => return err_json(format!("Invalid request JSON: {e}")),
    };

    match req {
        WasmRequest::ParseSqlText {
            content,
            dialect,
            source_name,
        } => {
            let parsed_dialect = if dialect.is_empty() {
                Dialect::Auto
            } else {
                Dialect::from_str_opt(&dialect)
            };
            let src = if source_name.is_empty() {
                "pasted_sql"
            } else {
                source_name.as_str()
            };
            match parse_content(&content, parsed_dialect, src) {
                Ok(graph) => ok_json(graph),
                Err(e) => err_json(e),
            }
        }
        WasmRequest::GetSamples => ok_json(get_samples()),
        WasmRequest::ExportMermaid { graph, direction } => {
            ok_json(render_mermaid(&graph, &direction))
        }
        WasmRequest::GenerateDropScript {
            graph,
            targets,
            cascade,
            include_dependents,
            dialect,
        } => {
            let resolved_dialect = dialect.as_deref().map(Dialect::from_str_opt);
            let script = generate_drop_script(
                &graph,
                &targets,
                cascade,
                include_dependents,
                resolved_dialect,
            );
            ok_json(script)
        }
        WasmRequest::TraceColumnLineage {
            graph,
            node_id,
            column_name,
        } => ok_json(trace_column_lineage(&graph, &node_id, &column_name)),
        WasmRequest::PathsBetween {
            graph,
            start_id,
            end_id,
        } => ok_json(paths_between(&graph, &start_id, &end_id)),
    }
}

#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    let cap = len.max(1);
    let mut buf: Vec<u8> = Vec::with_capacity(cap);
    let ptr = buf.as_mut_ptr();
    std::mem::forget(buf);
    ptr
}

/// # Safety
/// Caller must pass a pointer previously allocated by `alloc(len)` with the exact same `len`.
#[no_mangle]
pub unsafe extern "C" fn dealloc(ptr: *mut u8, len: usize) {
    let cap = len.max(1);
    if !ptr.is_null() {
        let _ = Vec::from_raw_parts(ptr, 0, cap);
    }
}

/// # Safety
/// Caller must ensure `ptr` points to `len` valid UTF-8 bytes inside WASM linear memory.
#[no_mangle]
pub unsafe extern "C" fn dispatch(ptr: *const u8, len: usize) -> i32 {
    if ptr.is_null() && len > 0 {
        return err_json("Null pointer passed to dispatch");
    }
    let slice = if len == 0 {
        &[]
    } else {
        std::slice::from_raw_parts(ptr, len)
    };
    let input = match std::str::from_utf8(slice) {
        Ok(s) => s,
        Err(e) => return err_json(format!("Invalid UTF-8 input: {e}")),
    };
    dispatch_str(input)
}

#[no_mangle]
pub extern "C" fn result_ptr() -> *const u8 {
    RESULT_BUF
        .lock()
        .map(|b| b.as_ptr())
        .unwrap_or(std::ptr::null())
}

#[no_mangle]
pub extern "C" fn result_len() -> usize {
    RESULT_BUF.lock().map(|b| b.len()).unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wasm_roundtrip_samples_and_parse() {
        let resp = handle_request_json(r#"{"cmd":"get_samples"}"#);
        let parsed: serde_json::Value = serde_json::from_str(&resp).unwrap();
        assert_eq!(parsed["ok"], true);
        let samples = parsed["data"].as_array().unwrap();
        assert_eq!(samples.len(), 3);

        let content = samples[0]["content"].as_str().unwrap();
        let req = serde_json::json!({
            "cmd": "parse_sql_text",
            "content": content,
            "dialect": "denodo",
            "source_name": "denodo_sample.vql"
        })
        .to_string();
        let parse_resp: serde_json::Value =
            serde_json::from_str(&handle_request_json(&req)).unwrap();
        assert_eq!(parse_resp["ok"], true);
        assert_eq!(parse_resp["data"]["version"], "2.1");
        assert!(parse_resp["data"]["stats"]["node_count"].as_u64().unwrap() >= 8);
    }
}
