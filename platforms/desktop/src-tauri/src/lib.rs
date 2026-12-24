#[tauri::command]
fn platform_info() -> serde_json::Value {
    serde_json::json!({
        "platform": "desktop",
        "version": env!("CARGO_PKG_VERSION")
    })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![platform_info])
        .run(tauri::generate_context!())
        .expect("error while running Vundeka desktop host");
}
