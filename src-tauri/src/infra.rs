/// Infrastructure health checks — probes datastores and VPS connectivity.
/// Each check has a 4s timeout so the UI never blocks for long.

use serde::Serialize;

const PROBE_TIMEOUT: u64 = 4;

fn qdrant_url() -> String {
    std::env::var("QDRANT_URL").unwrap_or_else(|_| "http://localhost:6333".to_string())
}

fn mongodb_url() -> String {
    std::env::var("MONGODB_URL").unwrap_or_else(|_| "mongodb://localhost:27018".to_string())
}

fn redis_addr() -> String {
    std::env::var("REDIS_URL").unwrap_or_else(|_| "127.0.0.1:6379".to_string())
}

#[derive(Serialize)]
struct DatastoreStatus {
    name: String,
    status: String, // "online" | "offline" | "error"
    metrics: String,
    port: String,
    latency_ms: u64,
    error: Option<String>,
}

#[derive(Serialize)]
struct VpsStatus {
    name: String,
    role: String,
    ip: String,
    status: String,
    load: String,
    containers: u32,
    latency_ms: u64,
    error: Option<String>,
}

#[derive(Serialize)]
struct InfraResult {
    datastores: Vec<DatastoreStatus>,
    vps: Vec<VpsStatus>,
    checked_at: String,
}

async fn check_qdrant() -> DatastoreStatus {
    let url = qdrant_url();
    let port = url.split(':').last().unwrap_or("6333").to_string();
    let start = std::time::Instant::now();

    let client = match reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(PROBE_TIMEOUT))
        .build()
    {
        Ok(c) => c,
        Err(e) => return DatastoreStatus {
            name: "Qdrant".into(), status: "error".into(),
            metrics: "—".into(), port, latency_ms: 0, error: Some(e.to_string()),
        },
    };

    match client.get(format!("{}/collections", url)).send().await {
        Ok(resp) if resp.status().is_success() => {
            let latency = start.elapsed().as_millis() as u64;
            let body = resp.text().await.unwrap_or_default();
            // Parse collection count from Qdrant response
            let count = serde_json::from_str::<serde_json::Value>(&body)
                .ok()
                .and_then(|v| v.get("result")?.get("collections")?.as_array().map(|a| a.len()))
                .unwrap_or(0);
            DatastoreStatus {
                name: "Qdrant".into(), status: "online".into(),
                metrics: format!("{} collections", count), port,
                latency_ms: latency, error: None,
            }
        }
        Ok(resp) => DatastoreStatus {
            name: "Qdrant".into(), status: "error".into(),
            metrics: "—".into(), port, latency_ms: start.elapsed().as_millis() as u64,
            error: Some(format!("HTTP {}", resp.status())),
        },
        Err(e) => DatastoreStatus {
            name: "Qdrant".into(), status: "offline".into(),
            metrics: "—".into(), port, latency_ms: start.elapsed().as_millis() as u64,
            error: Some(e.to_string()),
        },
    }
}

async fn check_mongodb() -> DatastoreStatus {
    let url = mongodb_url();
    let port = url.split(':').last().unwrap_or("27018")
        .split('/').next().unwrap_or("27018").to_string();
    let start = std::time::Instant::now();

    let opts = match mongodb::options::ClientOptions::parse(&url).await {
        Ok(mut o) => {
            o.connect_timeout = Some(std::time::Duration::from_secs(PROBE_TIMEOUT));
            o.server_selection_timeout = Some(std::time::Duration::from_secs(PROBE_TIMEOUT));
            o
        }
        Err(e) => return DatastoreStatus {
            name: "MongoDB".into(), status: "error".into(),
            metrics: "—".into(), port, latency_ms: 0, error: Some(e.to_string()),
        },
    };

    let client = match mongodb::Client::with_options(opts) {
        Ok(c) => c,
        Err(e) => return DatastoreStatus {
            name: "MongoDB".into(), status: "error".into(),
            metrics: "—".into(), port, latency_ms: 0, error: Some(e.to_string()),
        },
    };

    match client.list_database_names().await {
        Ok(dbs) => {
            let latency = start.elapsed().as_millis() as u64;
            DatastoreStatus {
                name: "MongoDB".into(), status: "online".into(),
                metrics: format!("{} databases", dbs.len()), port,
                latency_ms: latency, error: None,
            }
        }
        Err(e) => DatastoreStatus {
            name: "MongoDB".into(), status: "offline".into(),
            metrics: "—".into(), port, latency_ms: start.elapsed().as_millis() as u64,
            error: Some(e.to_string()),
        },
    }
}

async fn check_redis() -> DatastoreStatus {
    let addr = redis_addr();
    let port = addr.split(':').last().unwrap_or("6379").to_string();
    let start = std::time::Instant::now();

    // Simple TCP + PING/PONG check (no redis crate needed)
    match tokio::time::timeout(
        std::time::Duration::from_secs(PROBE_TIMEOUT),
        tokio::net::TcpStream::connect(&addr),
    ).await {
        Ok(Ok(stream)) => {
            use tokio::io::{AsyncWriteExt, AsyncReadExt};
            let latency_connect = start.elapsed().as_millis() as u64;
            // Send PING command in RESP protocol
            let mut stream = stream;
            if let Err(e) = stream.write_all(b"*1\r\n$4\r\nPING\r\n").await {
                return DatastoreStatus {
                    name: "Redis".into(), status: "error".into(),
                    metrics: "—".into(), port, latency_ms: latency_connect,
                    error: Some(format!("write failed: {}", e)),
                };
            }
            let mut buf = [0u8; 64];
            match stream.read(&mut buf).await {
                Ok(n) if n > 0 => {
                    let resp = String::from_utf8_lossy(&buf[..n]);
                    let latency = start.elapsed().as_millis() as u64;
                    if resp.contains("PONG") {
                        // Try to get dbsize
                        let _ = stream.write_all(b"*1\r\n$6\r\nDBSIZE\r\n").await;
                        let mut buf2 = [0u8; 64];
                        let keys = match stream.read(&mut buf2).await {
                            Ok(n2) if n2 > 0 => {
                                let r = String::from_utf8_lossy(&buf2[..n2]);
                                r.trim().strip_prefix(':')
                                    .and_then(|s| s.trim().parse::<u64>().ok())
                                    .map(|k| format!("{} keys", k))
                                    .unwrap_or_else(|| "connected".into())
                            }
                            _ => "connected".into(),
                        };
                        DatastoreStatus {
                            name: "Redis".into(), status: "online".into(),
                            metrics: keys, port, latency_ms: latency, error: None,
                        }
                    } else {
                        DatastoreStatus {
                            name: "Redis".into(), status: "error".into(),
                            metrics: "—".into(), port, latency_ms: latency,
                            error: Some(format!("unexpected: {}", resp.trim())),
                        }
                    }
                }
                _ => DatastoreStatus {
                    name: "Redis".into(), status: "error".into(),
                    metrics: "—".into(), port, latency_ms: start.elapsed().as_millis() as u64,
                    error: Some("no response".into()),
                },
            }
        }
        Ok(Err(e)) => DatastoreStatus {
            name: "Redis".into(), status: "offline".into(),
            metrics: "—".into(), port, latency_ms: start.elapsed().as_millis() as u64,
            error: Some(e.to_string()),
        },
        Err(_) => DatastoreStatus {
            name: "Redis".into(), status: "offline".into(),
            metrics: "—".into(), port, latency_ms: PROBE_TIMEOUT * 1000,
            error: Some("timeout".into()),
        },
    }
}

async fn check_vps_vs1() -> VpsStatus {
    let start = std::time::Instant::now();
    let gw = match std::env::var("ACE_GATEWAY_URL").ok() {
        Some(u) => u,
        None => return VpsStatus {
            name: "vs1 (Brain/Control)".into(), role: "brain".into(),
            ip: "161.97.177.38".into(), status: "unknown".into(),
            load: "—".into(), containers: 0, latency_ms: 0,
            error: Some("ACE_GATEWAY_URL not set".into()),
        },
    };

    let client = match reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(PROBE_TIMEOUT))
        .build()
    {
        Ok(c) => c,
        Err(e) => return VpsStatus {
            name: "vs1 (Brain/Control)".into(), role: "brain".into(),
            ip: "161.97.177.38".into(), status: "error".into(),
            load: "—".into(), containers: 0, latency_ms: 0,
            error: Some(e.to_string()),
        },
    };

    let token = std::env::var("ACE_API_TOKEN").unwrap_or_default();
    match client.get(format!("{}/health", gw)).bearer_auth(&token).send().await {
        Ok(resp) if resp.status().is_success() => {
            let latency = start.elapsed().as_millis() as u64;
            VpsStatus {
                name: "vs1 (Brain/Control)".into(), role: "brain".into(),
                ip: "161.97.177.38".into(), status: "online".into(),
                load: "—".into(), containers: 0, latency_ms: latency,
                error: None,
            }
        }
        Ok(resp) => VpsStatus {
            name: "vs1 (Brain/Control)".into(), role: "brain".into(),
            ip: "161.97.177.38".into(), status: "error".into(),
            load: "—".into(), containers: 0,
            latency_ms: start.elapsed().as_millis() as u64,
            error: Some(format!("HTTP {}", resp.status())),
        },
        Err(e) => VpsStatus {
            name: "vs1 (Brain/Control)".into(), role: "brain".into(),
            ip: "161.97.177.38".into(), status: "offline".into(),
            load: "—".into(), containers: 0,
            latency_ms: start.elapsed().as_millis() as u64,
            error: Some(e.to_string()),
        },
    }
}

#[tauri::command]
pub async fn infra_status() -> Result<String, String> {
    // Run all checks concurrently
    let (qdrant, mongo, redis, vs1) = tokio::join!(
        check_qdrant(),
        check_mongodb(),
        check_redis(),
        check_vps_vs1(),
    );

    let checked_at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs().to_string())
        .unwrap_or_else(|_| "0".into());

    let result = InfraResult {
        datastores: vec![qdrant, mongo, redis],
        vps: vec![vs1],
        checked_at,
    };

    serde_json::to_string(&result).map_err(|e| e.to_string())
}
