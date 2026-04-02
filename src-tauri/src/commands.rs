use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::process::Command;

// =============================================================================
// File System Commands
// =============================================================================

#[derive(Serialize)]
pub struct DirEntry {
    name: String,
    path: String,
    is_dir: bool,
    size: u64,
}

#[tauri::command]
pub async fn list_dir(path: String) -> Result<Vec<DirEntry>, String> {
    let dir = std::fs::read_dir(&path).map_err(|e| format!("Cannot read dir: {}", e))?;
    let mut entries = Vec::new();
    for entry in dir.flatten() {
        let (is_dir, size) = entry.metadata()
            .map(|m| (m.is_dir(), m.len()))
            .unwrap_or((false, 0));
        entries.push(DirEntry {
            name: entry.file_name().to_string_lossy().to_string(),
            path: entry.path().to_string_lossy().to_string(),
            is_dir,
            size,
        });
    }
    entries.sort_by(|a, b| {
        b.is_dir.cmp(&a.is_dir).then(a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(entries)
}

#[tauri::command]
pub async fn read_file(path: String) -> Result<String, String> {
    std::fs::read_to_string(&path).map_err(|e| format!("Cannot read file: {}", e))
}

#[tauri::command]
pub async fn write_file(path: String, content: String) -> Result<(), String> {
    // Ensure parent directory exists
    if let Some(parent) = PathBuf::from(&path).parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    std::fs::write(&path, content).map_err(|e| format!("Cannot write file: {}", e))
}

#[tauri::command]
pub async fn delete_file(path: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    if p.is_dir() {
        std::fs::remove_dir_all(&p).map_err(|e| format!("Cannot delete dir: {}", e))
    } else {
        std::fs::remove_file(&p).map_err(|e| format!("Cannot delete file: {}", e))
    }
}

#[tauri::command]
pub async fn file_exists(path: String) -> Result<bool, String> {
    Ok(PathBuf::from(&path).exists())
}

#[derive(Serialize)]
pub struct FileStat {
    size: u64,
    is_dir: bool,
    is_file: bool,
    modified: Option<u64>,
}

#[tauri::command]
pub async fn file_stat(path: String) -> Result<FileStat, String> {
    let meta = std::fs::metadata(&path).map_err(|e| format!("Cannot stat: {}", e))?;
    Ok(FileStat {
        size: meta.len(),
        is_dir: meta.is_dir(),
        is_file: meta.is_file(),
        modified: meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs()),
    })
}

// =============================================================================
// Git Commands
// =============================================================================

fn run_git(args: &[&str], cwd: &str) -> Result<String, String> {
    let output = Command::new("git")
        .args(args)
        .current_dir(cwd)
        .output()
        .map_err(|e| format!("git exec error: {}", e))?;

    if output.status.success() {
        Ok(String::from_utf8_lossy(&output.stdout).to_string())
    } else {
        let stderr = String::from_utf8_lossy(&output.stderr).to_string();
        Err(format!("git error: {}", stderr.trim()))
    }
}

#[derive(Serialize)]
pub struct GitStatusEntry {
    status: String,
    path: String,
}

#[tauri::command]
pub async fn git_status(cwd: String) -> Result<Vec<GitStatusEntry>, String> {
    let output = run_git(&["status", "--porcelain=v1"], &cwd)?;
    let entries: Vec<GitStatusEntry> = output
        .lines()
        .filter(|l| l.len() > 3)
        .map(|line| GitStatusEntry {
            status: line[..2].trim().to_string(),
            path: line[3..].to_string(),
        })
        .collect();
    Ok(entries)
}

#[tauri::command]
pub async fn git_diff(cwd: String, staged: Option<bool>) -> Result<String, String> {
    let mut args = vec!["diff"];
    if staged.unwrap_or(false) {
        args.push("--staged");
    }
    args.push("--stat");
    run_git(&args, &cwd)
}

#[derive(Serialize)]
pub struct GitLogEntry {
    hash: String,
    message: String,
    author: String,
    date: String,
}

#[tauri::command]
pub async fn git_log(cwd: String, count: Option<u32>) -> Result<Vec<GitLogEntry>, String> {
    let n = count.unwrap_or(20).to_string();
    let output = run_git(&["log", &format!("-{}", n), "--format=%H|%s|%an|%ci"], &cwd)?;
    let entries: Vec<GitLogEntry> = output
        .lines()
        .filter_map(|line| {
            let parts: Vec<&str> = line.splitn(4, '|').collect();
            if parts.len() == 4 {
                Some(GitLogEntry {
                    hash: parts[0].to_string(),
                    message: parts[1].to_string(),
                    author: parts[2].to_string(),
                    date: parts[3].to_string(),
                })
            } else {
                None
            }
        })
        .collect();
    Ok(entries)
}

#[tauri::command]
pub async fn git_current_branch(cwd: String) -> Result<String, String> {
    run_git(&["branch", "--show-current"], &cwd).map(|s| s.trim().to_string())
}

#[tauri::command]
pub async fn git_commit(cwd: String, message: String) -> Result<String, String> {
    run_git(&["add", "-A"], &cwd)?;
    run_git(&["commit", "-m", &message], &cwd)
}

#[tauri::command]
pub async fn git_branches(cwd: String) -> Result<Vec<String>, String> {
    let output = run_git(&["branch", "--format=%(refname:short)"], &cwd)?;
    Ok(output.lines().map(|s| s.to_string()).collect())
}

// =============================================================================
// System Info
// =============================================================================

#[tauri::command]
pub async fn get_platform() -> Result<String, String> {
    Ok(std::env::consts::OS.to_string())
}

#[tauri::command]
pub async fn get_home_dir() -> Result<String, String> {
    dirs_next().ok_or_else(|| "Cannot determine home dir".to_string())
}

fn dirs_next() -> Option<String> {
    std::env::var("HOME").ok()
}
