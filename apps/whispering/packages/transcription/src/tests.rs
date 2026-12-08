//! The plugin driven through the mock runtime: lazy cache creation, and what
//! the commands refuse.

use super::*;
use serde_json::{json, Value};
use tauri::ipc::{CallbackFn, InvokeBody};
use tauri::test::{mock_builder, mock_context, noop_assets, MockRuntime, INVOKE_KEY};
use tauri::utils::acl::ExecutionContext;
use tauri::webview::InvokeRequest;
use tauri::{App, WebviewWindow, WebviewWindowBuilder};

/// The mock context, allowing every command of the plugin.
fn context() -> tauri::Context<MockRuntime> {
    let mut context = mock_context(noop_assets());
    for command in COMMANDS {
        context.runtime_authority_mut().__allow_command(
            format!("plugin:epicenter-transcription|{command}"),
            ExecutionContext::Local,
        );
    }
    context
}

struct Fixture {
    app: App<MockRuntime>,
}

/// An app with the plugin installed.
fn fixture() -> Fixture {
    let app = mock_builder()
        .plugin(init())
        .build(context())
        .expect("mock app");
    Fixture { app }
}

fn window(app: &App<MockRuntime>, label: &str) -> WebviewWindow<MockRuntime> {
    app.get_webview_window(label).unwrap_or_else(|| {
        WebviewWindowBuilder::new(app, label, Default::default())
            .build()
            .expect("mock window")
    })
}

fn invoke(window: &WebviewWindow<MockRuntime>, command: &str, args: Value) -> Result<Value, Value> {
    tauri::test::get_ipc_response(
        window,
        InvokeRequest {
            cmd: format!("plugin:epicenter-transcription|{command}"),
            callback: CallbackFn(0),
            error: CallbackFn(1),
            url: "tauri://localhost".parse().unwrap(),
            body: InvokeBody::Json(args),
            headers: Default::default(),
            invoke_key: INVOKE_KEY.to_string(),
        },
    )
    .map(|body| body.deserialize::<Value>().expect("a JSON response"))
}

fn name(refusal: &Value) -> &str {
    refusal["name"].as_str().unwrap_or_default()
}

fn state(app: &App<MockRuntime>) -> tauri::State<'_, PluginState> {
    app.state::<PluginState>()
}

#[test]
fn the_cache_is_made_on_first_use() {
    let fixture = fixture();
    let app = &fixture.app;
    assert!(state(app).cache.lock().unwrap().is_none());

    model_cache(app.handle()).unwrap();
    assert!(state(app).cache.lock().unwrap().is_some());
}

#[test]
fn the_accessor_reports_a_missing_plugin() {
    let app = mock_builder().build(context()).unwrap();
    assert!(model_cache(app.handle()).is_err());
}

#[test]
fn removing_an_unknown_model_is_refused() {
    let fixture = fixture();
    let main = window(&fixture.app, "main");
    let refused = invoke(&main, "remove_model", json!({ "modelId": "unknown-model" })).unwrap_err();
    assert_eq!(name(&refused), "UnknownModel", "{refused}");
}
