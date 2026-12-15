use crate::models::Dialect;
use regex::Regex;
use std::path::Path;
use std::sync::OnceLock;

pub fn is_dbt_manifest(content: &str) -> bool {
    let trimmed = content.trim_start();
    if !trimmed.starts_with('{') {
        return false;
    }
    let Ok(val) = serde_json::from_str::<serde_json::Value>(content) else {
        return false;
    };
    let Some(obj) = val.as_object() else {
        return false;
    };
    if let Some(meta) = obj.get("metadata").and_then(|m| m.as_object()) {
        if meta.contains_key("dbt_schema_version") {
            return true;
        }
    }
    obj.contains_key("nodes")
        && (obj.contains_key("sources") || obj.contains_key("parent_map") || obj.contains_key("child_map"))
}

pub fn detect_dialect(path: Option<&Path>, content: Option<&str>) -> Dialect {
    static DBT_JINJA: OnceLock<Regex> = OnceLock::new();
    static DENODO_RE: OnceLock<Regex> = OnceLock::new();
    static PG_RE: OnceLock<Regex> = OnceLock::new();
    static MYSQL_RE: OnceLock<Regex> = OnceLock::new();
    static TSQL_RE: OnceLock<Regex> = OnceLock::new();
    static ORA_RE: OnceLock<Regex> = OnceLock::new();
    static SNOW_RE: OnceLock<Regex> = OnceLock::new();
    static DUCK_RE: OnceLock<Regex> = OnceLock::new();
    static RED_RE: OnceLock<Regex> = OnceLock::new();
    static SPARK_RE: OnceLock<Regex> = OnceLock::new();
    static CH_RE: OnceLock<Regex> = OnceLock::new();
    static TRINO_RE: OnceLock<Regex> = OnceLock::new();
    static BQ_RE: OnceLock<Regex> = OnceLock::new();
    static SQLITE_RE: OnceLock<Regex> = OnceLock::new();

    if let Some(p) = path {
        #[cfg(feature = "fs")]
        if p.is_dir() {
            if p.join("dbt_project.yml").is_file() || p.join("target").join("manifest.json").is_file() {
                return Dialect::Dbt;
            }
            for entry in walkdir::WalkDir::new(p).max_depth(4).into_iter().flatten() {
                if entry.file_type().is_file() {
                    if let Some(ext) = entry.path().extension().and_then(|e| e.to_str()) {
                        if ext.eq_ignore_ascii_case("vql") {
                            return Dialect::Denodo;
                        }
                    }
                }
            }
            return Dialect::Postgres;
        }

        if let Some(ext) = p.extension().and_then(|e| e.to_str()).map(|s| s.to_lowercase()) {
            match ext.as_str() {
                "vql" => return Dialect::Denodo,
                "psql" | "pgdump" => return Dialect::Postgres,
                "tsql" => return Dialect::Tsql,
                "ora" => return Dialect::Oracle,
                "sqlite" => return Dialect::Sqlite,
                "bq" => return Dialect::Bigquery,
                "duckdb" => return Dialect::Duckdb,
                "hql" => return Dialect::Spark,
                "ch" => return Dialect::Clickhouse,
                _ => {}
            }
        }
    }

    #[cfg(feature = "fs")]
    let owned_head: String;
    let text = match content {
        Some(c) => c,
        None => {
            #[cfg(feature = "fs")]
            {
                if let Some(p) = path {
                    owned_head = crate::source_text::read_source(p).unwrap_or_default();
                    &owned_head
                } else {
                    ""
                }
            }
            #[cfg(not(feature = "fs"))]
            {
                ""
            }
        }
    };

    let head = if text.len() > 65_536 {
        let mut end = 65_536;
        while end > 0 && !text.is_char_boundary(end) {
            end -= 1;
        }
        &text[..end]
    } else {
        text
    };

    if head.trim().is_empty() {
        return Dialect::Ansi;
    }

    if head.trim_start().starts_with('{') && is_dbt_manifest(text) {
        return Dialect::Dbt;
    }

    let dbt_re = DBT_JINJA.get_or_init(|| Regex::new(r"(?i)\{\{\s*(?:ref|source|config)\s*\(").unwrap());
    if dbt_re.is_match(head) {
        return Dialect::Dbt;
    }

    let denodo_re = DENODO_RE.get_or_init(|| {
        Regex::new(r"(?i)(?:<VQL>|\bDATA_LOAD_QUERY\s*=|\bSET\s+IMPLEMENTATION\b|\bCREATE\s+(?:OR\s+REPLACE\s+)?INTERFACE\s+VIEW\b|\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:DATASOURCE|WRAPPER|ASSOCIATION)\b|\bALTER\s+INTERFACE\s+VIEW\b|\bCONNECT\s+DATABASE\b|\bADD\s+SEARCHMETHOD\b|\bFOLDER\s*=\s*'|\bSQL\s+(?:UNION|SELECT)\b|\bFROM\s+FLATTEN\b)").unwrap()
    });
    if denodo_re.is_match(head) {
        return Dialect::Denodo;
    }

    let ch_re = CH_RE.get_or_init(|| {
        Regex::new(r"(?i)\b(?:ENGINE\s*=\s*(?:MergeTree|ReplacingMergeTree|Replicated)|ORDER\s+BY\s+tuple\s*\()").unwrap()
    });
    if ch_re.is_match(head) {
        return Dialect::Clickhouse;
    }

    let spark_re = SPARK_RE.get_or_init(|| {
        Regex::new(r"(?i)\b(?:USING\s+(?:DELTA|ICEBERG|PARQUET|HUDI)|STORED\s+AS\s+(?:PARQUET|ORC))\b").unwrap()
    });
    if spark_re.is_match(head) {
        return Dialect::Spark;
    }

    let trino_re = TRINO_RE.get_or_init(|| {
        Regex::new(r"(?i)\bWITH\s*\(\s*format\s*=\s*'(?:PARQUET|ORC|ICEBERG)'").unwrap()
    });
    if trino_re.is_match(head) {
        return Dialect::Trino;
    }

    let red_re = RED_RE.get_or_init(|| {
        Regex::new(r"(?i)\b(?:DISTKEY|SORTKEY|ENCODE\s+AUTO|DISTSTYLE\s+(?:KEY|ALL|EVEN|AUTO))\b").unwrap()
    });
    if red_re.is_match(head) {
        return Dialect::Redshift;
    }

    let snow_re = SNOW_RE.get_or_init(|| {
        Regex::new(r"(?i)\b(?:DYNAMIC\s+TABLE|SECURE\s+VIEW|TIMESTAMP_NTZ|CLUSTER\s+BY|WAREHOUSE\s*=)\b").unwrap()
    });
    if snow_re.is_match(head) {
        return Dialect::Snowflake;
    }

    let bq_re = BQ_RE.get_or_init(|| {
        Regex::new(r"(?i)(?:\bINT64\b|\bFLOAT64\b|\bPARTITION\s+BY\s+DATE\b|\bOPTIONS\s*\(\s*description\s*=)").unwrap()
    });
    if bq_re.is_match(head) {
        return Dialect::Bigquery;
    }

    let tsql_re = TSQL_RE.get_or_init(|| {
        Regex::new(r"(?im)(?:-- Microsoft SQL Server|^\s*GO\s*$|\bIDENTITY\s*\(\s*\d|\bSET\s+ANSI_NULLS\b)").unwrap()
    });
    if tsql_re.is_match(head) {
        return Dialect::Tsql;
    }

    let ora_re = ORA_RE.get_or_init(|| {
        Regex::new(r"(?i)(?:/\*\s*Oracle SQL dump|\bVARCHAR2\b|\bCREATE\s+(?:OR\s+REPLACE\s+)?FORCE\s+(?:EDITIONABLE\s+)?VIEW\b)").unwrap()
    });
    if ora_re.is_match(head) {
        return Dialect::Oracle;
    }

    let mysql_re = MYSQL_RE.get_or_init(|| {
        Regex::new(r"(?i)(?:-- MySQL dump|-- MariaDB dump|\bENGINE\s*=|\bAUTO_INCREMENT\b)").unwrap()
    });
    if mysql_re.is_match(head) {
        return Dialect::Mysql;
    }

    let duck_re = DUCK_RE.get_or_init(|| {
        Regex::new(r"(?i)\b(?:READ_PARQUET|READ_CSV_AUTO|CREATE\s+(?:OR\s+REPLACE\s+)?MACRO)\b").unwrap()
    });
    if duck_re.is_match(head) {
        return Dialect::Duckdb;
    }

    let sqlite_re = SQLITE_RE.get_or_init(|| {
        Regex::new(r"(?i)\b(?:AUTOINCREMENT|PRAGMA\s+)\b").unwrap()
    });
    if sqlite_re.is_match(head) {
        return Dialect::Sqlite;
    }

    let pg_re = PG_RE.get_or_init(|| {
        Regex::new(r"(?i)(?:-- PostgreSQL database dump|\bSET\s+search_path\b|\bMATERIALIZED\s+VIEW\b|\bTIMESTAMPTZ\b|\bJSONB\b|\bCOPY\s+\S+\s+FROM\s+STDIN\b)").unwrap()
    });
    if pg_re.is_match(head) {
        return Dialect::Postgres;
    }

    Dialect::Postgres
}
