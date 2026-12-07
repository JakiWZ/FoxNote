// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // `args_os` for the check: `args` panics on a non-UTF-8 argument, which the app may be given.
    if std::env::args_os()
        .nth(1)
        .is_some_and(|a| a == "--engine-guard")
    {
        std::process::exit(foxnote_app_lib::engine_guard(
            std::env::args().skip(2).collect(),
        ));
    }
    foxnote_app_lib::run()
}
