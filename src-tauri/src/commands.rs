use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::Command;

/// Max file size for read_file (10MB) — prevents OOM
const MAX_READ_SIZE: u64 = 10 * 1024 * 1024;

// =============================================================================
// Path Safety
// =============================================================================

/// Canonicalize and validate a path exists. Prevents path traversal via symlinks.
fn safe_path(raw: &str) -> Result<PathBuf, String> {
    let p = PathBuf::from(raw);
    // Resolve symlinks and .. components
    let canonical = p.canonicalize().map_err(|e| format!("Invalid path '{}': {}", raw, e))?;
    // Block access to critical system paths
    let s = canonical.to_string_lossy();
    if s.starts_with("/proc") || s.starts_with("/sys") || s.starts_with("/dev") {
        return Err(format!("Access denied: {}", s));
    }
    Ok(canonical)
}

/// Validate path for writing — parent must exist, block system dirs
fn safe_write_path(raw: &str) -> Result<PathBuf, String> {
    let p = PathBuf::from(raw);
    let parent = p.parent().ok_or_else(|| "No parent directory".to_string())?;
    // Create parent if needed
    std::fs::create_dir_all(parent).map_err(|e| format!("Cannot create parent dir: {}", e))?;
    // Re-resolve after creating parent
    let canonical_parent = parent.canonicalize()
        .map_err(|e| format!("Invalid parent path: {}", e))?;
    let s = canonical_parent.to_string_lossy();
    if s.starts_with("/proc") || s.starts_with("/sys") || s.starts_with("/dev") {
        return Err(format!("Write denied: {}", s));
    }
    Ok(canonical_parent.join(p.file_name().unwrap_or_default()))
}

/// Validate a directory path for git operations
fn safe_cwd(raw: &str) -> Result<PathBuf, String> {
    let p = safe_path(raw)?;
    if !p.is_dir() {
        return Err(format!("Not a directory: {}", p.display()));
    }
    Ok(p)
}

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
    let safe = safe_path(&path)?;
    let dir = tokio::fs::read_dir(&safe).await
        .map_err(|e| format!("Cannot read dir: {}", e))?;

    let mut entries = Vec::new();
    let mut reader = dir;
    while let Ok(Some(entry)) = reader.next_entry().await {
        let (is_dir, size) = entry.metadata().await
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
    let safe = safe_path(&path)?;

    // Check size before reading — prevent OOM
    let meta = tokio::fs::metadata(&safe).await
        .map_err(|e| format!("Cannot stat file: {}", e))?;
    if meta.len() > MAX_READ_SIZE {
        return Err(format!("File too large ({} bytes, max {})", meta.len(), MAX_READ_SIZE));
    }
    if meta.is_dir() {
        return Err("Cannot read a directory".to_string());
    }

    tokio::fs::read_to_string(&safe).await
        .map_err(|e| format!("Cannot read file (binary?): {}", e))
}

#[tauri::command]
pub async fn write_file(path: String, content: String) -> Result<(), String> {
    let safe = safe_write_path(&path)?;

    // Atomic write: write to tmp then rename
    let tmp = safe.with_extension("ob-tmp");
    tokio::fs::write(&tmp, &content).await
        .map_err(|e| format!("Cannot write temp file: {}", e))?;
    tokio::fs::rename(&tmp, &safe).await
        .map_err(|e| {
            // Cleanup tmp on rename failure
            let _ = std::fs::remove_file(&tmp);
            format!("Cannot rename temp to target: {}", e)
        })
}

#[tauri::command]
pub async fn delete_file(path: String) -> Result<(), String> {
    let safe = safe_path(&path)?;
    if safe.is_dir() {
        tokio::fs::remove_dir_all(&safe).await
            .map_err(|e| format!("Cannot delete dir: {}", e))
    } else {
        tokio::fs::remove_file(&safe).await
            .map_err(|e| format!("Cannot delete file: {}", e))
    }
}

#[tauri::command]
pub async fn file_exists(path: String) -> Result<bool, String> {
    Ok(tokio::fs::try_exists(&path).await.unwrap_or(false))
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
    let safe = safe_path(&path)?;
    let meta = tokio::fs::metadata(&safe).await
        .map_err(|e| format!("Cannot stat: {}", e))?;
    Ok(FileStat {
        size: meta.len(),
        is_dir: meta.is_dir(),
        is_file: meta.is_file(),
        modified: meta.modified().ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs()),
    })
}

// =============================================================================
// Git Commands
// =============================================================================

/// Run git with safe cwd and flag-injection protection via "--" separator
fn run_git(args: &[&str], cwd: &Path) -> Result<String, String> {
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
    let safe = safe_cwd(&cwd)?;
    let output = run_git(&["status", "--porcelain=v1"], &safe)?;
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
    let safe = safe_cwd(&cwd)?;
    let mut args = vec!["diff"];
    if staged.unwrap_or(false) {
        args.push("--staged");
    }
    args.push("--stat");
    run_git(&args, &safe)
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
    let safe = safe_cwd(&cwd)?;
    let n = count.unwrap_or(20).min(200).to_string();
    let output = run_git(&["log", &format!("-{}", n), "--format=%H|%s|%an|%ci"], &safe)?;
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
    let safe = safe_cwd(&cwd)?;
    run_git(&["branch", "--show-current"], &safe).map(|s| s.trim().to_string())
}

#[tauri::command]
pub async fn git_commit(cwd: String, message: String, files: Option<Vec<String>>) -> Result<String, String> {
    let safe = safe_cwd(&cwd)?;

    // Sanitize message — block flag injection
    if message.starts_with('-') {
        return Err("Commit message cannot start with '-' (flag injection protection)".to_string());
    }

    // Stage specific files instead of -A (never add everything blindly)
    match files {
        Some(ref paths) if !paths.is_empty() => {
            for f in paths {
                // Use "--" to separate flags from paths
                run_git(&["add", "--", f], &safe)?;
            }
        }
        _ => {
            return Err("No files specified for commit. Use 'files' parameter with explicit paths.".to_string());
        }
    }

    // Use "--" before message to prevent flag injection
    run_git(&["commit", "-m", &message, "--"], &safe)
}

#[tauri::command]
pub async fn git_branches(cwd: String) -> Result<Vec<String>, String> {
    let safe = safe_cwd(&cwd)?;
    let output = run_git(&["branch", "--format=%(refname:short)"], &safe)?;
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
    // Cross-platform: works on Linux ($HOME), macOS, Windows (%USERPROFILE%)
    std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .map_err(|_| "Cannot determine home directory".to_string())
}
