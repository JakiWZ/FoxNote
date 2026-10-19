//! Database in stile Notion: un file `.base` (formato Obsidian Bases, YAML)
//! dichiara la sorgente delle righe (`filters`), i tipi delle proprietà
//! (`properties`) e le viste (`views`). Le righe sono le note, e i valori il
//! loro frontmatter: nessun dato vive fuori dai file Markdown.
//!
//! Compatibilità: Obsidian conserva le chiavi `type` e `options` dentro
//! `properties` quando riscrive il file (verificato con Obsidian 1.14), e usa
//! `displayName` solo se la proprietà è scritta con il prefisso `note.`. Per
//! questo si accettano entrambe le grafie in lettura e si scrive `note.x`.
//!
//! Le note cifrate non sono nell'indice, quindi non compaiono nelle tabelle.
use std::collections::{BTreeSet, HashSet};
use std::path::Path;

use regex::Regex;
use serde::Serialize;
use serde_json::{Map, Value};
use serde_yaml_ng::Value as Yaml;
use tauri::State;
use walkdir::WalkDir;

use crate::crypto::{CryptoState, KeySet};

use super::io::{read_file_keyed, write_file_keyed};
use super::{assert_within, frontmatter, index};

// ---- Filtri ----

enum Stmt {
    InFolder(String),
    HasTag(String),
    Cmp { key: String, equal: bool, lit: Value },
}

enum Filter {
    All(Vec<Filter>),
    Any(Vec<Filter>),
    NoneOf(Vec<Filter>),
    Stmt(Stmt),
}

/// Una nota come la vedono i filtri.
struct NoteRec {
    rel: String,
    props: Map<String, Value>,
    tags: HashSet<String>,
}

fn parse_stmt(s: &str) -> Result<Stmt, String> {
    let s = s.trim();
    let call = Regex::new(r#"^file\.(inFolder|hasTag)\(\s*(?:"([^"]*)"|'([^']*)')\s*\)$"#).unwrap();
    if let Some(c) = call.captures(s) {
        let arg = c.get(2).or(c.get(3)).map_or("", |m| m.as_str());
        return Ok(if &c[1] == "inFolder" {
            Stmt::InFolder(arg.trim_matches('/').to_string())
        } else {
            Stmt::HasTag(arg.trim_start_matches('#').to_lowercase())
        });
    }
    let cmp = Regex::new(
        r#"^(?:note\.)?([^\s=!()"']+)\s*(==|!=)\s*(?:"([^"]*)"|'([^']*)'|(true|false)|(-?\d+(?:\.\d+)?))$"#,
    )
    .unwrap();
    if let Some(c) = cmp.captures(s) {
        let key = c[1].to_string();
        if !key.starts_with("file.") && !key.starts_with("formula.") {
            let lit = if let Some(m) = c.get(3).or(c.get(4)) {
                Value::String(m.as_str().to_string())
            } else if let Some(m) = c.get(5) {
                Value::Bool(m.as_str() == "true")
            } else {
                serde_json::from_str(&c[6]).map_err(|e| e.to_string())?
            };
            return Ok(Stmt::Cmp { key, equal: &c[2] == "==", lit });
        }
    }
    // ponytail: solo inFolder, hasTag e confronti ==/!=. Il linguaggio completo
    // di Obsidian (funzioni, formule) è fuori; meglio dirlo che ignorarlo.
    Err(format!("Filtro non supportato: {s}"))
}

fn parse_filter(y: &Yaml) -> Result<Filter, String> {
    match y {
        Yaml::String(s) => parse_stmt(s).map(Filter::Stmt),
        Yaml::Mapping(m) if m.len() == 1 => {
            let (k, v) = m.iter().next().unwrap();
            let Yaml::Sequence(items) = v else {
                return Err("Filtro non valido: and/or/not vogliono una lista".into());
            };
            let items = items.iter().map(parse_filter).collect::<Result<Vec<_>, _>>()?;
            match k.as_str() {
                Some("and") => Ok(Filter::All(items)),
                Some("or") => Ok(Filter::Any(items)),
                Some("not") => Ok(Filter::NoneOf(items)),
                _ => Err("Filtro non valido: atteso and, or o not".into()),
            }
        }
        _ => Err("Filtro non valido".into()),
    }
}

impl Filter {
    fn eval(&self, n: &NoteRec) -> bool {
        match self {
            Filter::All(v) => v.iter().all(|f| f.eval(n)),
            Filter::Any(v) => v.iter().any(|f| f.eval(n)),
            Filter::NoneOf(v) => !v.iter().any(|f| f.eval(n)),
            Filter::Stmt(Stmt::InFolder(f)) => f.is_empty() || n.rel.starts_with(&format!("{f}/")),
            Filter::Stmt(Stmt::HasTag(t)) => {
                n.tags.iter().any(|x| x == t || x.starts_with(&format!("{t}/")))
            }
            Filter::Stmt(Stmt::Cmp { key, equal, lit }) => {
                let same = n.props.get(key).is_some_and(|v| match (v, lit) {
                    (Value::Number(a), Value::Number(b)) => a.as_f64() == b.as_f64(),
                    (a, b) => a == b,
                });
                same == *equal
            }
        }
    }

    /// La cartella sorgente, se i filtri ne dichiarano una: dove va una riga nuova.
    fn folder(&self) -> Option<String> {
        match self {
            Filter::Stmt(Stmt::InFolder(f)) => Some(f.clone()),
            Filter::All(v) => v.iter().find_map(Filter::folder),
            _ => None,
        }
    }
}

// ---- Definizione del database ----

struct PropDef {
    key: String,
    ty: String,
    options: Vec<String>,
    label: Option<String>,
}

struct Def {
    filter: Option<Filter>,
    view_filter: Option<Filter>,
    props: Vec<PropDef>,
    order: Vec<String>,
    sort: Option<(String, bool)>,
    name: String,
}

/// `note.x` e `x` sono la stessa proprietà; il nome della colonna del titolo
/// ha due grafie in Obsidian.
fn norm(key: &str) -> String {
    match key {
        "file.basename" | "file.name" => "file.name".into(),
        _ => key.strip_prefix("note.").unwrap_or(key).to_string(),
    }
}

fn norm_type(t: &str) -> &'static str {
    match t {
        "number" => "number",
        "date" | "datetime" => "date",
        "checkbox" => "checkbox",
        "select" => "select",
        "multi_select" | "multi-select" | "multiselect" | "multitext" | "list" | "tags" => "multi_select",
        "relation" => "relation",
        _ => "text",
    }
}

fn scalar_text(y: &Yaml) -> Option<String> {
    match y {
        Yaml::String(s) => Some(s.clone()),
        Yaml::Number(n) => Some(n.to_string()),
        Yaml::Bool(b) => Some(b.to_string()),
        _ => None,
    }
}

fn parse_def(text: &str, name: &str) -> Result<Def, String> {
    let y: Yaml = serde_yaml_ng::from_str(text).map_err(|e| format!("File .base non valido: {e}"))?;
    let empty = serde_yaml_ng::Mapping::new();
    let top = match &y {
        Yaml::Mapping(m) => m,
        Yaml::Null => &empty,
        _ => return Err("File .base non valido: ci si aspetta una mappa".into()),
    };
    let filter = top.get("filters").map(parse_filter).transpose()?;

    let mut props = Vec::new();
    if let Some(Yaml::Mapping(m)) = top.get("properties") {
        for (k, v) in m {
            let Some(k) = k.as_str() else { continue };
            let key = norm(k);
            if key.starts_with("file.") || key.starts_with("formula.") {
                continue;
            }
            let options = match v.get("options") {
                Some(Yaml::Sequence(s)) => s.iter().filter_map(scalar_text).collect(),
                _ => vec![],
            };
            props.push(PropDef {
                key,
                ty: norm_type(v.get("type").and_then(Yaml::as_str).unwrap_or("")).to_string(),
                options,
                label: v.get("displayName").and_then(Yaml::as_str).map(String::from),
            });
        }
    }

    let view = top.get("views").and_then(Yaml::as_sequence).and_then(|s| s.first());
    let order = match view.and_then(|v| v.get("order")) {
        Some(Yaml::Sequence(s)) => s.iter().filter_map(Yaml::as_str).map(norm).collect(),
        _ => vec![],
    };
    let sort = view
        .and_then(|v| v.get("sort"))
        .and_then(Yaml::as_sequence)
        .and_then(|s| s.first())
        .and_then(|s| {
            let key = norm(s.get("property")?.as_str()?);
            let desc = s.get("direction").and_then(Yaml::as_str).is_some_and(|d| d.eq_ignore_ascii_case("desc"));
            Some((key, desc))
        });
    let view_filter = view.and_then(|v| v.get("filters")).map(parse_filter).transpose()?;
    let name = view
        .and_then(|v| v.get("name"))
        .and_then(Yaml::as_str)
        .map_or_else(|| name.to_string(), String::from);

    Ok(Def { filter, view_filter, props, order, sort, name })
}

// ---- Risultato ----

#[derive(Serialize)]
pub struct BaseColumn {
    pub key: String,
    pub label: String,
    #[serde(rename = "type")]
    pub ty: String,
    pub options: Vec<String>,
    /// Il tipo è dichiarato nel `.base`: solo allora la cella si può modificare
    /// (scrivere un valore dedotto potrebbe cambiare il tipo di una proprietà).
    pub declared: bool,
}

#[derive(Serialize)]
pub struct BaseRow {
    pub path: String,
    pub name: String,
    pub folder: String,
    pub values: Map<String, Value>,
}

#[derive(Serialize)]
pub struct BaseSort {
    pub key: String,
    pub desc: bool,
}

#[derive(Serialize)]
pub struct BaseResult {
    pub name: String,
    pub columns: Vec<BaseColumn>,
    pub rows: Vec<BaseRow>,
    pub sort: Option<BaseSort>,
    /// Dove creare una riga nuova (cartella relativa al vault), se il `.base` la dichiara.
    pub new_folder: Option<String>,
}

fn file_column(key: &str) -> BaseColumn {
    BaseColumn {
        key: key.into(),
        label: if key == "file.name" { "Nome" } else { "Cartella" }.into(),
        ty: "text".into(),
        options: vec![],
        declared: false,
    }
}

fn frontmatter_tags(props: &Map<String, Value>) -> Vec<String> {
    let norm = |s: &str| s.trim().trim_start_matches('#').to_lowercase();
    match props.get("tags") {
        Some(Value::Array(a)) => a.iter().filter_map(Value::as_str).map(norm).collect(),
        Some(Value::String(s)) => s.split([',', ' ']).map(norm).filter(|t| !t.is_empty()).collect(),
        _ => vec![],
    }
}

pub fn query_base_keyed(root: &str, base_path: Option<&str>, keys: &KeySet) -> Result<BaseResult, String> {
    let def = match base_path {
        Some(p) => {
            let stem = Path::new(p).file_stem().and_then(|s| s.to_str()).unwrap_or("Base");
            parse_def(&read_file_keyed(p, keys)?, stem)?
        }
        None => Def {
            filter: None,
            view_filter: None,
            props: vec![],
            order: vec![],
            sort: None,
            name: "Tutte le note".into(),
        },
    };
    // ponytail: senza indice (cartella in sola lettura) le tabelle non ci sono;
    // si potrebbe ricadere sulla lettura dei file come per la ricerca.
    let notes = index::notes_with_props(root)
        .ok_or("Indice non disponibile: la cartella del vault è in sola lettura?")?;

    let mut rows = Vec::new();
    let mut discovered = BTreeSet::new();
    for n in notes {
        let rel = Path::new(&n.path).strip_prefix(root).unwrap_or(Path::new(&n.path));
        let rel_s = rel.to_string_lossy().to_string();
        let mut tags: HashSet<String> = n.tags.iter().map(|t| t.to_lowercase()).collect();
        tags.extend(frontmatter_tags(&n.props));
        let rec = NoteRec { rel: rel_s.clone(), props: n.props, tags };
        let ok = def.filter.as_ref().is_none_or(|f| f.eval(&rec))
            && def.view_filter.as_ref().is_none_or(|f| f.eval(&rec));
        if !ok {
            continue;
        }
        discovered.extend(rec.props.keys().cloned());
        rows.push((n.path, rel_s, rec.props));
    }

    // Colonne: l'ordine della vista; altrimenti titolo + proprietà dichiarate;
    // senza `.base`, titolo + cartella + tutto quello che si trova.
    let keys_in_order: Vec<String> = if !def.order.is_empty() {
        def.order.iter().filter(|k| !k.starts_with("file.") || *k == "file.name" || *k == "file.folder").cloned().collect()
    } else if base_path.is_some() {
        std::iter::once("file.name".to_string()).chain(def.props.iter().map(|p| p.key.clone())).collect()
    } else {
        ["file.name".to_string(), "file.folder".to_string()].into_iter().chain(discovered).collect()
    };
    let columns: Vec<BaseColumn> = keys_in_order
        .iter()
        .filter(|k| !k.starts_with("formula."))
        .map(|k| {
            if k.starts_with("file.") {
                return file_column(k);
            }
            match def.props.iter().find(|p| &p.key == k) {
                Some(p) => BaseColumn {
                    key: k.clone(),
                    label: p.label.clone().unwrap_or_else(|| k.clone()),
                    ty: p.ty.clone(),
                    options: p.options.clone(),
                    declared: true,
                },
                None => BaseColumn { key: k.clone(), label: k.clone(), ty: "text".into(), options: vec![], declared: false },
            }
        })
        .collect();

    let rows = rows
        .into_iter()
        .map(|(path, rel, props)| {
            let p = Path::new(&rel);
            BaseRow {
                name: p.file_stem().and_then(|s| s.to_str()).unwrap_or("").to_string(),
                folder: p
                    .parent()
                    .map(|d| d.to_string_lossy().to_string())
                    .filter(|d| !d.is_empty())
                    .unwrap_or_else(|| "/".into()),
                values: columns
                    .iter()
                    .filter(|c| !c.key.starts_with("file."))
                    .filter_map(|c| props.get(&c.key).map(|v| (c.key.clone(), v.clone())))
                    .collect(),
                path,
            }
        })
        .collect();

    let new_folder = def.filter.as_ref().and_then(Filter::folder).or_else(|| def.view_filter.as_ref().and_then(Filter::folder));
    Ok(BaseResult {
        name: def.name,
        columns,
        rows,
        sort: def.sort.map(|(key, desc)| BaseSort { key, desc }),
        new_folder,
    })
}

// ---- Comandi ----

/// I file `.base` del vault, per il selettore del pannello Base.
#[tauri::command]
pub fn list_bases(root: String) -> Result<Vec<String>, String> {
    let mut out: Vec<String> = WalkDir::new(&root)
        .into_iter()
        .filter_map(|e| e.ok())
        .filter(|e| e.file_type().is_file())
        .map(|e| e.into_path())
        .filter(|p| {
            p.extension().and_then(|e| e.to_str()) == Some("base")
                && !p.components().any(|c| c.as_os_str().to_string_lossy().starts_with('.'))
        })
        .map(|p| p.to_string_lossy().to_string())
        .collect();
    out.sort();
    Ok(out)
}

/// Le righe e le colonne di un database. Senza `base_path`: tutte le note,
/// con le proprietà che hanno (la vista Base com'era prima dei `.base`).
#[tauri::command]
pub fn query_base(
    root: String,
    base_path: Option<String>,
    state: State<'_, CryptoState>,
) -> Result<BaseResult, String> {
    if let Some(p) = &base_path {
        assert_within(Path::new(&root), Path::new(p))?;
    }
    query_base_keyed(&root, base_path.as_deref(), &state.keys())
}

/// Scrive una proprietà nel frontmatter della nota (cella modificata in tabella).
#[tauri::command]
pub fn set_property(
    root: String,
    path: String,
    key: String,
    value: Value,
    state: State<'_, CryptoState>,
) -> Result<(), String> {
    set_property_keyed(&root, &path, &key, &value, &state.keys())
}

pub fn set_property_keyed(root: &str, path: &str, key: &str, value: &Value, keys: &KeySet) -> Result<(), String> {
    assert_within(Path::new(root), Path::new(path))?;
    if Path::new(path).extension().and_then(|e| e.to_str()) != Some("md") {
        return Err("Le proprietà si scrivono solo nelle note Markdown".into());
    }
    let text = read_file_keyed(path, keys)?;
    let new = frontmatter::set(&text, key, value)?;
    if new != text {
        // write_file_keyed rispetta lo stato del file: una nota cifrata resta cifrata.
        write_file_keyed(path, &new, keys)?;
    }
    Ok(())
}

/// Salva l'ordinamento della prima vista nel `.base` (`sort` come lo scrive Obsidian).
#[tauri::command]
pub fn save_base_sort(
    root: String,
    base_path: String,
    key: Option<String>,
    desc: bool,
    state: State<'_, CryptoState>,
) -> Result<(), String> {
    assert_within(Path::new(&root), Path::new(&base_path))?;
    save_base_sort_keyed(&base_path, key.as_deref(), desc, &state.keys())
}

pub fn save_base_sort_keyed(base_path: &str, key: Option<&str>, desc: bool, keys: &KeySet) -> Result<(), String> {
    let text = read_file_keyed(base_path, keys)?;
    let mut y: Yaml = serde_yaml_ng::from_str(&text).map_err(|e| format!("File .base non valido: {e}"))?;
    let view = y
        .get_mut("views")
        .and_then(Yaml::as_sequence_mut)
        .and_then(|s| s.first_mut())
        .and_then(Yaml::as_mapping_mut)
        .ok_or("Il .base non ha nessuna vista")?;
    match key {
        None => {
            view.remove("sort");
        }
        Some(k) => {
            let property = match k {
                "file.name" => "file.basename".to_string(),
                _ if k.starts_with("file.") => k.to_string(),
                _ => format!("note.{k}"),
            };
            let entry: Yaml = serde_yaml_ng::from_str(&format!(
                "[{{property: {property}, direction: {}}}]",
                if desc { "DESC" } else { "ASC" }
            ))
            .map_err(|e| e.to_string())?;
            view.insert("sort".into(), entry);
        }
    }
    // ponytail: riserializzare perde i commenti del .base. Obsidian riscrive il
    // file comunque quando lo si cambia dalla sua interfaccia.
    let out = serde_yaml_ng::to_string(&y).map_err(|e| e.to_string())?;
    write_file_keyed(base_path, &out, keys)
}
