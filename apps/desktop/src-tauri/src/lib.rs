#[cfg(any(target_os = "windows", target_os = "macos"))]
use keyring::{Entry, Error as KeyringError};

const KEYRING_SERVICE: &str = "com.stemvsstudio.desktop";
const REFRESH_TOKEN_KEY: &str = "refresh-token";

#[cfg(any(target_os = "windows", target_os = "macos"))]
fn entry() -> Result<Entry, String> {
    Entry::new(KEYRING_SERVICE, REFRESH_TOKEN_KEY).map_err(|error| error.to_string())
}

#[cfg(any(target_os = "windows", target_os = "macos"))]
#[tauri::command]
fn store_refresh_token(token: String) -> Result<(), String> {
    if token.is_empty() {
        return Err("Refresh token must not be empty".into());
    }
    entry()?
        .set_password(&token)
        .map_err(|error| error.to_string())
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
#[tauri::command]
fn store_refresh_token(_token: String) -> Result<(), String> {
    Err("Secure token storage is not supported on this platform".into())
}

#[cfg(any(target_os = "windows", target_os = "macos"))]
#[tauri::command]
fn get_refresh_token() -> Result<Option<String>, String> {
    match entry()?.get_password() {
        Ok(token) => Ok(Some(token)),
        Err(KeyringError::NoEntry) => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
#[tauri::command]
fn get_refresh_token() -> Result<Option<String>, String> {
    Err("Secure token storage is not supported on this platform".into())
}

#[cfg(any(target_os = "windows", target_os = "macos"))]
#[tauri::command]
fn delete_refresh_token() -> Result<(), String> {
    match entry()?.delete_credential() {
        Ok(()) | Err(KeyringError::NoEntry) => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
#[tauri::command]
fn delete_refresh_token() -> Result<(), String> {
    Err("Secure token storage is not supported on this platform".into())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            store_refresh_token,
            get_refresh_token,
            delete_refresh_token
        ])
        .run(tauri::generate_context!())
        .expect("error while running Stem VS Studio");
}
