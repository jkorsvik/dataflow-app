//! Expose the desktop parser to cross-project checks without starting a WebView.
use dataflow_core::{models::Dialect, parsers::parse_path};
use std::{env, io, path::Path};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let path = env::args_os()
        .nth(1)
        .ok_or("Expected a project directory")?;
    let graph = parse_path(Path::new(&path), Dialect::Auto)?;
    serde_json::to_writer(io::stdout().lock(), &graph)?;
    Ok(())
}
