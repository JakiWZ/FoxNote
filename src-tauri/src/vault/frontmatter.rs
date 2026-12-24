//! Frontmatter YAML delle note: lettura, e modifica di una sola chiave.
//!
//! Sono funzioni pure su testo. La modifica è per righe, non una
//! riserializzazione del blocco: tocca solo la chiave voluta e lascia com'è il
//! resto (commenti, ordine, altre chiavi), così una nota modificata da una
//! tabella resta leggibile e diffabile come l'aveva scritta l'utente.
use serde_json::{Map, Value};

/// Dove sta il corpo YAML: tra la riga `---` iniziale e quella di chiusura.
/// Restituisce (inizio, fine) in byte; il corpo è `text[inizio..fine]`.
/// A UTF-8 byte order mark (some Windows editors write one) comes before it.
pub(crate) fn span(text: &str) -> Option<(usize, usize)> {
    let bom = bom_len(text);
    let rest = text[bom..].strip_prefix("---")?;
    let start = bom
        + if rest.starts_with("\r\n") {
            5
        } else if rest.starts_with('\n') {
            4
        } else {
            return None;
        };
    let mut pos = start;
    for line in text[start..].split_inclusive('\n') {
        if line.trim_end_matches(['\r', '\n']) == "---" {
            return Some((start, pos));
        }
        pos += line.len();
    }
    None
}

fn bom_len(text: &str) -> usize {
    if text.starts_with('\u{feff}') {
        '\u{feff}'.len_utf8()
    } else {
        0
    }
}

/// Parses a note's frontmatter or a `.base` file. Both are small and may come
/// from a shared vault: the default budget (250,000 nodes) let an alias bomb
/// hold the scan for over a second, these limits stop it at once.
pub(crate) fn from_yaml<T: serde::de::DeserializeOwned>(text: &str) -> Result<T, String> {
    let mut budget = serde_saphyr::Budget::default();
    budget.max_nodes = 20_000;
    budget.max_events = 100_000;
    budget.max_aliases = 1_000;
    let mut options = serde_saphyr::Options::default();
    options.budget = Some(budget);
    serde_saphyr::from_str_with_options(text, options).map_err(|e| e.to_string())
}

/// YAML as Obsidian writes it: YAML 1.2 rules, so a date stays `2026-11-02`
/// instead of being quoted into text; no `%YAML` directive.
pub(crate) fn to_yaml<T: serde::Serialize>(v: &T) -> Result<String, String> {
    let mut options = serde_saphyr::SerializerOptions::default();
    options.yaml_12 = true;
    options.no_lang_directive = true;
    serde_saphyr::to_string_with_options(v, options).map_err(|e| e.to_string())
}

/// Le proprietà della nota. Frontmatter assente o YAML non valido = nessuna.
pub(crate) fn parse(text: &str) -> Map<String, Value> {
    let Some((start, end)) = span(text) else {
        return Map::new();
    };
    match from_yaml::<Value>(&text[start..end]) {
        Ok(Value::Object(map)) => map,
        _ => Map::new(),
    }
}

/// Un nome di proprietà che si può scrivere come chiave YAML semplice.
fn check_key(key: &str) -> Result<(), String> {
    let bad_start = key.starts_with(|c: char| c.is_whitespace() || "-[]{}&*!|>%@`,?".contains(c));
    let bad_char = key.contains([':', '#', '\n', '\r', '"', '\'']);
    if key.is_empty() || key != key.trim() || bad_start || bad_char {
        return Err(format!("Nome di proprietà non valido: «{key}»"));
    }
    Ok(())
}

/// Un valore scalare come lo scriverebbe un utente: `2026-10-21` senza
/// virgolette, `'3'` tra virgolette se è testo che sembra un numero.
fn scalar(v: &Value) -> Result<String, String> {
    match v {
        Value::String(_) | Value::Number(_) | Value::Bool(_) => {
            to_yaml(v).map(|s| s.trim_end().to_string())
        }
        _ => Err("Valore non supportato in una proprietà".into()),
    }
}

/// Le righe da scrivere per `key: value`; `None` = la chiave va tolta
/// (valore nullo, testo vuoto o lista vuota: una cella vuota non lascia traccia).
fn render(key: &str, value: &Value) -> Result<Option<String>, String> {
    match value {
        Value::Null => Ok(None),
        Value::String(s) if s.is_empty() => Ok(None),
        Value::Array(items) if items.is_empty() => Ok(None),
        Value::Array(items) => {
            let mut out = format!("{key}:\n");
            for item in items {
                // Una voce di lista su più righe uscirebbe come blocco `|` e il YAML non sarebbe valido.
                if item.as_str().is_some_and(|s| s.contains(['\n', '\r'])) {
                    return Err("Un elemento di lista non può andare a capo".into());
                }
                out.push_str(&format!("  - {}\n", scalar(item)?));
            }
            Ok(Some(out))
        }
        _ => Ok(Some(format!("{key}: {}\n", scalar(value)?))),
    }
}

/// Il nome della chiave di primo livello che apre questa riga, se la apre.
fn line_key(line: &str) -> Option<&str> {
    if line.starts_with([' ', '\t', '#', '-']) {
        return None;
    }
    let (k, rest) = line.split_once(':')?;
    // `a:b` non è una chiave; lo è `a:` o `a: b`.
    if !(rest.is_empty() || rest.starts_with([' ', '\t', '\r', '\n'])) {
        return None;
    }
    Some(k.trim().trim_matches(['"', '\'']))
}

/// Una riga che continua il valore della chiave precedente: indentata, un
/// elemento di lista allo stesso livello (`- a`, anche vuoto) o la chiusura di
/// una lista `[` su più righe.
fn continues(line: &str) -> bool {
    line.starts_with([' ', '\t', ']', '}']) || line.starts_with("- ") || line.trim_end() == "-"
}

/// Una riga vuota o un commento: da sola non dice a quale chiave appartiene.
fn is_filler(line: &str) -> bool {
    line.trim().is_empty() || line.starts_with('#')
}

/// Imposta `key` a `value` nel frontmatter di `text`. Il frontmatter si crea se
/// manca; il resto della nota non si tocca.
pub(crate) fn set(text: &str, key: &str, value: &Value) -> Result<String, String> {
    check_key(key)?;
    let new = render(key, value)?;
    let Some((start, end)) = span(text) else {
        let (bom, body) = text.split_at(bom_len(text));
        return Ok(match new {
            Some(lines) => format!("{bom}---\n{lines}---\n{body}"),
            None => text.to_string(),
        });
    };

    let lines: Vec<&str> = text[start..end].split_inclusive('\n').collect();
    let mut out = String::new();
    let mut written = false;
    let mut i = 0;
    while i < lines.len() {
        if line_key(lines[i]) != Some(key) {
            out.push_str(lines[i]);
            i += 1;
            continue;
        }
        // La chiave e le righe che ne continuano il valore. Una riga vuota o un
        // commento ne fanno parte solo se più avanti il valore continua.
        i += 1;
        while let Some(next) = lines.get(i) {
            let filler_inside = is_filler(next)
                && lines[i..]
                    .iter()
                    .find(|l| !is_filler(l))
                    .is_some_and(|l| continues(l));
            if !(continues(next) || filler_inside) {
                break;
            }
            i += 1;
        }
        // Una chiave ripetuta (YAML non valido, ma capita) si riduce a una.
        if !written {
            if let Some(lines) = &new {
                out.push_str(lines);
            }
            written = true;
        }
    }
    if !written {
        if let Some(lines) = &new {
            if !out.is_empty() && !out.ends_with('\n') {
                out.push('\n');
            }
            out.push_str(lines);
        }
    }
    // Un modo di scrivere il valore che qui non si riconosce: meglio non
    // toccare la nota che perdere tutte le sue proprietà.
    if from_yaml::<Value>(&text[start..end]).is_ok() && from_yaml::<Value>(&out).is_err() {
        return Err(format!(
            "La proprietà «{key}» è scritta in un modo che FoxNote non sa modificare: cambiala nella nota"
        ));
    }
    Ok(format!("{}{}{}", &text[..start], out, &text[end..]))
}
