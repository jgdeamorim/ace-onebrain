/// ACE Gateway client — connects OneBrain to ACE VPS backend.

const MAX_PROMPT_LEN: usize = 8000;
const M2M_SYSTEM: &str = "You are an API. Respond with concise, structured data only. No greetings, no markdown. Direct answers.";

fn gateway_url() -> String {
    std::env::var("ACE_GATEWAY_URL")
        .unwrap_or_else(|_| "https://ace.progesta.com.br".to_string())
}

fn gateway_token() -> String {
    std::env::var("ACE_API_TOKEN").unwrap_or_default()
}

async fn ace_get(path: &str) -> Result<String, String> {
    let url = format!("{}{}", gateway_url(), path);
    let resp = reqwest::Client::new()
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
    let url = format!("{}{}", gateway_url(), path);
    let resp = reqwest::Client::new()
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
    ace_get("/health").await
}

#[tauri::command]
pub async fn ace_dashboard(project: Option<String>) -> Result<String, String> {
    let p = project.unwrap_or_else(|| "ace".to_string());
    if p.contains('/') || p.contains("..") || p.len() > 50 {
        return Err("Invalid project name".to_string());
    }
    ace_get(&format!("/dashboard/api/all?project={}", p)).await
}

#[tauri::command]
pub async fn ace_usage() -> Result<String, String> {
    ace_get("/llm/usage").await
}

#[tauri::command]
pub async fn ace_chat(
    project: String, prompt: String,
    model: Option<String>, temperature: Option<f64>,
    system: Option<String>, max_tokens: Option<u32>,
) -> Result<String, String> {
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
