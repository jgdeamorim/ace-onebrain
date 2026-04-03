use serde::{Deserialize, Serialize};
use mongodb::{Client, options::ClientOptions, bson::doc};
use futures::TryStreamExt;

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct OrientationResult {
    pub semantic_context: String,
    pub recent_history: Vec<String>,
}

#[tauri::command]
pub async fn ooda_orient(project: String, query: String) -> Result<OrientationResult, String> {
    // 1. Semantic Search (Local Qdrant :6333) — placeholder vector until embedding model is wired
    let zero_vector: Vec<f32> = vec![0.0; 1536];
    let qdrant_client = reqwest::Client::new();
    let qdrant_res = qdrant_client
        .post("http://localhost:6333/collections/onebrain_code_entities/points/search")
        .json(&serde_json::json!({
            "vector": zero_vector,
            "limit": 3,
            "with_payload": true
        }))
        .send()
        .await
        .map_err(|e| format!("Qdrant orient failed: {}", e))?;

    let semantic_context = qdrant_res.text().await.unwrap_or_default();

    // 2. History Orientation (Local MongoDB :27018)
    let client_options = ClientOptions::parse("mongodb://localhost:27018")
        .await
        .map_err(|e| format!("Mongo connection error: {}", e))?;
    let client = Client::with_options(client_options)
        .map_err(|e| format!("Mongo client error: {}", e))?;

    let collection = client
        .database("onebrain")
        .collection::<mongodb::bson::Document>("commits");

    let mut cursor = collection
        .find(doc! {})
        .limit(3)
        .await
        .map_err(|e| format!("Mongo query failed: {}", e))?;

    let mut recent_history: Vec<String> = Vec::new();
    while let Some(doc) = cursor.try_next().await.map_err(|e| format!("Cursor error: {}", e))? {
        if let Some(msg) = doc.get_str("message").ok() {
            recent_history.push(msg.to_string());
        }
    }

    Ok(OrientationResult {
        semantic_context: format!(
            "Semantic search for '{}' in project '{}': {} bytes returned",
            query, project, semantic_context.len()
        ),
        recent_history,
    })
}
