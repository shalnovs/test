use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
};
use tauri::Manager;
use tauri_plugin_opener::OpenerExt;
mod publication;
mod video;
struct AppState {
    publisher: Arc<publication::Publisher>,
    engine: Arc<Mutex<family_core::Engine>>,
    downloads:
        Arc<Mutex<std::collections::HashMap<String, family_core::video_download::StagedVideo>>>,
    settings: Option<PathBuf>,
    places: PathBuf,
}
#[tauri::command]
async fn archive(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    op: String,
    payload: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let shared = state.engine.clone();
    let publisher = state.publisher.clone();
    let downloads = state.downloads.clone();
    let settings = state.settings.clone();
    let places = state.places.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if matches!(op.as_str(), "site_status" | "site_stop") {
            return publisher.handle(&op, &payload);
        }
        if op == "stage_web_video" {
            let staged = family_core::video_download::fetch(
                payload["url"].as_str().unwrap_or(""),
                payload["title"].as_str().unwrap_or(""),
            )?;
            let result = serde_json::json!({"token":staged.token,"path":staged.path});
            downloads
                .lock()
                .map_err(|e| e.to_string())?
                .insert(staged.token.clone(), staged);
            return Ok(result);
        }
        if op == "release_web_video" {
            downloads
                .lock()
                .map_err(|e| e.to_string())?
                .remove(payload["token"].as_str().unwrap_or(""));
            return Ok(serde_json::Value::Null);
        }
        if op == "search_places" {
            return family_core::geography::search_places(
                &places,
                payload["query"].as_str().unwrap_or(""),
            );
        }
        let mut engine = shared.lock().map_err(|e| e.to_string())?;
        if op.starts_with("site_") {
            if payload["tree_id"].as_str() != Some(engine.tree_id().as_str()) {
                return Err("Архив изменился. Подготовьте публикацию ещё раз.".into());
            }
            return publisher.handle(&op, &payload);
        }
        if op == "open_video_player" {
            let (path, _) = engine.local_video(
                payload["tree_id"].as_str().unwrap_or(""),
                payload["id"].as_str().unwrap_or(""),
            )?;
            drop(engine);
            let path = path.to_string_lossy();
            #[cfg(windows)]
            let path = path
                .strip_prefix(r"\\?\UNC\")
                .map(|p| format!(r"\\{p}"))
                .unwrap_or_else(|| path.strip_prefix(r"\\?\").unwrap_or(&path).to_owned());
            app.opener()
                .open_path(path.to_string(), None::<&str>)
                .map_err(|e| e.to_string())?;
            return Ok(serde_json::json!({"opened":true}));
        }
        let result = engine.call(&op, payload)?;
        if op == "switch_library" {
            publisher.stop();
            if let Some(path) = &settings {
                if let Some(parent) = path.parent() {
                    std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
                }
                std::fs::write(
                    path,
                    serde_json::to_vec(&engine.root).map_err(|e| e.to_string())?,
                )
                .map_err(|e| e.to_string())?;
            }
        }
        Ok(result)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .register_asynchronous_uri_scheme_protocol("familyvideo", |context, request, responder| {
            let app = context.app_handle().clone();
            tauri::async_runtime::spawn_blocking(move || {
                responder.respond(video::handler(&app, request))
            });
        })
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let portable = std::env::current_exe()?.parent().unwrap().join("data");
            let settings = if portable.exists() {
                portable.parent().unwrap().join("last-archive.json")
            } else {
                app.path().app_config_dir()?.join("last-archive.json")
            };
            let remembered = std::fs::read(&settings)
                .ok()
                .and_then(|raw| serde_json::from_slice::<PathBuf>(&raw).ok())
                .filter(|p| p.join("family.sqlite").is_file());
            let isolated = std::env::var_os("FAMILY_DATA_DIR");
            let root = if let Some(p) = &isolated {
                std::path::PathBuf::from(p)
            } else if let Some(p) = remembered {
                p
            } else if portable.exists() {
                portable
            } else {
                app.path().app_data_dir()?.join("data")
            };
            family_core::initialize_seed(&root, &app.path().resource_dir()?.join("seed"))
                .map_err(std::io::Error::other)?;
            let engine = family_core::Engine::open(root).map_err(std::io::Error::other)?;
            app.manage(AppState {
                publisher: Default::default(),
                engine: Arc::new(Mutex::new(engine)),
                downloads: Default::default(),
                places: {
                    let sibling = std::env::current_exe()?
                        .parent()
                        .unwrap()
                        .join("places.sqlite");
                    if sibling.is_file() {
                        sibling
                    } else {
                        app.path().resource_dir()?.join("places.sqlite")
                    }
                },
                settings: if isolated.is_some() {
                    None
                } else {
                    Some(settings)
                },
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![archive])
        .run(tauri::generate_context!())
        .expect("Ошибка запуска семейного архива");
}
