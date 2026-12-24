// Real PTY-backed terminal sessions, streamed to the frontend via Tauri events.
use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::Mutex;

use crate::crypto::lock_or_recover;

use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

/// One live terminal: the master side (for resize), a writer to its stdin and
/// a handle that hangs up the shell when the tab closes.
struct PtySession {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    killer: Box<dyn ChildKiller + Send + Sync>,
}

#[derive(Default)]
pub struct TerminalManager {
    sessions: Mutex<HashMap<String, PtySession>>,
}

impl TerminalManager {
    /// Quante sessioni sono aperte. Serve ai test: i comandi non ne hanno
    /// bisogno, ma senza questa lettura la contabilità non sarebbe verificabile.
    #[cfg(test)]
    pub fn open_count(&self) -> usize {
        lock_or_recover(&self.sessions).len()
    }

    #[cfg(test)]
    fn has(&self, id: &str) -> bool {
        lock_or_recover(&self.sessions).contains_key(id)
    }

    /// Chiude una sessione. `false` se non c'era: la chiusura è idempotente,
    /// perché la UI può chiudere una scheda il cui processo è già uscito.
    ///
    /// The shell gets SIGHUP, as from a real terminal window closing, and
    /// passes it on to its jobs: the EOF from the writer alone does not stop a
    /// program that ignores stdin, and the reader thread's copy of the master
    /// keeps the PTY from hanging up by itself.
    fn drop_session(&self, id: &str) -> bool {
        match lock_or_recover(&self.sessions).remove(id) {
            Some(mut s) => {
                let _ = s.killer.kill();
                true
            }
            None => false,
        }
    }

    /// Forgets a session whose shell has exited, without signalling: its pid is
    /// free again and may already belong to another process.
    fn forget_session(&self, id: &str) {
        lock_or_recover(&self.sessions).remove(id);
    }
}

/// Errore comune a scrittura e ridimensionamento su una sessione inesistente.
///
/// Prima entrambi restituivano `Ok(())` silenziosamente: la UI credeva di aver
/// scritto nel terminale mentre non era successo niente. Un comando che non fa
/// nulla deve dirlo.
fn no_such_session(id: &str) -> String {
    format!("Nessuna sessione di terminale con id {id}")
}

#[derive(Clone, Serialize)]
struct TerminalOutput {
    id: String,
    data: String,
}

#[derive(Clone, Serialize)]
struct TerminalExit {
    id: String,
}

/// Spawn a login shell inside a fresh PTY. Output is streamed on the
/// `terminal_output` event; exit is signalled on `terminal_exit`.
#[tauri::command]
pub fn terminal_create(
    app: AppHandle,
    state: State<'_, TerminalManager>,
    id: String,
    cols: u16,
    rows: u16,
    cwd: Option<String>,
) -> Result<(), String> {
    let pty_system = native_pty_system();
    let pair = pty_system
        .openpty(PtySize {
            rows,
            cols,
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| e.to_string())?;

    // Pick the platform-native shell so aliases/PATH (and the `claude`/
    // `opencode` CLIs) behave exactly like the real terminal.
    let mut cmd = if cfg!(windows) {
        // ComSpec is usually cmd.exe; prefer PowerShell when present.
        let shell = std::env::var("COMSPEC").unwrap_or_else(|_| "powershell.exe".to_string());
        CommandBuilder::new(shell)
    } else {
        let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/bash".to_string());
        let mut c = CommandBuilder::new(shell);
        c.arg("-l"); // login shell on Unix only
        c
    };
    if let Some(dir) = cwd {
        if !dir.is_empty() {
            cmd.cwd(dir);
        }
    }
    cmd.env("TERM", "xterm-256color");
    for (key, value) in crate::git::without_appimage() {
        match value {
            Some(v) => cmd.env(key, v),
            None => cmd.env_remove(key),
        }
    }

    let mut child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
    let killer = child.clone_killer();
    drop(pair.slave);

    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;

    lock_or_recover(&state.sessions).insert(
        id.clone(),
        PtySession {
            master: pair.master,
            writer,
            killer,
        },
    );

    // Reader thread: pump PTY output to the UI until the shell exits.
    let app_reader = app.clone();
    let read_id = id.clone();
    std::thread::spawn(move || {
        let mut buf = [0u8; 8192];
        let mut pending = Vec::new();
        loop {
            match reader.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    let data = decode_chunk(&mut pending, &buf[..n]);
                    let _ = app_reader.emit(
                        "terminal_output",
                        TerminalOutput {
                            id: read_id.clone(),
                            data,
                        },
                    );
                }
                Err(_) => break,
            }
        }
        let _ = app_reader.emit(
            "terminal_exit",
            TerminalExit {
                id: read_id.clone(),
            },
        );
    });

    // Wait thread: reap the child so it doesn't linger as a zombie, then drop
    // its session so closing the tab later cannot signal a reused pid.
    let wait_id = id.clone();
    std::thread::spawn(move || {
        let _ = child.wait();
        app.state::<TerminalManager>().forget_session(&wait_id);
    });

    Ok(())
}

/// Text of one chunk of PTY output. A character cut at the end of the chunk
/// waits in `pending` for the rest of its bytes; invalid bytes become U+FFFD.
fn decode_chunk(pending: &mut Vec<u8>, chunk: &[u8]) -> String {
    pending.extend_from_slice(chunk);
    let tail = pending.split_off(pending.len() - incomplete_tail(pending));
    let text = String::from_utf8_lossy(pending).into_owned();
    *pending = tail;
    text
}

/// How many bytes at the end of `b` start a UTF-8 character that is not complete yet.
fn incomplete_tail(b: &[u8]) -> usize {
    for k in 1..=b.len().min(3) {
        let c = b[b.len() - k];
        if c & 0xC0 == 0x80 {
            continue; // continuation byte: the lead byte is further back
        }
        let len = match c {
            0xC0..=0xDF => 2,
            0xE0..=0xEF => 3,
            0xF0..=0xF7 => 4,
            _ => 1,
        };
        return if len > k { k } else { 0 };
    }
    0
}

#[tauri::command]
pub fn terminal_write(
    state: State<'_, TerminalManager>,
    id: String,
    data: String,
) -> Result<(), String> {
    let mut sessions = lock_or_recover(&state.sessions);
    let session = sessions.get_mut(&id).ok_or_else(|| no_such_session(&id))?;
    session
        .writer
        .write_all(data.as_bytes())
        .map_err(|e| e.to_string())?;
    session.writer.flush().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn terminal_resize(
    state: State<'_, TerminalManager>,
    id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let sessions = lock_or_recover(&state.sessions);
    let session = sessions.get(&id).ok_or_else(|| no_such_session(&id))?;
    session
        .master
        .resize(PtySize {
            rows,
            cols,
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn terminal_close(state: State<'_, TerminalManager>, id: String) -> Result<(), String> {
    // Dropping the session drops the master PTY, which sends EOF to the shell.
    // Chiudere una sessione già chiusa non è un errore: la UI può chiudere una
    // scheda il cui processo è uscito da solo.
    state.drop_session(&id);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    // Un PTY vero non si apre in un unit test: `terminal_create` vuole un
    // AppHandle per trasmettere l'output, e quello esiste solo con l'app in
    // esecuzione. Si prova quindi ciò che è provabile — la contabilità delle
    // sessioni e il comportamento sugli id inesistenti — e il resto sta nei
    // test end-to-end, che avviano il binario vero.

    #[test]
    fn a_character_split_across_two_reads_stays_whole() {
        let bytes = "perché 🦊".as_bytes();
        let mut pending = Vec::new();
        let mut out = String::new();
        for chunk in [&bytes[..6], &bytes[6..9], &bytes[9..]] {
            out += &decode_chunk(&mut pending, chunk);
        }
        assert_eq!(out, "perché 🦊");
    }

    #[test]
    fn an_emoji_read_one_byte_at_a_time_comes_out_once() {
        let mut pending = Vec::new();
        let out: String = "🦊"
            .bytes()
            .map(|b| decode_chunk(&mut pending, &[b]))
            .collect();
        assert_eq!(out, "🦊");
        assert!(pending.is_empty());
    }

    #[test]
    fn invalid_bytes_still_show_as_replacement_and_do_not_block_the_rest() {
        let mut pending = Vec::new();
        assert_eq!(decode_chunk(&mut pending, b"a\xFFb"), "a\u{FFFD}b");
        // A stray continuation byte at the end is invalid, not "incomplete".
        assert_eq!(decode_chunk(&mut pending, b"c\x80"), "c\u{FFFD}");
        assert_eq!(decode_chunk(&mut pending, b""), "");
    }

    /// Closing a tab must end what runs in it, even a program that ignores the
    /// EOF the writer sends (a dev server, `sleep`): the reader thread keeps a
    /// copy of the master open, so the shell never gets the hang-up by itself.
    #[cfg(unix)]
    #[test]
    fn closing_a_session_ends_a_program_that_ignores_eof() {
        let pair = native_pty_system()
            .openpty(PtySize {
                rows: 24,
                cols: 80,
                pixel_width: 0,
                pixel_height: 0,
            })
            .unwrap();
        let mut cmd = CommandBuilder::new("sleep");
        cmd.arg("5");
        let mut child = pair.slave.spawn_command(cmd).unwrap();
        drop(pair.slave);
        let _reader = pair.master.try_clone_reader().unwrap(); // as the reader thread holds it
        let writer = pair.master.take_writer().unwrap();
        let m = TerminalManager::default();
        lock_or_recover(&m.sessions).insert(
            "t".into(),
            PtySession {
                master: pair.master,
                writer,
                killer: child.clone_killer(),
            },
        );

        assert!(m.drop_session("t"));
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(2);
        while std::time::Instant::now() < deadline {
            if child.try_wait().unwrap().is_some() {
                return;
            }
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        panic!("the program is still running after its tab was closed");
    }

    #[test]
    fn a_fresh_manager_has_no_sessions() {
        assert_eq!(TerminalManager::default().open_count(), 0);
    }

    #[test]
    fn closing_a_session_that_is_not_there_is_not_an_error() {
        // La UI può chiudere una scheda il cui processo è già uscito.
        let m = TerminalManager::default();
        assert!(
            !m.drop_session("inesistente"),
            "ha detto di averne chiusa una"
        );
        assert_eq!(m.open_count(), 0);
        assert!(!m.has("inesistente"));
    }

    #[test]
    fn writing_to_an_unknown_session_says_so_instead_of_pretending() {
        // Prima restituiva Ok(()) senza scrivere niente: la UI credeva che i
        // tasti fossero arrivati alla shell. Un comando che non fa nulla deve
        // dirlo, altrimenti il difetto resta invisibile.
        let msg = no_such_session("abc");
        assert!(
            msg.contains("abc"),
            "l'errore non dice quale sessione: {msg}"
        );
        assert!(
            msg.starts_with("Nessuna sessione"),
            "messaggio non in italiano: {msg}"
        );
    }
}
