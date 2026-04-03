/// ACE Gateway client — connects OneBrain to ACE VPS backend.
/// When ACE_STANDALONE=1 (or ACE_GATEWAY_URL is unset and vs1 is unreachable),
/// commands return local stub data so OneBrain works fully offline.

const MAX_PROMPT_LEN: usize = 8000;
const M2M_SYSTEM: &str = "You are an API. Respond with concise, structured data only. No greetings, no markdown. Direct answers.";

fn gateway_url() -> Option<String> {
    std::env::var("ACE_GATEWAY_URL").ok()
}

fn gateway_token() -> String {
    std::env::var("ACE_API_TOKEN").unwrap_or_default()
}

fn is_standalone() -> bool {
    std::env::var("ACE_STANDALONE").unwrap_or_default() == "1"
        || gateway_url().is_none()
}

async fn ace_get(path: &str) -> Result<String, String> {
    let base = gateway_url().ok_or_else(|| "ACE_GATEWAY_URL not set".to_string())?;
    let url = format!("{}{}", base, path);
    let resp = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(8))
        .build()
        .map_err(|e| e.to_string())?
        .get(&url)
        .bearer_auth(gateway_token())
        .send().await
        .map_err(|e| format!("ACE request failed: {}", e))?;
    if !resp.status().is_success() {
        return Err(format!("ACE {} returned {}", path, resp.status()));
    }
    resp.text().await.map_err(|e| format!("ACE read error: {}", e))
}

async fn ace_post(path: &str, body: &str) -> Result<String, String> {
    let base = gateway_url().ok_or_else(|| "ACE_GATEWAY_URL not set".to_string())?;
    let url = format!("{}{}", base, path);
    let resp = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(30))
        .build()
        .map_err(|e| e.to_string())?
        .post(&url)
        .bearer_auth(gateway_token())
        .header("Content-Type", "application/json")
        .body(body.to_string())
        .send().await
        .map_err(|e| format!("ACE POST failed: {}", e))?;
    if !resp.status().is_success() {
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        return Err(format!("ACE {} returned {}: {}", path, status, &text[..text.len().min(200)]));
    }
    resp.text().await.map_err(|e| format!("ACE read error: {}", e))
}

// =============================================================================
// Tauri Commands
// =============================================================================

#[tauri::command]
pub async fn ace_health() -> Result<String, String> {
    if is_standalone() {
        return Ok(r#"{"status":"standalone","mode":"offline","note":"Set ACE_GATEWAY_URL to connect to vs1"}"#.to_string());
    }
    ace_get("/health").await
}

#[tauri::command]
pub async fn ace_dashboard(project: Option<String>) -> Result<String, String> {
    if is_standalone() {
        // M47 review: stub data marked _standalone=true to prevent KI cache poisoning on reconnect
        return Ok(r#"{"_standalone":true,"status":{"running":false,"stage":"standalone","gaps_found":0,"fixed_this_run":0,"chunks_synced":0},"gaps":{"total":0,"by_severity":{}},"cycles":{"total":0,"last_cycle":"—"},"containers":{},"insight":"OneBrain running in standalone mode. Set ACE_GATEWAY_URL to connect to vs1 backend."}"#.to_string());
    }
    let p = project.unwrap_or_else(|| "ace".to_string());
    if p.contains('/') || p.contains("..") || p.len() > 50 {
        return Err("Invalid project name".to_string());
    }
    ace_get(&format!("/dashboard/api/all?project={}", p)).await
}

#[tauri::command]
pub async fn ace_usage() -> Result<String, String> {
    if is_standalone() {
        return Ok(r#"{"date":"—","usage":{}}"#.to_string());
    }
    ace_get("/llm/usage").await
}

#[tauri::command]
pub async fn ace_chat(
    project: String, prompt: String,
    model: Option<String>, temperature: Option<f64>,
    system: Option<String>, max_tokens: Option<u32>,
) -> Result<String, String> {
    if is_standalone() {
        return Err("ACE chat unavailable in standalone mode. Set ACE_GATEWAY_URL to connect.".to_string());
    }
    if prompt.is_empty() { return Err("Prompt empty".to_string()); }
    if prompt.len() > MAX_PROMPT_LEN { return Err(format!("Prompt too long (max {})", MAX_PROMPT_LEN)); }
    let body = serde_json::json!({
        "project": project,
        "prompt": prompt,
        "system": system.unwrap_or_else(|| M2M_SYSTEM.to_string()),
        "model": model.unwrap_or_else(|| "claude-sonnet-4-6".to_string()),
        "max_tokens": max_tokens.unwrap_or(4096),
        "temperature": temperature.unwrap_or(0.3),
    });
    ace_post("/llm/claude", &body.to_string()).await
}

#[tauri::command]
pub async fn ace_openai(
    project: String, prompt: String,
    model: Option<String>, temperature: Option<f64>,
    system: Option<String>, max_tokens: Option<u32>,
) -> Result<String, String> {
    if is_standalone() {
        return Err("ACE OpenAI proxy unavailable in standalone mode. Set ACE_GATEWAY_URL to connect.".to_string());
    }
    if prompt.is_empty() { return Err("Prompt empty".to_string()); }
    if prompt.len() > MAX_PROMPT_LEN { return Err(format!("Prompt too long (max {})", MAX_PROMPT_LEN)); }
    let sys = system.unwrap_or_else(|| M2M_SYSTEM.to_string());
    let body = serde_json::json!({
        "project": project,
        "messages": [{"role": "system", "content": sys}, {"role": "user", "content": prompt}],
        "model": model.unwrap_or_else(|| "gpt-4o-mini".to_string()),
        "max_tokens": max_tokens.unwrap_or(4096),
        "temperature": temperature.unwrap_or(0.3),
    });
    ace_post("/llm/openai", &body.to_string()).await
}

// =============================================================================
// Governance Commands
// =============================================================================

const VALID_DOMAINS: &[&str] = &[
    "health", "containers", "config", "code", "deploy", "data", "billing", "security",
];
const VALID_LEVELS: &[&str] = &["L0", "L1", "L2", "L3", "L4"];
const VALID_DECISIONS: &[&str] = &["approve", "reject"];

/// Fetch full governance state (policies, elevations, rules, history, metrics)
#[tauri::command]
pub async fn ace_governance_get() -> Result<String, String> {
    if is_standalone() {
        return Ok(r#"{"_standalone":true,"policies":null,"elevations":[],"rules":[],"history":[]}"#.to_string());
    }
    ace_get("/governance").await
}

/// Update a single policy domain level
#[tauri::command]
pub async fn ace_governance_update(domain: String, level: String) -> Result<String, String> {
    if is_standalone() {
        return Err("Governance update unavailable in standalone mode".to_string());
    }
    if !VALID_DOMAINS.contains(&domain.as_str()) {
        return Err(format!("Invalid domain '{}'. Valid: {:?}", domain, VALID_DOMAINS));
    }
    if !VALID_LEVELS.contains(&level.as_str()) {
        return Err(format!("Invalid level '{}'. Valid: {:?}", level, VALID_LEVELS));
    }
    let body = serde_json::json!({ "domain": domain, "level": level });
    ace_post("/governance/policy", &body.to_string()).await
}

/// Review an elevation request (approve/reject)
#[tauri::command]
pub async fn ace_governance_review_elevation(
    elevation_id: String, decision: String, note: String,
) -> Result<String, String> {
    if is_standalone() {
        return Err("Elevation review unavailable in standalone mode".to_string());
    }
    if !VALID_DECISIONS.contains(&decision.as_str()) {
        return Err(format!("Invalid decision '{}'. Valid: {:?}", decision, VALID_DECISIONS));
    }
    // Sanitize elevation_id: alphanumeric + hyphens only, max 100 chars
    if elevation_id.len() > 100 || !elevation_id.chars().all(|c| c.is_alphanumeric() || c == '-' || c == '_') {
        return Err("Invalid elevation_id format".to_string());
    }
    // Note: max 500 chars, no control characters
    if note.len() > 500 || note.chars().any(|c| c.is_control() && c != '\n') {
        return Err("Invalid note (max 500 chars, no control characters)".to_string());
    }
    let body = serde_json::json!({
        "elevation_id": elevation_id,
        "decision": decision,
        "note": note,
    });
    ace_post("/governance/elevation/review", &body.to_string()).await
}

/// Emergency lockdown — set all domains to L4
#[tauri::command]
pub async fn ace_governance_lockdown() -> Result<String, String> {
    if is_standalone() {
        return Ok(r#"{"_standalone":true,"lockdown":true}"#.to_string());
    }
    ace_post("/governance/lockdown", "{}").await
}
