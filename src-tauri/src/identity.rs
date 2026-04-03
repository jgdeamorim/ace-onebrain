use serde::{Deserialize, Serialize};
use tauri_plugin_opener::OpenerExt;

#[derive(Debug, Serialize, Deserialize)]
pub struct OAuthParams {
    pub client_id: String,
    pub redirect_uri: String,
    pub state: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct TokenExchangeResponse {
    pub access_token: String,
    pub token_type: String,
    pub expires_in: u64,
}

#[tauri::command]
pub async fn start_claude_auth(app_handle: tauri::AppHandle, params: OAuthParams) -> Result<(), String> {
    let auth_url = format!(
        "https://api.anthropic.com/v1/auth/authorize?client_id={}&redirect_uri={}&state={}&response_type=code",
        params.client_id,
        urlencoding::encode(&params.redirect_uri),
        params.state
    );

    app_handle.opener().open_url(auth_url, None::<String>)
        .map_err(|e| format!("Failed to open auth browser: {}", e))
}

#[tauri::command]
pub async fn exchange_claude_token(code: String, client_id: String, client_secret: String) -> Result<TokenExchangeResponse, String> {
    let client = reqwest::Client::new();
    
    let res = client.post("https://api.anthropic.com/v1/auth/token")
        .form(&[
            ("grant_type", "authorization_code"),
            ("code", &code),
            ("client_id", &client_id),
            ("client_secret", &client_secret),
        ])
        .send()
        .await
        .map_err(|e| format!("Request failed: {}", e))?;

    if res.status().is_success() {
        res.json::<TokenExchangeResponse>().await
            .map_err(|e| format!("JSON parse error: {}", e))
    } else {
        let err = res.text().await.unwrap_or_default();
        Err(format!("Auth server error: {}", err))
    }
}
