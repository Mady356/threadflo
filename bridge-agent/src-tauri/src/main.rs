//! Threadflo Bridge — local agent.
//!
//! A small tray utility that connects Threadflo to this computer's printers,
//! barcode printers, ERP/accounting software and approved folders. It holds no
//! Threadflo business logic: Threadflo decides what to print or post, Bridge
//! carries it out and reports back.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod cloud;
mod config;
mod engine;
mod erp;
mod research_tally;
mod logs;
mod model;
mod printers;
mod secrets;
mod store;
mod worker;
mod desktop;

use std::sync::Arc;
use std::time::Duration;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt as _};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_updater::UpdaterExt;

use worker::{Agent, Hooks, Status};

type AgentState<'a> = State<'a, Arc<Agent>>;

#[tauri::command]
fn get_status(agent: AgentState<'_>) -> Status {
    agent.status()
}

#[tauri::command]
async fn pair_device(agent: AgentState<'_>, code: String, name: String) -> Result<Status, String> {
    if name.trim().is_empty() {
        return Err("Give this computer a name, like “Warehouse PC”.".into());
    }
    agent.inner().pair(&code, &name).await
}

#[tauri::command]
async fn unpair_device(agent: AgentState<'_>) -> Result<Status, String> {
    agent.unpair().await;
    Ok(agent.status())
}

#[tauri::command]
fn approve_folders(agent: AgentState<'_>, folders: Vec<String>) -> Status {
    agent.approve_folders(folders);
    agent.status()
}

#[tauri::command]
fn refresh_printers(agent: AgentState<'_>) {
    agent.request_discovery();
}

#[tauri::command]
fn open_web(app: AppHandle, agent: AgentState<'_>, path: Option<String>) -> Result<(), String> {
    let path = path.filter(|p| p.starts_with('/')).unwrap_or_else(|| "/".into());
    let url = format!("{}{}", agent.cloud.base(), path);
    app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
}

fn default_computer_name() -> String {
    hostname::get().ok().and_then(|h| h.into_string().ok()).unwrap_or_else(|| "Bridge computer".into())
}

#[tauri::command]
fn suggested_name() -> String {
    default_computer_name()
}

fn show_window(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

/// Signed auto-updates, installed only when no job is in progress.
async fn update_loop(app: AppHandle, agent: Arc<Agent>) {
    tokio::time::sleep(Duration::from_secs(120)).await;
    loop {
        let idle = {
            let (jobs, _) = agent.queue.counts();
            jobs == 0
        };
        if idle {
            if let Ok(updater) = app.updater() {
                match updater.check().await {
                    Ok(Some(update)) => {
                        tracing::info!("installing Bridge {}", update.version);
                        if update.download_and_install(|_, _| {}, || {}).await.is_ok() {
                            app.restart();
                        }
                    }
                    Ok(None) => {}
                    Err(e) => tracing::debug!("update check failed: {e}"),
                }
            }
        }
        tokio::time::sleep(Duration::from_secs(6 * 3600)).await;
    }
}

fn main() {
    if std::env::args().nth(1).as_deref() == Some("--desktop-engine") {
        desktop::run();
        return;
    }
    let background = std::env::args().any(|a| a == "--background");
    tauri::Builder::default()
        // A second launch (e.g. from the Start menu) just shows the running Bridge.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_window(app)))
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, Some(vec!["--background"])))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .invoke_handler(tauri::generate_handler![
            get_status,
            pair_device,
            unpair_device,
            approve_folders,
            refresh_printers,
            open_web,
            suggested_name
        ])
        .setup(move |app| {
            let dir = app.path().app_data_dir()?;
            let guard = logs::init(&dir);
            app.manage(guard);
            tracing::info!("Threadflo Bridge {} starting", env!("CARGO_PKG_VERSION"));

            let handle = app.handle().clone();
            let (h1, h2, h3) = (handle.clone(), handle.clone(), handle.clone());
            let hooks = Hooks {
                status: Box::new(move |s: &Status| {
                    let _ = h1.emit("bridge://status", s);
                    if let Some(tray) = h1.tray_by_id("main") {
                        let tip = if !s.paired {
                            "Threadflo Bridge — not paired".to_string()
                        } else if s.online {
                            format!(
                                "Threadflo Bridge — connected{}",
                                s.printing.as_ref().map(|p| format!(" · printing {p}")).unwrap_or_default()
                            )
                        } else {
                            "Threadflo Bridge — offline, work is queued".to_string()
                        };
                        let _ = tray.set_tooltip(Some(tip));
                    }
                }),
                autostart: Box::new(move |want: Option<bool>| {
                    let launcher = h2.autolaunch();
                    if let Some(want) = want {
                        let current = launcher.is_enabled().unwrap_or(false);
                        if want && !current {
                            let _ = launcher.enable();
                        } else if !want && current {
                            let _ = launcher.disable();
                        }
                    }
                    launcher.is_enabled().ok()
                }),
                notify: Box::new(move |title: &str, body: &str| {
                    let _ = h3.notification().builder().title(title).body(body).show();
                }),
            };
            let agent = Agent::new(dir, hooks)?;
            app.manage(agent.clone());

            let open = MenuItem::with_id(app, "open", "Open Threadflo Bridge", true, None::<&str>)?;
            let web = MenuItem::with_id(app, "web", "Open print.threadflo.in", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit Bridge", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &web, &quit])?;
            let web_agent = agent.clone();
            TrayIconBuilder::with_id("main")
                .icon(app.default_window_icon().cloned().expect("app icon"))
                .tooltip("Threadflo Bridge")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(move |app, event| match event.id.as_ref() {
                    "open" => show_window(app),
                    "web" => {
                        let _ = app.opener().open_url(web_agent.cloud.base().to_string(), None::<&str>);
                    }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                        show_window(tray.app_handle());
                    }
                })
                .build(app)?;

            agent.start();
            tauri::async_runtime::spawn(update_loop(handle.clone(), agent.clone()));

            // First run (not paired) or opened by hand: show the window. At login: stay in the tray.
            if !background || !agent.status().paired {
                show_window(&handle);
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // Closing the window keeps Bridge running in the tray.
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running Threadflo Bridge");
}
