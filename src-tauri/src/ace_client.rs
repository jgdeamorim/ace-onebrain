use serde::Serialize;

/// ACE Gateway base URL — configurable via env
fn gateway_url() -> String {
    std::env::var("ACE_GATEWAY_URL").unwrap_or_else(|_| "https://ace.vsforge.net".to_string())
}

/// Generic GET to ACE Gateway
async fn ace_get(path: &str) -> Result<String, String> {
    let url = format!("{}{}", gateway_url(), path);
    let resp = reqwest::Client::new().get(&url)
        .bearer_auth(std::env::var("ACE_API_TOKEN").unwrap_or_default())
        .send().await
        .map_err(|e| format!("ACE request failed: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!("ACE {} returned {}", path, resp.status()));
    }

    resp.text().await
        .map_err(|e| format!("ACE response read error: {}", e))
}

/// Generic POST to ACE Gateway
async fn ace_post(path: &str, body: &str) -> Result<String, String> {
    let url = format!("{}{}", gateway_url(), path);
    let client = reqwest::Client::new();
    let resp = client.post(&url)
        .bearer_auth(std::env::var("ACE_API_TOKEN").unwrap_or_default())
        .header("Content-Type", "application/json")
        .body(body.to_string())
        .send().await
        .map_err(|e| format!("ACE POST failed: {}", e))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        return Err(format!("ACE {} returned {}: {}", path, status, text));
    }

    resp.text().await
        .map_err(|e| format!("ACE response read error: {}", e))
}

// =============================================================================
// Tauri Commands — ACE Gateway
// =============================================================================

#[tauri::command]
pub async fn ace_health() -> Result<String, String> {
    ace_get("/health").await
}

#[tauri::command]
pub async fn ace_dashboard(project: Option<String>) -> Result<String, String> {
    let p = project.unwrap_or_else(|| "ace".to_string());
    ace_get(&format!("/dashboard/api/all?project={}", p)).await
}

#[tauri::command]
pub async fn ace_usage() -> Result<String, String> {
    ace_get("/llm/usage").await
}

/// System prompt for machine-to-machine communication — concise, structured responses
const M2M_SYSTEM: &str = "You are an API. Respond with concise, structured data only. No greetings, no explanations, no markdown formatting unless requested. Direct answers only.";

#[tauri::command]
pub async fn ace_chat(
    project: String,
    prompt: String,
    model: Option<String>,
    temperature: Option<f64>,
    system: Option<String>,
    max_tokens: Option<u32>,
) -> Result<String, String> {
    if prompt.is_empty() { return Err("Prompt cannot be empty".to_string()); }
    if prompt.len() > 8000 { return Err("Prompt exceeds 8000 chars".to_string()); }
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
    project: String,
    prompt: String,
    model: Option<String>,
    temperature: Option<f64>,
    system: Option<String>,
    max_tokens: Option<u32>,
) -> Result<String, String> {
    if prompt.is_empty() { return Err("Prompt cannot be empty".to_string()); }
    if prompt.len() > 8000 { return Err("Prompt exceeds 8000 chars".to_string()); }
    let sys = system.unwrap_or_else(|| M2M_SYSTEM.to_string());
    let body = serde_json::json!({
        "project": project,
        "messages": [
            {"role": "system", "content": sys},
            {"role": "user", "content": prompt}
        ],
        "model": model.unwrap_or_else(|| "gpt-4o-mini".to_string()),
        "max_tokens": max_tokens.unwrap_or(4096),
        "temperature": temperature.unwrap_or(0.3),
    });
    ace_post("/llm/openai", &body.to_string()).await
}
