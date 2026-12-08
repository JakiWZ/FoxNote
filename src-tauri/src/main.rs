// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // `args_os`: `args` panics on a non-UTF-8 argument, which the app may be given.
    if std::env::args_os()
        .nth(1)
        .is_some_and(|a| a == "--engine-guard")
    {
        let args: Option<Vec<String>> = std::env::args_os()
            .skip(2)
            .map(|a| a.into_string().ok())
            .collect();
        std::process::exit(args.map_or(2, foxnote_app_lib::engine_guard));
    }
    foxnote_app_lib::run()
}
