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
use std::sync::OnceLock;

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
    Cmp {
        key: String,
        equal: bool,
        lit: Value,
    },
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
    static CALL: OnceLock<Regex> = OnceLock::new();
    static CMP: OnceLock<Regex> = OnceLock::new();
    let call = CALL.get_or_init(|| {
        Regex::new(r#"^file\.(inFolder|hasTag)\(\s*(?:"([^"]*)"|'([^']*)')\s*\)$"#).unwrap()
    });
    if let Some(c) = call.captures(s) {
        let arg = c.get(2).or(c.get(3)).map_or("", |m| m.as_str());
        return Ok(if &c[1] == "inFolder" {
            Stmt::InFolder(arg.trim_matches('/').to_string())
        } else {
            Stmt::HasTag(arg.trim_start_matches('#').to_lowercase())
        });
    }
    let cmp = CMP.get_or_init(|| {
        Regex::new(
            r#"^(?:note\.)?([^\s=!()"']+)\s*(==|!=)\s*(?:"([^"]*)"|'([^']*)'|(true|false)|(-?\d+(?:\.\d+)?))$"#,
        )
        .unwrap()
    });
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
            return Ok(Stmt::Cmp {
                key,
                equal: &c[2] == "==",
                lit,
            });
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
            let items = items
                .iter()
                .map(parse_filter)
                .collect::<Result<Vec<_>, _>>()?;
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
            Filter::Stmt(Stmt::HasTag(t)) => n
                .tags
                .iter()
                .any(|x| x == t || x.starts_with(&format!("{t}/"))),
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

/// Un'opzione di select, multi-select o status. Nel `.base` può essere una
/// semplice stringa o un oggetto con colore (e gruppo, per lo status).
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct BaseOption {
    pub name: String,
    pub color: Option<String>,
    /// Solo status: `todo`, `in_progress` o `complete`.
    pub group: Option<String>,
}

struct PropDef {
    key: String,
    ty: String,
    options: Vec<BaseOption>,
    label: Option<String>,
}

struct ViewDef {
    name: String,
    ty: String,
    filter: Option<Filter>,
    order: Vec<String>,
    sort: Option<(String, bool)>,
    group_by: Option<String>,
    sub_group_by: Option<String>,
}

struct Def {
    filter: Option<Filter>,
    props: Vec<PropDef>,
    views: Vec<ViewDef>,
}

/// `note.x` e `x` sono la stessa proprietà; il nome della colonna del titolo
/// ha due grafie in Obsidian.
fn norm(key: &str) -> String {
    match key {
        "file.basename" | "file.name" => "file.name".into(),
        _ => key.strip_prefix("note.").unwrap_or(key).to_string(),
    }
}

/// Come si scrive una proprietà nel `.base`: `note.x`, come fa Obsidian.
fn prop_ref(key: &str) -> String {
    match key {
        "file.name" => "file.basename".into(),
        k if k.starts_with("file.") => k.into(),
        k => format!("note.{k}"),
    }
}

fn norm_type(t: &str) -> &'static str {
    match t {
        "number" => "number",
        "date" | "datetime" => "date",
        "checkbox" => "checkbox",
        "select" => "select",
        "status" => "status",
        "multi_select" | "multi-select" | "multiselect" | "multitext" | "list" | "tags" => {
            "multi_select"
        }
        "relation" => "relation",
        _ => "text",
    }
}

fn norm_group(g: &str) -> Option<String> {
    match g.to_lowercase().replace('-', "_").as_str() {
        "todo" | "to_do" => Some("todo".into()),
        "in_progress" | "doing" => Some("in_progress".into()),
        "complete" | "completed" | "done" => Some("complete".into()),
        _ => None,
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

fn parse_options(y: Option<&Yaml>) -> Vec<BaseOption> {
    let Some(Yaml::Sequence(items)) = y else {
        return vec![];
    };
    let mut seen = HashSet::new();
    items
        .iter()
        .filter_map(|o| match o {
            Yaml::Mapping(_) => Some(BaseOption {
                name: o.get("name").and_then(scalar_text)?,
                color: o.get("color").and_then(Yaml::as_str).map(String::from),
                group: o.get("group").and_then(Yaml::as_str).and_then(norm_group),
            }),
            _ => scalar_text(o).map(|name| BaseOption {
                name,
                color: None,
                group: None,
            }),
        })
        // Un nome ripetuto conta una volta (vale il primo): le colonne di una
        // board e le chiavi dei menu si identificano per nome.
        .filter(|o| seen.insert(o.name.clone()))
        .collect()
}

fn parse_view(v: &Yaml, fallback: &str) -> Result<ViewDef, String> {
    let prop_of = |k: &str| {
        v.get(k)
            .and_then(|g| g.get("property"))
            .and_then(Yaml::as_str)
            .map(norm)
    };
    Ok(ViewDef {
        name: v
            .get("name")
            .and_then(Yaml::as_str)
            .map_or_else(|| fallback.to_string(), String::from),
        ty: v
            .get("type")
            .and_then(Yaml::as_str)
            .unwrap_or("table")
            .to_string(),
        filter: v.get("filters").map(parse_filter).transpose()?,
        order: match v.get("order") {
            Some(Yaml::Sequence(s)) => s.iter().filter_map(Yaml::as_str).map(norm).collect(),
            _ => vec![],
        },
        sort: v
            .get("sort")
            .and_then(Yaml::as_sequence)
            .and_then(|s| s.first())
            .and_then(|s| {
                let key = norm(s.get("property")?.as_str()?);
                let desc = s
                    .get("direction")
                    .and_then(Yaml::as_str)
                    .is_some_and(|d| d.eq_ignore_ascii_case("desc"));
                Some((key, desc))
            }),
        group_by: prop_of("groupBy"),
        sub_group_by: prop_of("subGroupBy"),
    })
}

fn parse_def(text: &str, name: &str) -> Result<Def, String> {
    let y: Yaml =
        serde_yaml_ng::from_str(text).map_err(|e| format!("File .base non valido: {e}"))?;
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
            props.push(PropDef {
                key,
                ty: norm_type(v.get("type").and_then(Yaml::as_str).unwrap_or("")).to_string(),
                options: parse_options(v.get("options")),
                label: v
                    .get("displayName")
                    .and_then(Yaml::as_str)
                    .map(String::from),
            });
        }
    }

    let views = match top.get("views") {
        Some(Yaml::Sequence(s)) => s
            .iter()
            .map(|v| parse_view(v, name))
            .collect::<Result<Vec<_>, _>>()?,
        _ => vec![],
    };
    Ok(Def {
        filter,
        props,
        views,
    })
}

// ---- Risultato ----

#[derive(Serialize)]
pub struct BaseColumn {
    pub key: String,
    pub label: String,
    #[serde(rename = "type")]
    pub ty: String,
    pub options: Vec<BaseOption>,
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
pub struct BaseViewInfo {
    pub name: String,
    #[serde(rename = "type")]
    pub ty: String,
}

/// Una proprietà dichiarata che si può usare per colonne e corsie di una board.
#[derive(Serialize)]
pub struct BaseGroupable {
    pub key: String,
    pub label: String,
}

#[derive(Serialize)]
pub struct BaseResult {
    pub name: String,
    /// Tutte le viste del `.base`, per le schede.
    pub views: Vec<BaseViewInfo>,
    /// Indice della vista mostrata.
    pub view: usize,
    #[serde(rename = "viewType")]
    pub view_type: String,
    pub columns: Vec<BaseColumn>,
    pub rows: Vec<BaseRow>,
    pub sort: Option<BaseSort>,
    /// Dove creare una riga nuova (cartella relativa al vault), se il `.base` la dichiara.
    pub new_folder: Option<String>,
    /// Board: proprietà delle colonne e delle corsie.
    #[serde(rename = "groupBy")]
    pub group_by: Option<String>,
    #[serde(rename = "subGroupBy")]
    pub sub_group_by: Option<String>,
    /// Le proprietà select e status dichiarate nel `.base`.
    pub groupable: Vec<BaseGroupable>,
    /// Qualcosa nella vista non si può mostrare (es. board senza proprietà valida).
    pub notice: Option<String>,
}

fn file_column(key: &str) -> BaseColumn {
    BaseColumn {
        key: key.into(),
        label: if key == "file.name" {
            "Nome"
        } else {
            "Cartella"
        }
        .into(),
        ty: "text".into(),
        options: vec![],
        declared: false,
    }
}

fn frontmatter_tags(props: &Map<String, Value>) -> Vec<String> {
    let norm = |s: &str| s.trim().trim_start_matches('#').to_lowercase();
    match props.get("tags") {
        Some(Value::Array(a)) => a.iter().filter_map(Value::as_str).map(norm).collect(),
        Some(Value::String(s)) => s
            .split([',', ' '])
            .map(norm)
            .filter(|t| !t.is_empty())
            .collect(),
        _ => vec![],
    }
}

/// La prima vista: la scorciatoia dei test.
#[cfg(test)]
pub fn query_base_keyed(
    root: &str,
    base_path: Option<&str>,
    keys: &KeySet,
) -> Result<BaseResult, String> {
    query_base_view_keyed(root, base_path, 0, keys)
}

pub fn query_base_view_keyed(
    root: &str,
    base_path: Option<&str>,
    view: usize,
    keys: &KeySet,
) -> Result<BaseResult, String> {
    let blank = |name: &str| ViewDef {
        name: name.to_string(),
        ty: "table".into(),
        filter: None,
        order: vec![],
        sort: None,
        group_by: None,
        sub_group_by: None,
    };
    let (def, base_name) = match base_path {
        Some(p) => {
            let stem = Path::new(p)
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("Base")
                .to_string();
            (parse_def(&read_file_keyed(p, keys)?, &stem)?, stem)
        }
        None => (
            Def {
                filter: None,
                props: vec![],
                views: vec![],
            },
            "Tutte le note".to_string(),
        ),
    };
    let views = if def.views.is_empty() {
        vec![blank(&base_name)]
    } else {
        def.views
    };
    let view_index = view.min(views.len() - 1);
    let vdef = &views[view_index];
    let is_board = vdef.ty == "board";

    // ponytail: senza indice (cartella in sola lettura) le tabelle non ci sono;
    // si potrebbe ricadere sulla lettura dei file come per la ricerca.
    let notes = index::notes_with_props(root)
        .ok_or("Indice non disponibile: la cartella del vault è in sola lettura?")?;

    let mut rows = Vec::new();
    let mut discovered = BTreeSet::new();
    for n in notes {
        let rel = Path::new(&n.path)
            .strip_prefix(root)
            .unwrap_or(Path::new(&n.path));
        let rel_s = rel.to_string_lossy().to_string();
        let mut tags: HashSet<String> = n.tags.iter().map(|t| t.to_lowercase()).collect();
        tags.extend(frontmatter_tags(&n.props));
        let rec = NoteRec {
            rel: rel_s.clone(),
            props: n.props,
            tags,
        };
        let ok = def.filter.as_ref().is_none_or(|f| f.eval(&rec))
            && vdef.filter.as_ref().is_none_or(|f| f.eval(&rec));
        if !ok {
            continue;
        }
        discovered.extend(rec.props.keys().cloned());
        rows.push((n.path, rel_s, rec.props));
    }

    // Colonne: l'ordine della vista; altrimenti titolo + proprietà dichiarate;
    // senza `.base`, titolo + cartella + tutto quello che si trova.
    let mut keys_in_order: Vec<String> = if !vdef.order.is_empty() {
        vdef.order
            .iter()
            .filter(|k| !k.starts_with("file.") || *k == "file.name" || *k == "file.folder")
            .cloned()
            .collect()
    } else if base_path.is_some() {
        std::iter::once("file.name".to_string())
            .chain(def.props.iter().map(|p| p.key.clone()))
            .collect()
    } else {
        ["file.name".to_string(), "file.folder".to_string()]
            .into_iter()
            .chain(discovered)
            .collect()
    };
    // La board raggruppa per proprietà che possono non essere tra le carte.
    if is_board {
        for k in [&vdef.group_by, &vdef.sub_group_by].into_iter().flatten() {
            if !keys_in_order.contains(k) {
                keys_in_order.push(k.clone());
            }
        }
    }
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
                None => BaseColumn {
                    key: k.clone(),
                    label: k.clone(),
                    ty: "text".into(),
                    options: vec![],
                    declared: false,
                },
            }
        })
        .collect();

    let notice = if is_board {
        let bad = |k: &Option<String>| match k {
            None => false,
            Some(k) => !columns.iter().any(|c| {
                &c.key == k && c.declared && ["select", "status"].contains(&c.ty.as_str())
            }),
        };
        if vdef.group_by.is_none() {
            Some("La board non ha una proprietà di raggruppamento (groupBy).".to_string())
        } else if bad(&vdef.group_by) || bad(&vdef.sub_group_by) {
            Some("Le colonne e le corsie della board devono essere proprietà select o status dichiarate nel .base.".to_string())
        } else {
            None
        }
    } else {
        None
    };

    let rows = rows
        .into_iter()
        .map(|(path, rel, props)| {
            let p = Path::new(&rel);
            BaseRow {
                name: p
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .unwrap_or("")
                    .to_string(),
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

    let new_folder = def
        .filter
        .as_ref()
        .and_then(Filter::folder)
        .or_else(|| vdef.filter.as_ref().and_then(Filter::folder));
    Ok(BaseResult {
        name: vdef.name.clone(),
        views: views
            .iter()
            .map(|v| BaseViewInfo {
                name: v.name.clone(),
                ty: v.ty.clone(),
            })
            .collect(),
        view: view_index,
        view_type: vdef.ty.clone(),
        columns,
        rows,
        sort: vdef.sort.clone().map(|(key, desc)| BaseSort { key, desc }),
        new_folder,
        group_by: vdef.group_by.clone(),
        sub_group_by: vdef.sub_group_by.clone(),
        groupable: def
            .props
            .iter()
            .filter(|p| p.ty == "select" || p.ty == "status")
            .map(|p| BaseGroupable {
                key: p.key.clone(),
                label: p.label.clone().unwrap_or_else(|| p.key.clone()),
            })
            .collect(),
        notice,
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
                && !p
                    .components()
                    .any(|c| c.as_os_str().to_string_lossy().starts_with('.'))
        })
        .map(|p| p.to_string_lossy().to_string())
        .collect();
    out.sort();
    Ok(out)
}

/// Le righe e le colonne di una vista di un database. Senza `base_path`: tutte
/// le note, con le proprietà che hanno (la vista Base com'era prima dei `.base`).
///
/// `async`: legge l'indice, e la prima volta lo costruisce; un comando sincrono
/// gira sul thread dell'interfaccia e la finestra si bloccherebbe.
#[tauri::command(async)]
pub fn query_base(
    root: String,
    base_path: Option<String>,
    view: Option<usize>,
    state: State<'_, CryptoState>,
) -> Result<BaseResult, String> {
    if let Some(p) = &base_path {
        assert_within(Path::new(&root), Path::new(p))?;
    }
    query_base_view_keyed(
        &root,
        base_path.as_deref(),
        view.unwrap_or(0),
        &state.keys(),
    )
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

pub fn set_property_keyed(
    root: &str,
    path: &str,
    key: &str,
    value: &Value,
    keys: &KeySet,
) -> Result<(), String> {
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

// ---- Modifiche al file .base ----
//
// ponytail: riserializzare il YAML perde i commenti del .base. Obsidian
// riscrive il file comunque quando lo si cambia dalla sua interfaccia.

fn ymap(pairs: Vec<(&str, Yaml)>) -> Yaml {
    let mut m = serde_yaml_ng::Mapping::new();
    for (k, v) in pairs {
        m.insert(k.into(), v);
    }
    Yaml::Mapping(m)
}

fn load_base_yaml(base_path: &str, keys: &KeySet) -> Result<Yaml, String> {
    let text = read_file_keyed(base_path, keys)?;
    let y: Yaml =
        serde_yaml_ng::from_str(&text).map_err(|e| format!("File .base non valido: {e}"))?;
    Ok(if y.is_null() {
        Yaml::Mapping(Default::default())
    } else {
        y
    })
}

fn save_base_yaml(base_path: &str, y: &Yaml, keys: &KeySet) -> Result<(), String> {
    write_file_keyed(
        base_path,
        &serde_yaml_ng::to_string(y).map_err(|e| e.to_string())?,
        keys,
    )
}

fn views_of(y: &mut Yaml) -> Result<&mut Vec<Yaml>, String> {
    y.as_mapping_mut()
        .ok_or("File .base non valido: ci si aspetta una mappa")?
        .entry("views".into())
        .or_insert_with(|| Yaml::Sequence(vec![]))
        .as_sequence_mut()
        .ok_or_else(|| "Il campo views del .base non è una lista".to_string())
}

fn view_mut(y: &mut Yaml, view: usize) -> Result<&mut serde_yaml_ng::Mapping, String> {
    views_of(y)?
        .get_mut(view)
        .and_then(Yaml::as_mapping_mut)
        .ok_or_else(|| "Il .base non ha questa vista".to_string())
}

/// Salva l'ordinamento di una vista nel `.base` (`sort` come lo scrive Obsidian).
#[tauri::command]
pub fn save_base_sort(
    root: String,
    base_path: String,
    view: usize,
    key: Option<String>,
    desc: bool,
    state: State<'_, CryptoState>,
) -> Result<(), String> {
    assert_within(Path::new(&root), Path::new(&base_path))?;
    save_base_sort_keyed(&base_path, view, key.as_deref(), desc, &state.keys())
}

pub fn save_base_sort_keyed(
    base_path: &str,
    view: usize,
    key: Option<&str>,
    desc: bool,
    keys: &KeySet,
) -> Result<(), String> {
    let mut y = load_base_yaml(base_path, keys)?;
    let v = view_mut(&mut y, view)?;
    match key {
        None => {
            v.remove("sort");
        }
        Some(k) => {
            let entry = ymap(vec![
                ("property", prop_ref(k).into()),
                ("direction", if desc { "DESC" } else { "ASC" }.into()),
            ]);
            v.insert("sort".into(), Yaml::Sequence(vec![entry]));
        }
    }
    save_base_yaml(base_path, &y, keys)
}

/// Aggiunge una vista (tabella o board) in coda al `.base`; restituisce il suo indice.
#[tauri::command]
pub fn add_base_view(
    root: String,
    base_path: String,
    name: String,
    kind: String,
    state: State<'_, CryptoState>,
) -> Result<usize, String> {
    assert_within(Path::new(&root), Path::new(&base_path))?;
    add_base_view_keyed(&base_path, &name, &kind, &state.keys())
}

pub fn add_base_view_keyed(
    base_path: &str,
    name: &str,
    kind: &str,
    keys: &KeySet,
) -> Result<usize, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("La vista ha bisogno di un nome".into());
    }
    if kind != "table" && kind != "board" {
        return Err(format!("Tipo di vista non supportato: {kind}"));
    }
    let text = read_file_keyed(base_path, keys)?;
    let def = parse_def(&text, "")?;
    let mut y = load_base_yaml(base_path, keys)?;

    let mut order: Vec<Yaml> = vec!["file.name".into()];
    order.extend(def.props.iter().map(|p| Yaml::from(prop_ref(&p.key))));
    let mut fields = vec![("type", Yaml::from(kind)), ("name", Yaml::from(name))];
    if kind == "board" {
        let group = def
            .props
            .iter()
            .find(|p| p.ty == "status")
            .or_else(|| def.props.iter().find(|p| p.ty == "select"))
            .ok_or("Per una board serve una proprietà select o status dichiarata nel .base")?;
        // La proprietà di raggruppamento non si ripete tra le carte.
        order.retain(|o| o.as_str() != Some(&prop_ref(&group.key)));
        fields.push((
            "groupBy",
            ymap(vec![
                ("property", prop_ref(&group.key).into()),
                ("direction", "ASC".into()),
            ]),
        ));
    }
    fields.push(("order", Yaml::Sequence(order)));
    let views = views_of(&mut y)?;
    views.push(ymap(fields));
    let index = views.len() - 1;
    save_base_yaml(base_path, &y, keys)?;
    Ok(index)
}

/// Imposta le colonne (`group`) e le corsie (`sub`) di una board.
#[tauri::command]
pub fn save_base_group(
    root: String,
    base_path: String,
    view: usize,
    group: Option<String>,
    sub: Option<String>,
    state: State<'_, CryptoState>,
) -> Result<(), String> {
    assert_within(Path::new(&root), Path::new(&base_path))?;
    save_base_group_keyed(
        &base_path,
        view,
        group.as_deref(),
        sub.as_deref(),
        &state.keys(),
    )
}

pub fn save_base_group_keyed(
    base_path: &str,
    view: usize,
    group: Option<&str>,
    sub: Option<&str>,
    keys: &KeySet,
) -> Result<(), String> {
    let mut y = load_base_yaml(base_path, keys)?;
    let v = view_mut(&mut y, view)?;
    for (field, value) in [("groupBy", group), ("subGroupBy", sub)] {
        match value {
            None => {
                v.remove(field);
            }
            Some(k) => {
                v.insert(
                    field.into(),
                    ymap(vec![
                        ("property", prop_ref(k).into()),
                        ("direction", "ASC".into()),
                    ]),
                );
            }
        }
    }
    save_base_yaml(base_path, &y, keys)
}

/// Aggiunge un'opzione a una proprietà select, multi-select o status del `.base`.
#[tauri::command]
pub fn add_base_option(
    root: String,
    base_path: String,
    key: String,
    name: String,
    state: State<'_, CryptoState>,
) -> Result<(), String> {
    assert_within(Path::new(&root), Path::new(&base_path))?;
    add_base_option_keyed(&base_path, &key, &name, &state.keys())
}

pub fn add_base_option_keyed(
    base_path: &str,
    key: &str,
    name: &str,
    keys: &KeySet,
) -> Result<(), String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("L'opzione ha bisogno di un nome".into());
    }
    let mut y = load_base_yaml(base_path, keys)?;
    let def = y
        .get_mut("properties")
        .and_then(Yaml::as_mapping_mut)
        .and_then(|m| {
            m.iter_mut()
                .find(|(k, _)| k.as_str().map(norm).as_deref() == Some(key))
        })
        .map(|(_, v)| v)
        .ok_or_else(|| format!("La proprietà «{key}» non è dichiarata nel .base"))?;
    let ty = norm_type(def.get("type").and_then(Yaml::as_str).unwrap_or(""));
    if !["select", "multi_select", "status"].contains(&ty) {
        return Err(format!(
            "«{key}» non ha opzioni: non è select, multi-select o status"
        ));
    }
    let options = def
        .as_mapping_mut()
        .ok_or("Dichiarazione della proprietà non valida")?
        .entry("options".into())
        .or_insert_with(|| Yaml::Sequence(vec![]))
        .as_sequence_mut()
        .ok_or("Il campo options non è una lista")?;
    if options.iter().any(|o| match o {
        Yaml::Mapping(_) => o.get("name").and_then(scalar_text).as_deref() == Some(name),
        _ => scalar_text(o).as_deref() == Some(name),
    }) {
        return Ok(());
    }
    options.push(Yaml::String(name.to_string()));
    save_base_yaml(base_path, &y, keys)
}
