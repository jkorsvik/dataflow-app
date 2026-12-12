import type {
  ColumnTraceResult,
  DataFlowGraph,
  Dialect,
  LayoutDirection,
  PathsBetweenResult,
  SampleDataset,
} from "../types/graph";

interface WasmExports extends WebAssembly.Exports {
  memory: WebAssembly.Memory;
  alloc: (len: number) => number;
  dealloc: (ptr: number, len: number) => void;
  dispatch: (ptr: number, len: number) => number;
  result_ptr: () => number;
  result_len: () => number;
}

interface WasmResponse<T> {
  ok: boolean;
  data?: T;
  error?: string;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

let instancePromise: Promise<WasmExports> | null = null;

async function instantiateWasm(): Promise<WasmExports> {
  const url = "/dataflow_wasm.wasm";
  const imports = {};
  let result: WebAssembly.WebAssemblyInstantiatedSource;
  if (typeof WebAssembly.instantiateStreaming === "function") {
    const resp = await fetch(url);
    if (!resp.ok) {
      throw new Error(`Failed to fetch ${url}: HTTP ${resp.status}`);
    }
    const contentType = resp.headers.get("content-type") || "";
    if (contentType.includes("application/wasm")) {
      result = await WebAssembly.instantiateStreaming(resp, imports);
    } else {
      const bytes = await resp.arrayBuffer();
      result = await WebAssembly.instantiate(bytes, imports);
    }
  } else {
    const resp = await fetch(url);
    if (!resp.ok) {
      throw new Error(`Failed to fetch ${url}: HTTP ${resp.status}`);
    }
    const bytes = await resp.arrayBuffer();
    result = await WebAssembly.instantiate(bytes, imports);
  }
  return result.instance.exports as WasmExports;
}

async function getWasm(): Promise<WasmExports> {
  if (!instancePromise) {
    instancePromise = instantiateWasm().catch((err) => {
      instancePromise = null;
      throw err;
    });
  }
  return instancePromise;
}

async function callWasm<T>(payload: Record<string, unknown>): Promise<T> {
  const wasm = await getWasm();
  const bytes = encoder.encode(JSON.stringify(payload));
  const ptr = wasm.alloc(bytes.length);
  try {
    const view = new Uint8Array(wasm.memory.buffer, ptr, bytes.length);
    view.set(bytes);
    wasm.dispatch(ptr, bytes.length);
  } finally {
    wasm.dealloc(ptr, bytes.length);
  }

  const outPtr = wasm.result_ptr();
  const outLen = wasm.result_len();
  const outSlice = new Uint8Array(wasm.memory.buffer, outPtr, outLen);
  const raw = decoder.decode(outSlice);
  const parsed = JSON.parse(raw) as WasmResponse<T>;
  if (!parsed.ok) {
    throw new Error(parsed.error || "Unknown WASM engine error");
  }
  return parsed.data as T;
}

export async function wasmGetSamples(): Promise<SampleDataset[]> {
  return callWasm<SampleDataset[]>({ cmd: "get_samples" });
}

export async function wasmParseSqlText(
  content: string,
  dialect: Dialect = "auto",
  sourceName = "pasted_sql",
): Promise<DataFlowGraph> {
  return callWasm<DataFlowGraph>({
    cmd: "parse_sql_text",
    content,
    dialect,
    source_name: sourceName,
  });
}

export async function wasmExportMermaid(
  graph: DataFlowGraph,
  direction: LayoutDirection = "LR",
): Promise<string> {
  return callWasm<string>({
    cmd: "export_mermaid",
    graph,
    direction,
  });
}

export async function wasmGenerateDropScript(
  graph: DataFlowGraph,
  targets: string[],
  options: { cascade?: boolean; includeDependents?: boolean; dialect?: Dialect } = {},
): Promise<string> {
  return callWasm<string>({
    cmd: "generate_drop_script",
    graph,
    targets,
    cascade: options.cascade ?? false,
    include_dependents: options.includeDependents ?? true,
    dialect: options.dialect,
  });
}

export async function wasmTraceColumnLineage(
  graph: DataFlowGraph,
  nodeId: string,
  columnName: string,
): Promise<ColumnTraceResult> {
  return callWasm<ColumnTraceResult>({
    cmd: "trace_column_lineage",
    graph,
    node_id: nodeId,
    column_name: columnName,
  });
}

export async function wasmPathsBetween(
  graph: DataFlowGraph,
  startId: string,
  endId: string,
): Promise<PathsBetweenResult> {
  return callWasm<PathsBetweenResult>({
    cmd: "paths_between",
    graph,
    start_id: startId,
    end_id: endId,
  });
}
