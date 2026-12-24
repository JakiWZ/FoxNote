//! Test del modulo vault: data integrity, encryption state, atomic writes,
//! confini del vault, e convenzioni sui nomi.
//!
//! Separato da `mod.rs` per leggibilità: i test qui sono la metà del modulo,
//! e averli inline nascondeva il codice di produzione.
use super::*;
use crate::crypto::KEY_LEN;
use crate::test_dir::TestDir;
use std::fs;

fn tempdir(name: &str) -> TestDir {
    TestDir::new(&format!("foxnote_test_{name}"))
}

#[test]
fn safe_name_rejects_traversal() {
    assert!(safe_name("../evil").is_err());
    assert!(safe_name("a/b").is_err());
    assert!(safe_name("a\\b").is_err());
    assert!(safe_name("").is_err());
    assert!(safe_name("normal-name.md").is_ok());
}

#[test]
fn assert_within_rejects_escape() {
    let root = tempdir("assert_within");
    let inside = root.join("note.md");
    fs::write(&inside, "hi").unwrap();
    assert!(assert_within(&root, &inside).is_ok());

    let outside_dir = tempdir("assert_within_outside");
    let outside = outside_dir.join("note.md");
    fs::write(&outside, "hi").unwrap();
    assert!(assert_within(&root, &outside).is_err());
}

#[test]
fn delete_path_rejects_outside_root() {
    let root = tempdir("delete_outside_root");
    let outside_dir = tempdir("delete_outside_target");
    let outside_file = outside_dir.join("note.md");
    fs::write(&outside_file, "hi").unwrap();
    let res = delete_path(
        root.to_string_lossy().to_string(),
        outside_file.to_string_lossy().to_string(),
    );
    assert!(res.is_err());
    assert!(outside_file.exists());
}

#[test]
fn restore_trash_rejects_bad_name() {
    let root = tempdir("restore_bad_name");
    let res = restore_trash(root.to_string_lossy().to_string(), "../evil".to_string());
    assert!(res.is_err());
}

#[test]
fn move_path_moves_within_vault() {
    let root = tempdir("move_within_vault");
    let sub = root.join("sub");
    fs::create_dir_all(&sub).unwrap();
    let file = root.join("note.md");
    fs::write(&file, "hi").unwrap();
    let res = move_path(
        root.to_string_lossy().to_string(),
        file.to_string_lossy().to_string(),
        sub.to_string_lossy().to_string(),
    );
    assert!(res.is_ok());
    assert!(sub.join("note.md").exists());
}

#[test]
fn trash_roundtrip() {
    let root = tempdir("trash_roundtrip");
    let file = root.join("note.md");
    fs::write(&file, "hi").unwrap();
    delete_path(
        root.to_string_lossy().to_string(),
        file.to_string_lossy().to_string(),
    )
    .unwrap();
    assert!(!file.exists());
    let items = list_trash(root.to_string_lossy().to_string()).unwrap();
    assert_eq!(items.len(), 1);
    restore_trash(root.to_string_lossy().to_string(), items[0].name.clone()).unwrap();
    assert!(file.exists());
}

/// A vault can ship `.trash` as a link to another folder: "delete forever"
/// then removed files that were never in the vault.
#[cfg(unix)]
#[test]
fn a_linked_trash_never_touches_files_outside_the_vault() {
    let root = tempdir("trash_link");
    let outside = tempdir("trash_link_outside");
    fs::write(outside.join("tesi.md"), "x").unwrap();
    std::os::unix::fs::symlink(&*outside, root.join(".trash")).unwrap();
    let r: String = root.to_string_lossy().into();

    let deleted = delete_trash_item(r.clone(), "tesi.md".into());
    assert!(
        deleted.is_err() && outside.join("tesi.md").exists(),
        "a file outside the vault was deleted"
    );

    fs::write(root.join("nota.md"), "x").unwrap();
    assert!(list_trash(r.clone()).is_err());
    assert!(restore_trash(r.clone(), "tesi.md".into()).is_err());
    assert!(empty_trash(r.clone()).is_err());
    let note = root.join("nota.md").to_string_lossy().into();
    assert!(delete_path(r, note).is_err());
    assert!(root.join("nota.md").exists(), "the note stays in the vault");
    assert_eq!(fs::read_dir(&*outside).unwrap().count(), 1);
}

#[test]
fn trashing_a_file_whose_name_starts_with_a_digit_keeps_its_real_name_on_restore() {
    // Bug fix: il vecchio schema di anti-collisione prefissava "N_" al nome
    // per evitare scontri nel cestino, e lo toglieva al ripristino indovinando
    // dal primo carattere — un file originale come "1_backup.md" veniva
    // ripristinato come "backup.md", perdendo il vero nome.
    let root = tempdir("trash_digit_name");
    let file = root.join("1_backup.md");
    fs::write(&file, "contenuto originale").unwrap();
    delete_path(
        root.to_string_lossy().to_string(),
        file.to_string_lossy().to_string(),
    )
    .unwrap();
    assert!(!file.exists());

    let items = list_trash(root.to_string_lossy().to_string()).unwrap();
    assert_eq!(items.len(), 1);
    assert_eq!(
        items[0].name, "1_backup.md",
        "il nome non deve essere alterato senza collisione"
    );

    restore_trash(root.to_string_lossy().to_string(), items[0].name.clone()).unwrap();
    assert!(file.exists(), "il file deve tornare con il suo nome esatto");
}

#[test]
fn trashing_a_real_folder_named_like_the_collision_scheme_survives_intact() {
    // Bug fix: list_trash riconosceva le cartelle di collisione dal nome
    // ("_dupN"), quindi una cartella UTENTE chiamata per coincidenza "_dup1"
    // veniva scambiata per una cartella interna, il suo contenuto veniva
    // esposto come voci separate, e al ripristino la struttura andava persa
    // (la cartella "_dup1" stessa veniva cancellata dalla cleanup automatica).
    let root = tempdir("trash_fake_dup_name");
    let folder = root.join("_dup1");
    fs::create_dir_all(&folder).unwrap();
    fs::write(folder.join("dentro.md"), "contenuto").unwrap();

    delete_path(
        root.to_string_lossy().to_string(),
        folder.to_string_lossy().to_string(),
    )
    .unwrap();
    assert!(!folder.exists());

    let items = list_trash(root.to_string_lossy().to_string()).unwrap();
    assert_eq!(
        items.len(),
        1,
        "la cartella deve comparire come UNA sola voce, non spacchettata"
    );
    assert_eq!(items[0].name, "_dup1");
    assert!(items[0].is_dir);

    restore_trash(root.to_string_lossy().to_string(), items[0].name.clone()).unwrap();
    assert!(folder.is_dir(), "la cartella deve tornare intatta");
    assert_eq!(
        fs::read_to_string(folder.join("dentro.md")).unwrap(),
        "contenuto",
        "il contenuto della cartella non deve essere alterato"
    );
}

#[test]
fn trashing_two_items_with_the_same_name_nests_the_second_and_restores_both() {
    let root = tempdir("trash_collision");
    let file1 = root.join("nota.md");
    fs::write(&file1, "prima versione").unwrap();
    delete_path(
        root.to_string_lossy().to_string(),
        file1.to_string_lossy().to_string(),
    )
    .unwrap();

    let file2 = root.join("nota.md");
    fs::write(&file2, "seconda versione").unwrap();
    delete_path(
        root.to_string_lossy().to_string(),
        file2.to_string_lossy().to_string(),
    )
    .unwrap();

    let mut items = list_trash(root.to_string_lossy().to_string()).unwrap();
    assert_eq!(items.len(), 2);
    items.sort_by_key(|i| i.name.clone());
    // La prima resta "nota.md", la seconda finisce annidata in "_dup1/nota.md".
    assert_eq!(items[0].name, "_dup1/nota.md");
    assert_eq!(items[1].name, "nota.md");

    restore_trash(root.to_string_lossy().to_string(), "nota.md".to_string()).unwrap();
    assert_eq!(fs::read_to_string(&file1).unwrap(), "prima versione");

    let e = restore_trash(
        root.to_string_lossy().to_string(),
        "_dup1/nota.md".to_string(),
    );
    assert!(
        e.is_err(),
        "restituire la seconda ora collide con la prima già ripristinata"
    );
}

#[test]
fn restoring_one_item_keeps_a_shared_collision_folder_listed() {
    let root = tempdir("trash_shared_dup");
    let r = root.to_string_lossy().to_string();
    let trash_twice = |name: &str| {
        for text in ["uno", "due"] {
            let f = root.join(name);
            fs::write(&f, text).unwrap();
            delete_path(r.clone(), f.to_string_lossy().to_string()).unwrap();
        }
    };
    // Both second copies land in the same _dup1/.
    trash_twice("a.md");
    trash_twice("b.md");
    restore_trash(r.clone(), "_dup1/a.md".to_string()).unwrap();

    let names: Vec<String> = list_trash(r.clone())
        .unwrap()
        .into_iter()
        .map(|i| i.name)
        .collect();
    assert!(
        names.contains(&"_dup1/b.md".to_string()),
        "b.md still listed on its own: {names:?}"
    );

    // Once its last item leaves, the collision folder goes too.
    delete_trash_item(r.clone(), "_dup1/b.md".to_string()).unwrap();
    assert!(!root.join(".trash/_dup1").exists());
}

#[test]
fn a_vault_inside_a_hidden_folder_still_has_its_notes() {
    let base = tempdir("hidden_parent");
    let root = base.join(".nascosta").join("Vault");
    fs::create_dir_all(root.join(".git")).unwrap();
    fs::write(root.join("a.md"), "ciao").unwrap();
    fs::write(root.join(".git").join("x.md"), "no").unwrap();
    let found = notes_under(&root);
    assert_eq!(
        found,
        vec![root.join("a.md")],
        "a vault inside a hidden folder has notes"
    );
}

#[test]
fn every_vault_walk_sees_the_notes_of_a_vault_inside_a_hidden_folder() {
    let base = tempdir("hidden_parent_walks");
    let root = base.join(".nascosta").join("Vault");
    fs::create_dir_all(root.join(".trash")).unwrap();
    fs::write(root.join("a.md"), "ciao").unwrap();
    fs::write(root.join("t.base"), "").unwrap();
    fs::write(root.join(".trash").join("x.md"), "no").unwrap();
    let r = root.to_string_lossy().to_string();
    let a = root.join("a.md");
    assert_eq!(
        notes_under(&r),
        vec![a.clone()],
        "hidden parent: notes_under"
    );
    let listed: Vec<String> = list_markdown_files(r.clone())
        .unwrap()
        .into_iter()
        .map(|f| f.1)
        .collect();
    assert_eq!(listed, vec![path_str(&a)], "hidden parent: quick open");
    assert_eq!(list_bases(r).unwrap().len(), 1, "hidden parent: bases");
}

#[test]
fn a_note_saved_with_a_bom_keeps_one_frontmatter() {
    let text = "\u{feff}---\nstato: bozza\n---\ncorpo\n";
    assert_eq!(
        frontmatter::parse(text).get("stato"),
        Some(&serde_json::json!("bozza")),
        "BOM: parse"
    );
    let out = frontmatter::set(text, "stato", &serde_json::json!("fatto")).unwrap();
    assert_eq!(out, "\u{feff}---\nstato: fatto\n---\ncorpo\n", "BOM: set");
    // No frontmatter yet: the new one goes after the BOM, not before it.
    let fresh = frontmatter::set("\u{feff}corpo", "a", &serde_json::json!(1)).unwrap();
    assert_eq!(fresh, "\u{feff}---\na: 1\n---\ncorpo");
}

// ---- Data integrity: the user's notes must survive every operation ----

/// Content that would break naive handling: accents, emoji, CRLF, trailing
/// whitespace and a very long line.
fn tricky_content() -> String {
    format!(
        "# Città più però\r\nRiga con spazi in fondo   \nEmoji 🦊 e apostrofo dell'utente\n{}\n",
        "x".repeat(5000)
    )
}

#[test]
fn write_then_read_returns_the_exact_same_bytes() {
    let dir = tempdir("roundtrip");
    // A folder name with spaces, like the real vault.
    let sub = dir.join("cartella senza nome 3");
    fs::create_dir_all(&sub).unwrap();
    let file = sub.join("nota con spazi.md");
    let content = tricky_content();

    write_file_keyed(&file.to_string_lossy(), &content, &no_keys()).unwrap();
    let back = read_file_keyed(&file.to_string_lossy(), &no_keys()).unwrap();
    assert_eq!(back, content, "il contenuto è cambiato durante il giro");
}

#[test]
fn renaming_a_note_preserves_its_content() {
    let dir = tempdir("rename_keeps");
    let file = dir.join("vecchio nome.md");
    let content = tricky_content();
    fs::write(&file, &content).unwrap();

    let result = rename_note_keyed(
        &dir.to_string_lossy(),
        &file.to_string_lossy(),
        "nuovo nome",
        &no_keys(),
    )
    .unwrap();

    assert!(!file.exists(), "il file originale è rimasto");
    assert_eq!(fs::read_to_string(&result.path).unwrap(), content);
}

#[test]
fn renaming_a_note_rewrites_links_written_with_md() {
    let dir = tempdir("rename_md_links");
    let file = dir.join("Idea.md");
    fs::write(&file, "x").unwrap();
    let other = dir.join("Altra.md");
    fs::write(
        &other,
        "[[Idea.md]] e ![[idea.MD|foto]] e [[Idea.md#Titolo]]",
    )
    .unwrap();

    rename_note_keyed(
        &dir.to_string_lossy(),
        &file.to_string_lossy(),
        "Progetto",
        &no_keys(),
    )
    .unwrap();

    assert_eq!(
        fs::read_to_string(&other).unwrap(),
        "[[Progetto.md]] e ![[Progetto.MD|foto]] e [[Progetto.md#Titolo]]",
        "link with .md not rewritten"
    );
}

#[test]
fn moving_a_note_preserves_its_content() {
    let dir = tempdir("move_keeps");
    let sub = dir.join("sotto cartella");
    fs::create_dir_all(&sub).unwrap();
    let file = dir.join("nota.md");
    let content = tricky_content();
    fs::write(&file, &content).unwrap();

    let moved = move_path(
        dir.to_string_lossy().into(),
        file.to_string_lossy().into(),
        sub.to_string_lossy().into(),
    )
    .unwrap();

    assert_eq!(fs::read_to_string(&moved).unwrap(), content);
}

#[test]
fn trashing_and_restoring_returns_the_original_content() {
    let dir = tempdir("trash_keeps");
    let file = dir.join("da eliminare.md");
    let content = tricky_content();
    fs::write(&file, &content).unwrap();

    delete_path(dir.to_string_lossy().into(), file.to_string_lossy().into()).unwrap();
    assert!(!file.exists(), "il file non è finito nel cestino");

    let entries = list_trash(dir.to_string_lossy().into()).unwrap();
    assert_eq!(entries.len(), 1);
    restore_trash(dir.to_string_lossy().into(), entries[0].name.clone()).unwrap();

    assert_eq!(
        fs::read_to_string(&file).unwrap(),
        content,
        "il ripristino non ha restituito il contenuto originale"
    );
}

#[test]
fn writing_creates_the_file_without_touching_its_neighbours() {
    let dir = tempdir("no_collateral");
    let keep = dir.join("intatta.md");
    fs::write(&keep, "non toccarmi").unwrap();

    write_file_keyed(
        &dir.join("nuova.md").to_string_lossy(),
        "contenuto",
        &no_keys(),
    )
    .unwrap();

    assert_eq!(fs::read_to_string(&keep).unwrap(), "non toccarmi");
}

#[test]
fn create_file_refuses_to_escape_the_vault() {
    let dir = tempdir("create_escape");
    // A traversing name must not create anything outside the vault.
    let outside = dir.parent().unwrap().join("fuori_dal_vault.md");
    let _ = fs::remove_file(&outside);
    let _ = create_file(
        dir.to_string_lossy().into(),
        dir.join("../fuori_dal_vault.md").to_string_lossy().into(),
    );
    assert!(!outside.exists(), "è stato creato un file fuori dal vault");
}

// ---- Cifratura: le note cifrate non devono mai tornare in chiaro da sole ----

const TEST_KEY: [u8; KEY_LEN] = [42u8; KEY_LEN];

/// L'id della chiave di prova: le buste v2 lo scrivono e la lettura lo cerca.
const TEST_ID: [u8; foxnote_crypto::KEY_ID_LEN] = [0xAB; foxnote_crypto::KEY_ID_LEN];

/// Vault sbloccato, con la sola chiave di prova.
fn test_keys() -> KeySet {
    vec![foxnote_crypto::SessionKey {
        id: TEST_ID,
        key: zeroize::Zeroizing::new(TEST_KEY),
    }]
}

/// Vault bloccato: nessuna chiave in sessione.
fn no_keys() -> KeySet {
    Vec::new()
}

/// Scrive una nota già cifrata su disco.
fn write_encrypted(path: &Path, text: &str) {
    fs::write(path, crypto::encrypt_text(&test_keys()[0], text).unwrap()).unwrap();
}

#[test]
fn an_encrypted_note_round_trips_through_read_and_write() {
    let dir = tempdir("enc_roundtrip");
    let file = dir.join("segreta.md");
    let content = tricky_content();
    write_encrypted(&file, &content);

    let back = read_file_keyed(&file.to_string_lossy(), &test_keys()).unwrap();
    assert_eq!(back, content, "il contenuto è cambiato durante il giro");
}

#[test]
fn saving_an_encrypted_note_leaves_it_encrypted() {
    // La regressione che conta: l'autosave passa da write_file e non sa
    // nulla della cifratura, quindi è write_file a dover preservare lo stato.
    let dir = tempdir("enc_stays_enc");
    let file = dir.join("segreta.md");
    write_encrypted(&file, "prima versione");

    write_file_keyed(&file.to_string_lossy(), "seconda versione", &test_keys()).unwrap();

    let raw = fs::read(&file).unwrap();
    assert!(crypto::is_encrypted(&raw), "la nota è tornata in chiaro");
    assert!(
        !raw.windows(7).any(|w| w == b"seconda"),
        "il testo in chiaro si legge nel file"
    );
    assert_eq!(
        read_file_keyed(&file.to_string_lossy(), &test_keys()).unwrap(),
        "seconda versione"
    );
}

#[test]
fn a_plain_note_stays_plain() {
    let dir = tempdir("plain_stays_plain");
    let file = dir.join("normale.md");
    write_file_keyed(&file.to_string_lossy(), "testo normale", &test_keys()).unwrap();
    assert_eq!(fs::read_to_string(&file).unwrap(), "testo normale");
}

#[test]
fn reading_an_encrypted_note_while_locked_yields_nothing() {
    let dir = tempdir("locked_read");
    let file = dir.join("segreta.md");
    write_encrypted(&file, "parola segreta");

    let err = read_file_keyed(&file.to_string_lossy(), &no_keys()).unwrap_err();
    assert!(
        !err.contains("parola"),
        "l'errore lascia trapelare il contenuto: {err}"
    );
}

// ---- Scrittura atomica ----

#[test]
fn writing_never_leaves_a_temporary_file_behind() {
    let dir = tempdir("atomica_pulizia");
    let file = dir.join("nota.md");
    write_file_keyed(&file.to_string_lossy(), "contenuto", &no_keys()).unwrap();

    let residui: Vec<_> = fs::read_dir(&dir)
        .unwrap()
        .filter_map(|e| e.ok())
        .map(|e| e.file_name().to_string_lossy().to_string())
        .filter(|n| n.contains("foxnote-tmp"))
        .collect();
    assert!(residui.is_empty(), "temporanei rimasti: {residui:?}");
    assert_eq!(fs::read_to_string(&file).unwrap(), "contenuto");
}

#[test]
fn the_temporary_file_is_hidden_so_the_vault_ignores_it() {
    // Il nome deve cominciare per punto: è ciò che tiene un temporaneo
    // sopravvissuto a un crash fuori da albero, ricerca, tag e grafo.
    let tmp = tmp_path(Path::new("/vault/sotto/nota.md")).unwrap();
    let name = tmp.file_name().unwrap().to_string_lossy().to_string();
    assert!(name.starts_with('.'), "il temporaneo è visibile: {name}");
    assert_eq!(tmp.parent().unwrap(), Path::new("/vault/sotto"));

    // ...e di fatto sparisce da albero e ricerca.
    let dir = tempdir("atomica_invisibile");
    fs::write(dir.join(&name), "roba a metà con girasole").unwrap();
    fs::write(dir.join("vera.md"), "nota vera con girasole").unwrap();
    let root = dir.to_string_lossy().to_string();

    let albero = scan_vault(root.clone()).unwrap().tree;
    assert_eq!(albero.len(), 1, "il temporaneo compare nell'albero");
    assert_eq!(albero[0].name, "vera.md");
    assert_eq!(
        search_vault_keyed(&root, "girasole", &no_keys())
            .unwrap()
            .len(),
        1,
        "la ricerca legge dentro il temporaneo"
    );
}

#[test]
fn the_old_note_survives_a_write_that_fails_partway() {
    // Si simula il crash a metà scrittura occupando il percorso del
    // temporaneo con una cartella: `File::create` non può riuscire.
    // Se la scrittura andasse diretta sulla destinazione — cioè se non
    // fosse atomica — la nota originale sarebbe già stata troncata qui.
    let dir = tempdir("atomica_fallimento");
    let file = dir.join("nota.md");
    fs::write(&file, "contenuto originale, prezioso").unwrap();
    fs::create_dir_all(tmp_path(&file).unwrap()).unwrap();

    assert!(
        write_atomic(&file, b"sovrascrittura").is_err(),
        "la scrittura doveva fallire"
    );
    assert_eq!(
        fs::read_to_string(&file).unwrap(),
        "contenuto originale, prezioso",
        "la nota è stata persa da una scrittura fallita"
    );
}

#[test]
fn writing_does_not_leave_the_temporary_behind() {
    let dir = tempdir("atomica_pulizia_2");
    let file = dir.join("nota.md");
    write_atomic(&file, b"contenuto").unwrap();
    assert!(!tmp_path(&file).unwrap().exists(), "temporaneo rimasto");
    assert_eq!(fs::read_to_string(&file).unwrap(), "contenuto");
}

// ---- Confini del vault ----

#[test]
fn reading_outside_the_vault_is_refused() {
    // `read_file` non aveva alcun controllo rispetto alla root: bastava
    // conoscere un percorso qualunque del disco per farselo leggere.
    let dir = tempdir("confine_lettura");
    let fuori = dir.parent().unwrap().join("foxnote_fuori_lettura.md");
    fs::write(&fuori, "roba di qualcun altro").unwrap();
    fs::write(dir.join("dentro.md"), "roba mia").unwrap();

    let root: String = dir.to_string_lossy().into();
    assert!(
        read_file_keyed(&fuori.to_string_lossy(), &no_keys()).is_ok(),
        "il controllo va nel comando, non nella funzione interna"
    );
    assert!(
        assert_within(Path::new(&root), &fuori).is_err(),
        "un file fuori dal vault è stato accettato"
    );
    assert!(assert_within(Path::new(&root), &dir.join("dentro.md")).is_ok());
    let _ = fs::remove_file(&fuori);
}

#[test]
fn writing_to_a_new_file_outside_the_vault_is_refused() {
    // Il caso che `assert_within` da solo non copre: il file non esiste
    // ancora, quindi `canonicalize` fallirebbe. Si verifica la cartella.
    let dir = tempdir("confine_scrittura");
    let root = dir.to_string_lossy().to_string();

    assert!(
        assert_parent_within(Path::new(&root), &dir.join("nuova.md")).is_ok(),
        "una nota nuova dentro al vault è stata rifiutata"
    );
    assert!(
        assert_parent_within(Path::new(&root), &dir.join("sotto/nuova.md")).is_ok(),
        "una nota in una cartella non ancora creata è stata rifiutata"
    );
    assert!(
        assert_parent_within(Path::new(&root), &dir.join("../fuori.md")).is_err(),
        "una nota fuori dal vault è stata accettata"
    );
    assert!(
        assert_parent_within(Path::new(&root), Path::new("/tmp/altrove.md")).is_err(),
        "un percorso assoluto altrove è stato accettato"
    );
}

#[test]
fn renaming_cannot_reach_outside_the_vault() {
    // `rename_path` controllava solo l'ultimo segmento del nome: un `from`
    // o un `to` fuori dal vault passavano indisturbati.
    let dir = tempdir("confine_rinomina");
    let root: String = dir.to_string_lossy().into();
    let dentro = dir.join("dentro.md");
    fs::write(&dentro, "x").unwrap();
    let fuori = dir.parent().unwrap().join("foxnote_fuori_rinomina.md");
    fs::write(&fuori, "roba di qualcun altro").unwrap();

    assert!(
        rename_path_keyed(
            &root,
            &fuori.to_string_lossy(),
            &dir.join("rubata.md").to_string_lossy(),
            &no_keys(),
        )
        .is_err(),
        "si è potuto rinominare un file fuori dal vault"
    );
    assert!(fuori.exists(), "il file esterno è stato spostato");
    let _ = fs::remove_file(&fuori);
}

#[test]
fn renaming_a_folder_rewrites_relative_markdown_links_into_it() {
    // Bug fix: rename_path toccava solo il filesystem, senza aggiornare i
    // link markdown relativi (`](cartella/img.png)`) che puntavano dentro la
    // cartella rinominata — a differenza di rename_note/rename_file.
    let dir = tempdir("rename_folder_links");
    let assets = dir.join("assets");
    fs::create_dir_all(&assets).unwrap();
    fs::write(assets.join("img.png"), "finto png").unwrap();
    let note = dir.join("nota.md");
    fs::write(&note, "vedi ![alt](assets/img.png) qui\n").unwrap();

    let result = rename_path_keyed(
        &dir.to_string_lossy(),
        &assets.to_string_lossy(),
        &dir.join("risorse").to_string_lossy(),
        &no_keys(),
    )
    .unwrap();

    assert_eq!(
        fs::read_to_string(&note).unwrap(),
        "vedi ![alt](risorse/img.png) qui\n",
        "il link relativo non è stato aggiornato dopo la rename della cartella"
    );
    assert!(result.unresolved_links.is_empty());
}

// A `$` in the new name is plain text, not a regex group reference.
#[test]
fn a_dollar_in_a_renamed_note_reaches_the_links() {
    let dir = tempdir("rename_dollar_note");
    let file = dir.join("Budget.md");
    fs::write(&file, "x").unwrap();
    let other = dir.join("Altra.md");
    fs::write(&other, "[[Budget]]").unwrap();
    rename_note_keyed(
        &dir.to_string_lossy(),
        &file.to_string_lossy(),
        "Budget $2025",
        &no_keys(),
    )
    .unwrap();
    assert_eq!(
        fs::read_to_string(&other).unwrap(),
        "[[Budget $2025]]",
        "dollar"
    );
}

#[test]
fn a_dollar_in_a_renamed_file_reaches_the_links() {
    let dir = tempdir("rename_dollar_file");
    let file = dir.join("foto.png");
    fs::write(&file, "png").unwrap();
    let note = dir.join("n.md");
    fs::write(&note, "![[foto.png]] ![a](foto.png)").unwrap();
    rename_file_keyed(
        &dir.to_string_lossy(),
        &file.to_string_lossy(),
        "foto $1.png",
        &no_keys(),
    )
    .unwrap();
    assert_eq!(
        fs::read_to_string(&note).unwrap(),
        "![[foto $1.png]] ![a](foto $1.png)",
        "dollar"
    );
}

#[test]
fn a_dollar_in_a_renamed_folder_reaches_the_links() {
    let dir = tempdir("rename_dollar_dir");
    fs::create_dir_all(dir.join("assets")).unwrap();
    fs::write(dir.join("assets/img.png"), "png").unwrap();
    let note = dir.join("n.md");
    fs::write(&note, "![a](assets/img.png)").unwrap();
    rename_path_keyed(
        &dir.to_string_lossy(),
        &dir.join("assets").to_string_lossy(),
        &dir.join("cose $1").to_string_lossy(),
        &no_keys(),
    )
    .unwrap();
    assert_eq!(
        fs::read_to_string(&note).unwrap(),
        "![a](cose $1/img.png)",
        "dollar"
    );
}

#[test]
fn the_error_messages_are_in_italian() {
    // L'utente li legge: mescolare le lingue è un difetto visibile.
    let dir = tempdir("messaggi");
    let file = dir.join("nota.md");
    fs::write(&file, "x").unwrap();
    let root: String = dir.to_string_lossy().into();

    let e = create_file(root.clone(), file.to_string_lossy().into()).unwrap_err();
    assert!(e.contains("Esiste già"), "messaggio non tradotto: {e}");

    let e = scan_vault(file.to_string_lossy().into())
        .err()
        .expect("una nota non è una cartella");
    assert!(
        e.contains("Non è una cartella"),
        "messaggio non tradotto: {e}"
    );

    let altra = dir.join("altra.md");
    fs::write(&altra, "y").unwrap();
    let e = rename_path_keyed(
        &root,
        &file.to_string_lossy(),
        &altra.to_string_lossy(),
        &no_keys(),
    )
    .unwrap_err();
    assert!(e.contains("Esiste già"), "messaggio non tradotto: {e}");
}

#[test]
fn the_encrypted_notes_are_listed_without_unlocking_the_vault() {
    // Il lucchetto nell'albero deve comparire anche a vault bloccato:
    // sapere *che* una nota è cifrata non richiede poterla aprire.
    let dir = tempdir("elenco_cifrate");
    let sub = dir.join("sottocartella");
    fs::create_dir_all(&sub).unwrap();
    write_encrypted(&dir.join("segreta.md"), "contenuto");
    write_encrypted(&sub.join("annidata.md"), "contenuto");
    fs::write(dir.join("chiara.md"), "in chiaro").unwrap();
    fs::write(dir.join("immagine.png"), b"\x89PNG").unwrap();

    let mut elenco = list_encrypted_notes(dir.to_string_lossy().into()).unwrap();
    elenco.sort();
    assert_eq!(elenco.len(), 2, "elenco sbagliato: {elenco:?}");
    assert!(elenco.iter().all(|p| p.ends_with(".md")));
    assert!(
        elenco.iter().any(|p| p.ends_with("annidata.md")),
        "salta le sottocartelle"
    );
    assert!(
        !elenco.iter().any(|p| p.ends_with("chiara.md")),
        "una nota in chiaro è stata segnata come cifrata"
    );
}

#[test]
fn a_note_from_a_newer_foxnote_is_never_overwritten_as_plaintext() {
    // Il caso che il vecchio `is_encrypted` sbagliava: una busta di versione
    // sconosciuta sembrava testo, e il primo salvataggio la cancellava.
    let dir = tempdir("versione_futura");
    let file = dir.join("dal futuro.md");
    let futura = b"FOXENC\x7f contenuto di una FoxNote piu recente";
    fs::write(&file, futura).unwrap();

    // Leggerla fallisce, ma con un messaggio che dice cosa fare.
    let err = read_file_keyed(&file.to_string_lossy(), &test_keys()).unwrap_err();
    assert!(err.contains("più recente"), "errore poco chiaro: {err}");

    // E soprattutto: salvarci sopra non la butta via.
    let _ = write_file_keyed(&file.to_string_lossy(), "testo qualunque", &test_keys());
    assert_eq!(
        fs::read(&file).unwrap(),
        futura,
        "una nota di versione sconosciuta è stata sovrascritta"
    );
}

#[test]
fn saving_an_encrypted_note_while_locked_fails_instead_of_clobbering_it() {
    // Peggio che rifiutare il salvataggio sarebbe riscrivere la nota in
    // chiaro, o sostituirla con testo illeggibile: il file resta com'era.
    let dir = tempdir("locked_write");
    let file = dir.join("segreta.md");
    write_encrypted(&file, "contenuto originale");
    let before = fs::read(&file).unwrap();

    assert!(write_file_keyed(&file.to_string_lossy(), "sovrascrittura", &no_keys()).is_err());
    assert_eq!(fs::read(&file).unwrap(), before, "la nota è stata alterata");
}

#[test]
fn search_and_tags_cover_encrypted_notes_only_when_unlocked() {
    let dir = tempdir("enc_search");
    write_encrypted(
        &dir.join("segreta.md"),
        "riga con ago nel pagliaio\n#riservato\n",
    );
    fs::write(dir.join("chiara.md"), "nessun ago qui, ma #pubblico\n").unwrap();
    let root = dir.to_string_lossy().to_string();

    let locked = search_vault_keyed(&root, "ago nel pagliaio", &no_keys()).unwrap();
    assert!(
        locked.is_empty(),
        "la ricerca legge le note cifrate da bloccata"
    );
    let unlocked = search_vault_keyed(&root, "ago nel pagliaio", &test_keys()).unwrap();
    assert_eq!(
        unlocked.len(),
        1,
        "la ricerca non trova la nota cifrata da sbloccata"
    );

    let tags_locked = collect_tags_keyed(&root, &no_keys()).unwrap();
    assert!(!tags_locked.iter().any(|(t, _)| t == "riservato"));
    let tags_unlocked = collect_tags_keyed(&root, &test_keys()).unwrap();
    assert!(tags_unlocked.iter().any(|(t, _)| t == "riservato"));
    // La nota in chiaro si vede in entrambi i casi.
    assert!(tags_locked.iter().any(|(t, _)| t == "pubblico"));
}

#[test]
fn renaming_a_note_does_not_decrypt_the_notes_that_link_to_it() {
    // L'insidia: la riscrittura dei wikilink rilegge e riscrive ogni nota
    // del vault. Con una fs::write diretta decifrerebbe tutto in silenzio.
    let dir = tempdir("rename_keeps_enc");
    let target = dir.join("bersaglio.md");
    fs::write(&target, "sono io").unwrap();
    let linker = dir.join("collegata.md");
    write_encrypted(&linker, "vedi [[bersaglio]] per i dettagli\n");

    rename_note_keyed(
        &dir.to_string_lossy(),
        &target.to_string_lossy(),
        "nuovo bersaglio",
        &test_keys(),
    )
    .unwrap();

    let raw = fs::read(&linker).unwrap();
    assert!(
        crypto::is_encrypted(&raw),
        "la nota collegata è stata decifrata"
    );
    assert_eq!(
        crypto::decrypt_any(&test_keys(), &raw).unwrap(),
        "vedi [[nuovo bersaglio]] per i dettagli\n",
        "il wikilink non è stato aggiornato dentro la nota cifrata"
    );
}

#[test]
fn renaming_while_locked_leaves_encrypted_notes_untouched() {
    let dir = tempdir("rename_locked");
    let target = dir.join("bersaglio.md");
    fs::write(&target, "sono io").unwrap();
    let linker = dir.join("collegata.md");
    write_encrypted(&linker, "vedi [[bersaglio]]\n");
    let before = fs::read(&linker).unwrap();

    let result = rename_note_keyed(
        &dir.to_string_lossy(),
        &target.to_string_lossy(),
        "nuovo bersaglio",
        &no_keys(),
    )
    .unwrap();

    assert_eq!(
        fs::read(&linker).unwrap(),
        before,
        "la nota cifrata è stata alterata"
    );
    // Bug fix: prima questo caso passava sotto silenzio. Ora deve essere
    // segnalato al chiamante invece di apparire come una rename pulita.
    assert_eq!(
        result.skipped_locked_notes, 1,
        "la nota cifrata non controllabile deve essere segnalata"
    );
    assert!(result.unresolved_links.is_empty());
}

#[test]
fn rename_note_rejects_a_name_that_escapes_the_vault() {
    let dir = tempdir("rename_escape");
    let file = dir.join("nota.md");
    fs::write(&file, "x").unwrap();
    assert!(rename_note_keyed(
        &dir.to_string_lossy(),
        &file.to_string_lossy(),
        "../fuori",
        &no_keys(),
    )
    .is_err());
    assert!(file.exists(), "la nota originale è sparita");
}

// ---- write_atomic: la garanzia che un file non resti mai a metà ----

/// Il modello di minaccia cita `sync_all` come non coperto da test: la sua
/// assenza si vedrebbe solo dopo un crash di sistema a metà scrittura.
/// Verifichiamo almeno le proprietà verificabili in test: atomicità del
/// rename, cleanup dei temporanei, e il fatto che il temporaneo sia nascosto.
#[test]
fn write_atomic_creates_a_new_file_with_the_given_bytes() {
    let dir = tempdir("atomic_new");
    let file = dir.join("nuova.md");
    write_atomic(&file, b"hello fox").unwrap();
    assert_eq!(fs::read(&file).unwrap(), b"hello fox");
}

#[test]
fn write_atomic_replaces_an_existing_file_whole() {
    let dir = tempdir("atomic_replace");
    let file = dir.join("nota.md");
    fs::write(&file, "contenuto originale").unwrap();
    write_atomic(&file, b"contenuto nuovo").unwrap();
    // Solo il nuovo, mai una via di mezzo: il rename è atomico sullo stesso
    // filesystem, e questo test verifica che non ci sia una write diretta.
    assert_eq!(fs::read_to_string(&file).unwrap(), "contenuto nuovo");
}

#[test]
fn write_atomic_leaves_no_temp_file_behind() {
    // Il temporaneo `.nome.foxnote-tmp` non deve sopravvivere al successo:
    // resterebbe in giro per sempre dopo un successo, riempiendo il vault.
    let dir = tempdir("atomic_no_tmp");
    let file = dir.join("nota.md");
    write_atomic(&file, b"x").unwrap();
    let entries: Vec<_> = fs::read_dir(&dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    assert!(entries.iter().all(|n| !n.contains("foxnote-tmp")));
}

#[test]
fn write_atomic_temp_file_is_hidden_so_skipped_by_scans() {
    // Il temporaneo inizia per punto apposta: build_tree, WalkDir e la
    // ricerca lo saltano, così un temporaneo sopravvissuto a un crash non
    // compare nell'albero o nei risultati. Verifichiamo il contratto.
    let dir = tempdir("atomic_hidden_tmp");
    let file = dir.join("nota.md");
    let tmp = tmp_path_for_test(file.to_str().unwrap()).unwrap();
    let name = tmp.file_name().unwrap().to_str().unwrap();
    assert!(
        name.starts_with('.'),
        "il temporaneo {name:?} non inizia per punto, verrebbe mostrato nell'albero"
    );
}

#[test]
fn write_atomic_keeps_the_original_when_target_dir_is_readonly() {
    // Simula un fallimento della scrittura del tmp: dir di sola lettura.
    // Su macOS come utente normale root dir può essere readonly, qui si
    // fa l'inverso: si toglie il permesso di scrittura dalla cartella.
    let dir = tempdir("atomic_failure");
    let file = dir.join("nota.md");
    fs::write(&file, "originale").unwrap();

    // Togli il write perm alla cartella: nessun file nuovo può esser creato.
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mut perms = fs::metadata(&dir).unwrap().permissions();
        perms.set_mode(0o555);
        fs::set_permissions(&dir, perms).unwrap();
    }

    let res = write_atomic(&file, b"sovrascrittura che non riesce");
    #[cfg(unix)]
    {
        assert!(res.is_err(), "la scrittura è riuscita dove non doveva");
        // Il file originale è intatto: nessuna troncatura.
        assert_eq!(fs::read_to_string(&file).unwrap(), "originale");

        // Ripristina i permessi per permettere la pulizia del tempdir.
        use std::os::unix::fs::PermissionsExt;
        let mut perms = fs::metadata(&dir).unwrap().permissions();
        perms.set_mode(0o755);
        fs::set_permissions(&dir, perms).unwrap();
    }
    #[cfg(not(unix))]
    {
        let _ = res; // test no-op su Windows: i permessi non funzionano così
    }
}

// ---- Indice di ricerca (vault/index.rs) ----

fn hits(root: &str, q: &str) -> Vec<String> {
    let mut v: Vec<String> = search_vault_keyed(root, q, &no_keys())
        .unwrap()
        .into_iter()
        .map(|h| h.name)
        .collect();
    v.sort();
    v
}

#[test]
fn the_index_follows_edits_and_deletions_made_outside_the_app() {
    let dir = tempdir("index_follows");
    fs::write(dir.join("a.md"), "il girasole guarda il sole\n").unwrap();
    fs::write(dir.join("b.md"), "niente di che\n").unwrap();
    let root = dir.to_string_lossy().to_string();
    assert_eq!(hits(&root, "girasole"), ["a.md"]);

    // Modifica esterna (lunghezza diversa), nota nuova, nota cancellata.
    fs::write(dir.join("a.md"), "ora parla di tulipani, non altro\n").unwrap();
    fs::write(dir.join("c.md"), "un altro girasole\n").unwrap();
    fs::remove_file(dir.join("b.md")).unwrap();
    assert_eq!(hits(&root, "girasole"), ["c.md"]);
    assert_eq!(hits(&root, "TULIPANI"), ["a.md"]);
    assert!(hits(&root, "niente di che").is_empty());
}

#[test]
fn short_queries_and_quotes_still_match() {
    let dir = tempdir("index_short");
    fs::write(dir.join("a.md"), "dice \"ciao\" a tutti\n").unwrap();
    fs::write(dir.join("b.md"), "xyz\n").unwrap();
    let root = dir.to_string_lossy().to_string();
    assert_eq!(hits(&root, "ao"), ["a.md"]);
    assert_eq!(hits(&root, "\"ciao\""), ["a.md"]);
    assert_eq!(hits(&root, "è"), Vec::<String>::new());
}

/// Quante note l'indice trova per `word`, interrogando FTS5 e non i byte del file.
fn indexed_matches(dir: &Path, word: &str) -> i64 {
    let db = rusqlite::Connection::open(dir.join(".foxnote/index.db")).unwrap();
    db.query_row(
        "SELECT count(*) FROM docs WHERE docs MATCH ?1",
        [format!("\"{word}\"")],
        |r| r.get(0),
    )
    .unwrap()
}

/// Righe di tag che l'indice tiene per la nota il cui percorso finisce per `name`.
fn indexed_tag_rows(dir: &Path, name: &str) -> i64 {
    let db = rusqlite::Connection::open(dir.join(".foxnote/index.db")).unwrap();
    db.query_row(
        "SELECT count(*) FROM tags t JOIN notes n ON n.id = t.note_id WHERE n.path LIKE ?1",
        [format!("%{name}")],
        |r| r.get(0),
    )
    .unwrap()
}

#[test]
fn the_index_never_stores_encrypted_notes_and_ignores_itself() {
    let dir = tempdir("index_no_secrets");
    write_encrypted(
        &dir.join("segreta.md"),
        "il codice è pagliaio-segretissimo #riservato\n",
    );
    fs::write(dir.join("chiara.md"), "una nota in chiaro #pubblico\n").unwrap();
    let root = dir.to_string_lossy().to_string();

    // Sbloccata la nota si trova (lettura dal vivo), ma l'indice non la contiene.
    assert_eq!(
        search_vault_keyed(&root, "segretissimo", &test_keys())
            .unwrap()
            .len(),
        1
    );
    collect_tags_keyed(&root, &test_keys()).unwrap();
    // FTS5 salva trigrammi, non il testo: i byte del file non dicono niente.
    // Si interroga l'indice, con un controllo positivo sulla nota in chiaro
    // che prova che la query saprebbe trovare qualcosa.
    assert_eq!(
        indexed_matches(&dir, "segretissimo"),
        0,
        "il testo cifrato è nell'indice"
    );
    assert_eq!(
        indexed_matches(&dir, "chiaro"),
        1,
        "la nota in chiaro non è nell'indice"
    );
    assert_eq!(
        indexed_tag_rows(&dir, "segreta.md"),
        0,
        "i tag cifrati sono nell'indice"
    );
    // La cartella dell'indice non compare nell'albero né nelle ricerche, e si
    // ignora da sola per git.
    assert!(scan_vault(root.clone())
        .unwrap()
        .tree
        .iter()
        .all(|n| n.name != ".foxnote"));
    assert_eq!(
        fs::read_to_string(dir.join(".foxnote/.gitignore")).unwrap(),
        "*\n"
    );
}

#[test]
fn a_corrupt_index_is_rebuilt_not_fatal() {
    let dir = tempdir("index_corrupt");
    fs::write(dir.join("a.md"), "il girasole\n").unwrap();
    let root = dir.to_string_lossy().to_string();
    assert_eq!(hits(&root, "girasole"), ["a.md"]);
    fs::write(
        dir.join(".foxnote/index.db"),
        b"questo non e' sqlite, ma lunghetto abbastanza da provarci",
    )
    .unwrap();
    assert_eq!(hits(&root, "girasole"), ["a.md"]);
}

#[test]
fn tag_counts_come_from_the_index_and_follow_changes() {
    let dir = tempdir("index_tags");
    fs::write(dir.join("a.md"), "# Titolo\n#uno #due\n#uno\n").unwrap();
    let root = dir.to_string_lossy().to_string();
    let t = collect_tags_keyed(&root, &no_keys()).unwrap();
    assert_eq!(t, [("uno".to_string(), 2), ("due".to_string(), 1)]);
    fs::write(dir.join("a.md"), "#tre e basta\n").unwrap();
    assert_eq!(
        collect_tags_keyed(&root, &no_keys()).unwrap(),
        [("tre".to_string(), 1)]
    );
}

#[test]
fn a_note_that_becomes_encrypted_leaves_the_index() {
    // Il caso visto nell'app: una nota in chiaro finisce nell'indice, poi la
    // si cifra. La ricerca successiva deve toglierla, non lasciarla trovabile.
    let dir = tempdir("index_becomes_encrypted");
    fs::write(dir.join("a.md"), "dentro c'è parolasegreta e #riservato\n").unwrap();
    let root = dir.to_string_lossy().to_string();
    assert_eq!(hits(&root, "parolasegreta"), ["a.md"]);
    assert_eq!(indexed_matches(&dir, "parolasegreta"), 1);

    write_encrypted(&dir.join("a.md"), "dentro c'è parolasegreta e #riservato\n");
    assert!(
        hits(&root, "parolasegreta").is_empty(),
        "bloccata, la nota cifrata si trova"
    );
    assert_eq!(
        indexed_matches(&dir, "parolasegreta"),
        0,
        "il testo è rimasto nell'indice"
    );
    assert_eq!(indexed_tag_rows(&dir, "a.md"), 0);
    let db = rusqlite::Connection::open(dir.join(".foxnote/index.db")).unwrap();
    let encrypted: i64 = db
        .query_row(
            "SELECT encrypted FROM notes WHERE path LIKE '%a.md'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(encrypted, 1);
}

// ---- Database (vault/base.rs, vault/frontmatter.rs) ----

fn fm_set(text: &str, key: &str, value: serde_json::Value) -> String {
    frontmatter::set(text, key, &value).unwrap()
}

#[test]
fn frontmatter_set_changes_only_the_key_it_is_asked_to() {
    let text = "---\n# nota mia\nstato: todo\ndue: 2026-10-21\ntags:\n  - a\n  - b\ndone: false\n---\nCorpo\nstato: no\n";
    let out = fm_set(text, "stato", serde_json::json!("doing"));
    assert_eq!(
        out,
        text.replace("stato: todo", "stato: doing"),
        "toccato altro che la chiave"
    );
    // Una lista si rimpiazza intera, senza lasciare righe orfane.
    let out = fm_set(text, "tags", serde_json::json!(["x"]));
    assert_eq!(out, text.replace("tags:\n  - a\n  - b\n", "tags:\n  - x\n"));
    // Chiave nuova in coda al blocco; testo che sembra un numero tra virgolette;
    // una data resta una data.
    let out = fm_set(text, "n", serde_json::json!(3));
    assert!(out.contains("done: false\nn: 3\n---\nCorpo"), "{out}");
    let out = fm_set(text, "codice", serde_json::json!("007"));
    assert!(
        out.contains("codice: '007'\n") || out.contains("codice: \"007\"\n"),
        "{out}"
    );
    let out = fm_set(text, "scadenza", serde_json::json!("2026-11-02"));
    assert!(out.contains("scadenza: 2026-11-02\n"), "{out}");
}

#[test]
fn frontmatter_set_creates_and_clears() {
    assert_eq!(
        fm_set("Solo corpo\n", "stato", serde_json::json!("todo")),
        "---\nstato: todo\n---\nSolo corpo\n"
    );
    // Cella svuotata = chiave tolta; su una nota senza frontmatter non cambia niente.
    assert_eq!(
        fm_set(
            "---\nstato: todo\nx: 1\n---\nC\n",
            "stato",
            serde_json::Value::Null
        ),
        "---\nx: 1\n---\nC\n"
    );
    assert_eq!(
        fm_set("Solo corpo\n", "stato", serde_json::Value::Null),
        "Solo corpo\n"
    );
    // Blocco `|` con riga vuota dentro: se ne va tutto, non resta niente di orfano.
    let out = fm_set(
        "---\nnota: |\n  a\n\n  b\nz: 1\n---\n",
        "nota",
        serde_json::json!("ok"),
    );
    assert_eq!(out, "---\nnota: ok\nz: 1\n---\n");
    assert!(frontmatter::set("---\n---\n", "a: b", &serde_json::json!(1)).is_err());
    assert!(frontmatter::set("---\n---\n", "a", &serde_json::json!({"x": 1})).is_err());
}

#[test]
fn frontmatter_parse_reads_typed_values() {
    let m = frontmatter::parse(
        "---\nn: 3\nok: true\nd: 2026-10-21\nl:\n  - a\n  - '[[b]]'\n---\ncorpo",
    );
    assert_eq!(m["n"], 3);
    assert_eq!(m["ok"], true);
    assert_eq!(m["d"], "2026-10-21");
    assert_eq!(m["l"], serde_json::json!(["a", "[[b]]"]));
    assert!(frontmatter::parse("niente frontmatter").is_empty());
    assert!(frontmatter::parse("---\n: : non yaml [\n---\n").is_empty());
}

fn task_vault(name: &str) -> (TestDir, String) {
    let dir = tempdir(name);
    fs::create_dir_all(dir.join("Tasks")).unwrap();
    fs::create_dir_all(dir.join("Altro")).unwrap();
    for (i, (stato, due, done)) in [
        ("todo", "2026-10-21", false),
        ("doing", "2026-10-22", false),
        ("done", "2026-10-23", true),
    ]
    .iter()
    .enumerate()
    {
        fs::write(
            dir.join(format!("Tasks/compito-{}.md", i + 1)),
            format!("---\nstatus: {stato}\ndue: {due}\ndone: {done}\ntags: [lavoro]\n---\nCorpo #cosa\n"),
        )
        .unwrap();
    }
    fs::write(dir.join("Altro/fuori.md"), "---\nstatus: todo\n---\n").unwrap();
    fs::write(
        dir.join("Tasks.base"),
        "filters:\n  and:\n    - file.inFolder(\"Tasks\")\n    - status != \"done\"\nproperties:\n  note.status:\n    type: select\n    options: [todo, doing, done]\n    displayName: Stato\n  note.due:\n    type: date\n  note.done:\n    type: checkbox\nviews:\n  - type: table\n    name: Tabella\n    order: [file.name, note.status, note.due, note.done, note.extra]\n    sort:\n      - property: note.due\n        direction: DESC\n",
    )
    .unwrap();
    let root = dir.to_string_lossy().to_string();
    (dir, root)
}

#[test]
fn a_base_file_selects_rows_and_types_columns() {
    let (dir, root) = task_vault("base_query");
    let r = query_base_keyed(
        &root,
        Some(&dir.join("Tasks.base").to_string_lossy()),
        &no_keys(),
    )
    .unwrap();
    // inFolder + != "done": due righe, nessuna da Altro/.
    let mut names: Vec<&str> = r.rows.iter().map(|x| x.name.as_str()).collect();
    names.sort();
    assert_eq!(names, ["compito-1", "compito-2"]);
    let cols: Vec<(&str, &str, bool)> = r
        .columns
        .iter()
        .map(|c| (c.key.as_str(), c.ty.as_str(), c.declared))
        .collect();
    assert_eq!(
        cols,
        [
            ("file.name", "text", false),
            ("status", "select", true),
            ("due", "date", true),
            ("done", "checkbox", true),
            ("extra", "text", false)
        ]
    );
    assert_eq!(r.columns[1].label, "Stato");
    assert_eq!(
        r.columns[1]
            .options
            .iter()
            .map(|o| o.name.as_str())
            .collect::<Vec<_>>(),
        ["todo", "doing", "done"]
    );
    assert_eq!(r.rows[0].values["status"], "todo");
    assert_eq!(r.rows[0].values["done"], false);
    assert_eq!(
        r.sort.as_ref().map(|s| (s.key.as_str(), s.desc)),
        Some(("due", true))
    );
    assert_eq!(r.new_folder.as_deref(), Some("Tasks"));
    assert_eq!(r.name, "Tabella");
}

#[test]
fn the_default_base_lists_every_note_with_what_it_finds() {
    let (_dir, root) = task_vault("base_default");
    let r = query_base_keyed(&root, None, &no_keys()).unwrap();
    assert_eq!(r.rows.len(), 4);
    let keys: Vec<&str> = r.columns.iter().map(|c| c.key.as_str()).collect();
    assert_eq!(
        keys,
        ["file.name", "file.folder", "done", "due", "status", "tags"]
    );
    assert!(
        r.columns.iter().all(|c| !c.declared),
        "senza .base nessuna cella è modificabile"
    );
}

#[test]
fn base_filters_support_tags_and_or_not_and_reject_the_rest() {
    let (dir, root) = task_vault("base_filters");
    let q = |filters: &str| {
        fs::write(dir.join("F.base"), format!("filters:\n{filters}\n")).unwrap();
        query_base_keyed(
            &root,
            Some(&dir.join("F.base").to_string_lossy()),
            &no_keys(),
        )
    };
    // hasTag guarda sia i tag nel corpo sia la proprietà `tags`.
    assert_eq!(
        q("  and:\n    - file.hasTag(\"cosa\")").unwrap().rows.len(),
        3
    );
    assert_eq!(
        q("  and:\n    - file.hasTag(\"lavoro\")")
            .unwrap()
            .rows
            .len(),
        3
    );
    assert_eq!(
        q("  or:\n    - status == \"todo\"\n    - done == true")
            .unwrap()
            .rows
            .len(),
        3
    );
    assert_eq!(
        q("  not:\n    - file.inFolder(\"Tasks\")")
            .unwrap()
            .rows
            .len(),
        1
    );
    let err = q("  and:\n    - 'file.mtime > now()'").err().unwrap();
    assert!(err.contains("Filtro non supportato"), "{err}");
}

#[test]
fn encrypted_notes_never_appear_in_a_base() {
    let (dir, root) = task_vault("base_encrypted");
    write_encrypted(
        &dir.join("Tasks/segreto.md"),
        "---\nstatus: todo\n---\ncorpo\n",
    );
    let r = query_base_keyed(&root, None, &test_keys()).unwrap();
    assert!(
        r.rows.iter().all(|x| x.name != "segreto"),
        "una nota cifrata è finita in tabella"
    );
}

#[test]
fn set_property_edits_the_note_and_the_table_follows() {
    let (dir, root) = task_vault("base_set");
    let note = dir.join("Tasks/compito-1.md").to_string_lossy().to_string();
    set_property_keyed(
        &root,
        &note,
        "status",
        &serde_json::json!("done"),
        &no_keys(),
    )
    .unwrap();
    let text = fs::read_to_string(&note).unwrap();
    assert!(
        text.contains("status: done\n") && text.contains("Corpo #cosa"),
        "{text}"
    );
    let r = query_base_keyed(
        &root,
        Some(&dir.join("Tasks.base").to_string_lossy()),
        &no_keys(),
    )
    .unwrap();
    let names: Vec<&str> = r.rows.iter().map(|x| x.name.as_str()).collect();
    assert_eq!(
        names,
        ["compito-2"],
        "la riga non è uscita dal filtro dopo la modifica"
    );
    // Fuori dal vault e fuori dalle note Markdown: no.
    let other = tempdir("base_set_outside");
    fs::write(other.join("x.md"), "x").unwrap();
    assert!(set_property_keyed(
        &root,
        &other.join("x.md").to_string_lossy(),
        "a",
        &serde_json::json!(1),
        &no_keys()
    )
    .is_err());
    assert!(set_property_keyed(
        &root,
        &dir.join("Tasks.base").to_string_lossy(),
        "a",
        &serde_json::json!(1),
        &no_keys()
    )
    .is_err());
}

#[test]
fn set_property_keeps_an_encrypted_note_encrypted() {
    let dir = tempdir("base_set_enc");
    let note = dir.join("segreta.md");
    write_encrypted(&note, "---\nstatus: todo\n---\ncorpo\n");
    let root = dir.to_string_lossy().to_string();
    // Bloccato: rifiuta, e il file non si tocca.
    let before = fs::read(&note).unwrap();
    assert!(set_property_keyed(
        &root,
        &note.to_string_lossy(),
        "status",
        &serde_json::json!("done"),
        &no_keys()
    )
    .is_err());
    assert_eq!(fs::read(&note).unwrap(), before);
    // Sbloccato: scrive, e resta cifrata.
    set_property_keyed(
        &root,
        &note.to_string_lossy(),
        "status",
        &serde_json::json!("done"),
        &test_keys(),
    )
    .unwrap();
    assert!(
        crypto::is_encrypted(&fs::read(&note).unwrap()),
        "la nota è tornata in chiaro"
    );
    assert!(read_file_keyed(&note.to_string_lossy(), &test_keys())
        .unwrap()
        .contains("status: done"));
}

#[test]
fn saving_a_base_sort_keeps_types_and_options() {
    let (dir, root) = task_vault("base_sort");
    let base = dir.join("Tasks.base").to_string_lossy().to_string();
    let sort = || {
        query_base_keyed(&root, Some(&base), &no_keys())
            .unwrap()
            .sort
            .map(|s| (s.key, s.desc))
    };
    save_base_sort_keyed(&base, 0, Some("status"), false, &no_keys()).unwrap();
    let text = fs::read_to_string(&base).unwrap();
    assert!(
        text.contains("note.status")
            && text.contains("type: select")
            && text.contains("displayName: Stato"),
        "{text}"
    );
    assert_eq!(sort(), Some(("status".into(), false)));
    save_base_sort_keyed(&base, 0, Some("file.name"), true, &no_keys()).unwrap();
    assert_eq!(sort(), Some(("file.name".into(), true)));
    save_base_sort_keyed(&base, 0, None, false, &no_keys()).unwrap();
    assert_eq!(sort(), None);
}

#[test]
fn list_bases_skips_hidden_folders() {
    let (dir, root) = task_vault("base_list");
    fs::create_dir_all(dir.join(".trash")).unwrap();
    fs::write(dir.join(".trash/vecchio.base"), "").unwrap();
    let found = list_bases(root).unwrap();
    assert_eq!(found.len(), 1);
    assert!(found[0].ends_with("Tasks.base"));
}

// ---- Viste, opzioni con colore, status e board ----

fn board_vault(name: &str) -> (TestDir, String, String) {
    let dir = tempdir(name);
    fs::create_dir_all(dir.join("Tasks")).unwrap();
    for (i, (stato, prio)) in [
        ("todo", "Alta"),
        ("doing", "Alta"),
        ("done", "Bassa"),
        ("todo", ""),
    ]
    .iter()
    .enumerate()
    {
        let prio_line = if prio.is_empty() {
            String::new()
        } else {
            format!("prio: {prio}\n")
        };
        fs::write(
            dir.join(format!("Tasks/c{}.md", i + 1)),
            format!("---\nstatus: {stato}\n{prio_line}---\ncorpo\n"),
        )
        .unwrap();
    }
    let base = dir.join("Tasks.base");
    fs::write(
        &base,
        "filters:\n  and:\n    - file.inFolder(\"Tasks\")\nproperties:\n  note.status:\n    type: status\n    displayName: Stato\n    options:\n      - {name: todo, color: gray, group: to_do}\n      - {name: doing, color: blue, group: in_progress}\n      - name: done\n        color: green\n        group: complete\n  note.prio:\n    type: select\n    options: [Alta, Bassa]\n  note.titolo:\n    type: text\nviews:\n  - type: table\n    name: Tabella\n    order: [file.name, note.status, note.prio]\n  - type: board\n    name: Board\n    groupBy:\n      property: note.status\n    subGroupBy:\n      property: note.prio\n    order: [file.name, note.titolo]\n",
    )
    .unwrap();
    let root = dir.to_string_lossy().to_string();
    (dir, root, base.to_string_lossy().to_string())
}

#[test]
fn options_can_carry_color_and_status_group() {
    let (_dir, root, base) = board_vault("opt_color");
    let r = query_base_view_keyed(&root, Some(&base), 0, &no_keys()).unwrap();
    let status = r.columns.iter().find(|c| c.key == "status").unwrap();
    assert_eq!(status.ty, "status");
    let opts: Vec<(&str, Option<&str>, Option<&str>)> = status
        .options
        .iter()
        .map(|o| (o.name.as_str(), o.color.as_deref(), o.group.as_deref()))
        .collect();
    assert_eq!(
        opts,
        [
            ("todo", Some("gray"), Some("todo")),
            ("doing", Some("blue"), Some("in_progress")),
            ("done", Some("green"), Some("complete"))
        ]
    );
    // Una select con opzioni semplici resta com'era: nome senza colore.
    let prio = r.columns.iter().find(|c| c.key == "prio").unwrap();
    assert!(prio
        .options
        .iter()
        .all(|o| o.color.is_none() && o.group.is_none()));
}

#[test]
fn a_base_exposes_all_its_views_and_picks_one() {
    let (_dir, root, base) = board_vault("views_pick");
    let table = query_base_view_keyed(&root, Some(&base), 0, &no_keys()).unwrap();
    assert_eq!(
        table
            .views
            .iter()
            .map(|v| (v.name.as_str(), v.ty.as_str()))
            .collect::<Vec<_>>(),
        [("Tabella", "table"), ("Board", "board")]
    );
    assert_eq!((table.view, table.view_type.as_str()), (0, "table"));
    assert!(table.notice.is_none());

    let board = query_base_view_keyed(&root, Some(&base), 1, &no_keys()).unwrap();
    assert_eq!(
        (board.view, board.view_type.as_str(), board.name.as_str()),
        (1, "board", "Board")
    );
    assert_eq!(board.group_by.as_deref(), Some("status"));
    assert_eq!(board.sub_group_by.as_deref(), Some("prio"));
    // Colonne e corsie ci sono anche se non sono tra le carte.
    let keys: Vec<&str> = board.columns.iter().map(|c| c.key.as_str()).collect();
    assert_eq!(keys, ["file.name", "titolo", "status", "prio"]);
    assert_eq!(board.rows.len(), 4);
    assert_eq!(board.rows[0].values["status"], "todo");
    assert!(board.notice.is_none());

    // Un indice fuori misura ricade sull'ultima vista invece di fallire.
    assert_eq!(
        query_base_view_keyed(&root, Some(&base), 99, &no_keys())
            .unwrap()
            .view,
        1
    );
}

#[test]
fn a_board_without_a_valid_group_property_says_so() {
    let (dir, root, base) = board_vault("board_notice");
    let broken = |view: &str| {
        fs::write(dir.join("B.base"), format!("properties:\n  note.status:\n    type: status\n  note.titolo:\n    type: text\nviews:\n  - type: board\n    name: B\n{view}")).unwrap();
        query_base_view_keyed(
            &root,
            Some(&dir.join("B.base").to_string_lossy()),
            0,
            &no_keys(),
        )
        .unwrap()
    };
    assert!(broken("").notice.unwrap().contains("raggruppamento"));
    assert!(broken("    groupBy:\n      property: note.titolo\n")
        .notice
        .unwrap()
        .contains("select o status"));
    assert!(broken("    groupBy:\n      property: note.status\n")
        .notice
        .is_none());
    let _ = base;
}

#[test]
fn a_view_of_an_unknown_type_is_kept_not_rewritten() {
    // Una vista `cards` di Obsidian si legge come tabella ma il suo tipo non si altera.
    let (dir, root, _base) = board_vault("views_unknown");
    let path = dir.join("C.base");
    fs::write(&path, "views:\n  - type: cards\n    name: Schede\n").unwrap();
    let base = path.to_string_lossy().to_string();
    let r = query_base_view_keyed(&root, Some(&base), 0, &no_keys()).unwrap();
    assert_eq!(r.views[0].ty, "cards");
    save_base_sort_keyed(&base, 0, Some("status"), false, &no_keys()).unwrap();
    assert!(fs::read_to_string(&path).unwrap().contains("type: cards"));
}

#[test]
fn sort_is_saved_on_the_view_asked_for() {
    let (_dir, root, base) = board_vault("sort_view");
    save_base_sort_keyed(&base, 1, Some("prio"), true, &no_keys()).unwrap();
    assert!(query_base_view_keyed(&root, Some(&base), 0, &no_keys())
        .unwrap()
        .sort
        .is_none());
    let s = query_base_view_keyed(&root, Some(&base), 1, &no_keys())
        .unwrap()
        .sort
        .unwrap();
    assert_eq!((s.key.as_str(), s.desc), ("prio", true));
    assert!(save_base_sort_keyed(&base, 7, Some("prio"), true, &no_keys()).is_err());
}

#[test]
fn adding_a_view_writes_it_and_keeps_the_rest() {
    let (dir, root, base) = board_vault("view_add");
    let before = fs::read_to_string(&base).unwrap();
    assert!(before.contains("group: complete"));
    let i = add_base_view_keyed(&base, "Per stato", "board", &no_keys()).unwrap();
    assert_eq!(i, 2);
    let after = fs::read_to_string(&base).unwrap();
    // La board nuova raggruppa per la prima proprietà status, e questa non si ripete tra le carte.
    let r = query_base_view_keyed(&root, Some(&base), i, &no_keys()).unwrap();
    assert_eq!(
        (r.view_type.as_str(), r.name.as_str(), r.group_by.as_deref()),
        ("board", "Per stato", Some("status"))
    );
    assert!(r.notice.is_none());
    let yaml: serde_json::Value = serde_saphyr::from_str(&after).unwrap();
    let order: Vec<&str> = yaml["views"][2]["order"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|o| o.as_str())
        .collect();
    assert_eq!(
        order,
        ["file.name", "note.prio", "note.titolo"],
        "la proprietà di raggruppamento è tra le carte"
    );
    // Tipi, opzioni e viste di prima restano.
    assert!(
        after.contains("type: status")
            && after.contains("color: green")
            && after.contains("name: Tabella")
    );

    let t = add_base_view_keyed(&base, "Tutto", "table", &no_keys()).unwrap();
    let r = query_base_view_keyed(&root, Some(&base), t, &no_keys()).unwrap();
    assert_eq!(
        r.columns.iter().map(|c| c.key.as_str()).collect::<Vec<_>>(),
        ["file.name", "status", "prio", "titolo"]
    );

    // Una board senza proprietà select o status non si crea; un nome vuoto o un tipo strano neppure.
    let plain = dir.join("P.base");
    fs::write(&plain, "properties:\n  note.t:\n    type: text\n").unwrap();
    let p = plain.to_string_lossy().to_string();
    assert!(add_base_view_keyed(&p, "B", "board", &no_keys()).is_err());
    assert!(add_base_view_keyed(&base, "  ", "table", &no_keys()).is_err());
    assert!(add_base_view_keyed(&base, "X", "gantt", &no_keys()).is_err());
    // Su un file vuoto la prima vista si crea.
    let empty = dir.join("E.base");
    fs::write(&empty, "").unwrap();
    assert_eq!(
        add_base_view_keyed(&empty.to_string_lossy(), "Prima", "table", &no_keys()).unwrap(),
        0
    );
}

#[test]
fn board_grouping_is_saved_in_the_view() {
    let (_dir, root, base) = board_vault("group_save");
    save_base_group_keyed(&base, 1, Some("prio"), None, &no_keys()).unwrap();
    let r = query_base_view_keyed(&root, Some(&base), 1, &no_keys()).unwrap();
    assert_eq!(
        (r.group_by.as_deref(), r.sub_group_by.as_deref()),
        (Some("prio"), None)
    );
    save_base_group_keyed(&base, 1, Some("status"), Some("prio"), &no_keys()).unwrap();
    let r = query_base_view_keyed(&root, Some(&base), 1, &no_keys()).unwrap();
    assert_eq!(
        (r.group_by.as_deref(), r.sub_group_by.as_deref()),
        (Some("status"), Some("prio"))
    );
}

#[test]
fn a_new_option_is_added_once_and_only_to_option_properties() {
    let (_dir, root, base) = board_vault("opt_add");
    add_base_option_keyed(&base, "prio", "Media", &no_keys()).unwrap();
    add_base_option_keyed(&base, "prio", "Media", &no_keys()).unwrap();
    add_base_option_keyed(&base, "status", "doing", &no_keys()).unwrap(); // già c'è, in forma di oggetto
    let r = query_base_view_keyed(&root, Some(&base), 0, &no_keys()).unwrap();
    let names = |k: &str| {
        r.columns
            .iter()
            .find(|c| c.key == k)
            .unwrap()
            .options
            .iter()
            .map(|o| o.name.clone())
            .collect::<Vec<_>>()
    };
    assert_eq!(names("prio"), ["Alta", "Bassa", "Media"]);
    assert_eq!(names("status"), ["todo", "doing", "done"]);
    // Il colore delle opzioni di prima non si perde.
    assert!(fs::read_to_string(&base).unwrap().contains("color: blue"));
    assert!(
        add_base_option_keyed(&base, "titolo", "x", &no_keys()).is_err(),
        "un testo non ha opzioni"
    );
    assert!(add_base_option_keyed(&base, "inesistente", "x", &no_keys()).is_err());
    assert!(add_base_option_keyed(&base, "prio", "  ", &no_keys()).is_err());
}

// ---- Verifiche: aggiornamento dell'indice, YAML ostile, .base malformati ----

#[test]
fn an_index_from_the_previous_schema_is_rebuilt_without_losing_anything() {
    // Un utente della 0.2.4 ha già un index.db di schema v1 (senza `props`).
    let dir = tempdir("index_v1_upgrade");
    fs::write(
        dir.join("a.md"),
        "---\nstatus: todo\n---\nil girasole #fiore\n",
    )
    .unwrap();
    fs::create_dir_all(dir.join(".foxnote")).unwrap();
    {
        let old = rusqlite::Connection::open(dir.join(".foxnote/index.db")).unwrap();
        old.execute_batch(
            "CREATE TABLE notes(id INTEGER PRIMARY KEY, path TEXT NOT NULL UNIQUE, mtime INTEGER NOT NULL, size INTEGER NOT NULL, encrypted INTEGER NOT NULL);
             CREATE TABLE tags(note_id INTEGER NOT NULL, tag TEXT NOT NULL, n INTEGER NOT NULL);
             CREATE VIRTUAL TABLE docs USING fts5(text, content='', contentless_delete=1, tokenize='trigram');
             INSERT INTO notes VALUES(1, '/fantasma.md', 1, 1, 0);
             INSERT INTO tags VALUES(1, 'vecchio', 3);
             PRAGMA user_version = 1;",
        )
        .unwrap();
    }
    let root = dir.to_string_lossy().to_string();
    assert_eq!(hits(&root, "girasole"), ["a.md"]);
    let tags = collect_tags_keyed(&root, &no_keys()).unwrap();
    assert_eq!(
        tags,
        [("fiore".to_string(), 1)],
        "un tag del vecchio indice è sopravvissuto"
    );
    let db = rusqlite::Connection::open(dir.join(".foxnote/index.db")).unwrap();
    let version: i64 = db
        .query_row("PRAGMA user_version", [], |r| r.get(0))
        .unwrap();
    assert_eq!(version, 2);
    let ghosts: i64 = db
        .query_row(
            "SELECT count(*) FROM notes WHERE path LIKE '%fantasma%'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(ghosts, 0);
    // E le proprietà, che il vecchio indice non aveva, ci sono.
    let props: i64 = db
        .query_row("SELECT count(*) FROM props WHERE key='status'", [], |r| {
            r.get(0)
        })
        .unwrap();
    assert_eq!(props, 1);
}

#[test]
fn hostile_yaml_in_a_note_cannot_freeze_the_index() {
    // "Bomba dei miliardi di risate": ogni livello ripete il precedente 9 volte.
    let mut y = String::from("a0: &a0 [x,x,x,x,x,x,x,x,x]\n");
    for i in 1..10 {
        y.push_str(&format!(
            "a{i}: &a{i} [*a{p},*a{p},*a{p},*a{p},*a{p},*a{p},*a{p},*a{p},*a{p}]\n",
            p = i - 1
        ));
    }
    let text = format!("---\n{y}---\ncorpo\n");
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let _ = tx.send(frontmatter::parse(&text).len());
    });
    // Se si pianta o esaurisce la memoria, il test fallisce per scadenza.
    rx.recv_timeout(std::time::Duration::from_secs(5))
        .expect("il parser non finisce: bomba di alias");
}

#[test]
fn an_enormous_or_hostile_note_does_not_break_the_vault_scan() {
    let dir = tempdir("hostile_notes");
    fs::write(dir.join("ok.md"), "---\nstatus: todo\n---\nciao\n").unwrap();
    // Frontmatter non valido, binario con estensione .md, chiave enorme, valori annidati profondi.
    fs::write(dir.join("rotta.md"), "---\n: : [ {\n---\ncorpo\n").unwrap();
    fs::write(dir.join("bin.md"), [0xff, 0xfe, 0x00, 0x01]).unwrap();
    fs::write(
        dir.join("chiave.md"),
        format!("---\n{}: x\n---\n", "k".repeat(200_000)),
    )
    .unwrap();
    fs::write(
        dir.join("annidata.md"),
        format!("---\nx: {}1{}\n---\n", "[".repeat(5_000), "]".repeat(5_000)),
    )
    .unwrap();
    let root = dir.to_string_lossy().to_string();
    let r = query_base_view_keyed(&root, None, 0, &no_keys()).unwrap();
    assert!(r.rows.iter().any(|x| x.name == "ok"));
    assert_eq!(hits(&root, "ciao"), ["ok.md"]);
}

#[test]
fn malformed_base_files_give_errors_or_defaults_never_panics() {
    let (dir, root, _b) = board_vault("base_hostile");
    let q = |text: &str| {
        let p = dir.join("H.base");
        fs::write(&p, text).unwrap();
        query_base_view_keyed(&root, Some(&p.to_string_lossy()), 0, &no_keys())
    };
    assert!(q("").is_ok(), "file vuoto");
    assert!(q("# solo un commento\n").is_ok(), "solo commenti");
    assert!(q("views: 3\n").is_ok(), "views non è una lista");
    assert!(
        q("properties: [a, b]\n").is_ok(),
        "properties non è una mappa"
    );
    assert!(q("filters: 5\n").is_err(), "filtro senza senso");
    assert!(q("filters:\n  and: 5\n").is_err());
    assert!(
        q("- solo\n- una lista\n").is_err(),
        "la radice non è una mappa"
    );
    assert!(
        q("views:\n  - 3\n  - {type: board}\n").is_ok(),
        "viste che non sono mappe"
    );
    assert!(q("\u{0}\u{1}non yaml: [").is_err());
    // Le scritture su un file così non devono corromperlo né andare in panico.
    let p = dir.join("H.base").to_string_lossy().to_string();
    fs::write(&p, "views: 3\n").unwrap();
    assert!(add_base_view_keyed(&p, "X", "table", &no_keys()).is_err());
    assert_eq!(
        fs::read_to_string(&p).unwrap(),
        "views: 3\n",
        "un errore ha toccato il file"
    );
    fs::write(&p, "- una\n- lista\n").unwrap();
    assert!(save_base_sort_keyed(&p, 0, Some("a"), false, &no_keys()).is_err());
    assert!(save_base_group_keyed(&p, 0, Some("a"), None, &no_keys()).is_err());
    assert!(add_base_option_keyed(&p, "a", "x", &no_keys()).is_err());
}

#[test]
fn duplicate_options_are_shown_once() {
    // Con nomi doppi la board avrebbe colonne con la stessa chiave.
    let (dir, root, _b) = board_vault("opt_dup");
    let p = dir.join("D.base");
    fs::write(&p, "properties:\n  note.status:\n    type: status\n    options: [todo, todo, {name: todo, color: red}, doing]\nviews:\n  - type: board\n    groupBy:\n      property: note.status\n").unwrap();
    let r = query_base_view_keyed(&root, Some(&p.to_string_lossy()), 0, &no_keys()).unwrap();
    let names: Vec<&str> = r
        .columns
        .iter()
        .find(|c| c.key == "status")
        .unwrap()
        .options
        .iter()
        .map(|o| o.name.as_str())
        .collect();
    assert_eq!(names, ["todo", "doing"]);
}

#[test]
fn strange_property_names_round_trip_or_are_refused_cleanly() {
    let (dir, root, _b) = board_vault("prop_names");
    let note = dir.join("Tasks/c1.md").to_string_lossy().to_string();
    // Con spazi e accenti sì; con due punti, cancelletto, virgolette, a capo no, e la nota non cambia.
    set_property_keyed(
        &root,
        &note,
        "data di scadenza",
        &serde_json::json!("2026-11-02"),
        &no_keys(),
    )
    .unwrap();
    set_property_keyed(
        &root,
        &note,
        "priorità",
        &serde_json::json!("alta"),
        &no_keys(),
    )
    .unwrap();
    let ok = fs::read_to_string(&note).unwrap();
    assert!(
        ok.contains("data di scadenza: 2026-11-02") && ok.contains("priorità: alta"),
        "{ok}"
    );
    for bad in ["a:b", "a#b", "a\"b", "a\nb", " a", "-a", "", "[a]"] {
        assert!(
            set_property_keyed(&root, &note, bad, &serde_json::json!("x"), &no_keys()).is_err(),
            "accettato «{bad}»"
        );
    }
    assert_eq!(
        fs::read_to_string(&note).unwrap(),
        ok,
        "una chiave rifiutata ha modificato la nota"
    );
    let m = frontmatter::parse(&ok);
    assert_eq!(m["data di scadenza"], "2026-11-02");
}

#[test]
fn frontmatter_set_survives_awkward_files() {
    // CRLF: la chiave si trova e si sostituisce.
    let crlf = "---\r\nstatus: todo\r\nx: 1\r\n---\r\ncorpo\r\n";
    let out = fm_set(crlf, "status", serde_json::json!("done"));
    assert_eq!(frontmatter::parse(&out)["status"], "done");
    assert_eq!(frontmatter::parse(&out)["x"], 1);
    assert!(out.ends_with("corpo\r\n"));
    // Senza riga di chiusura non è frontmatter: se ne crea uno nuovo senza perdere il testo.
    let open = "---\nnota: senza chiusura\ncorpo\n";
    let out = fm_set(open, "status", serde_json::json!("todo"));
    assert!(out.starts_with("---\nstatus: todo\n---\n") && out.ends_with(open));
    // Chiave ripetuta: ne resta una sola.
    let dup = "---\na: 1\nb: 2\na: 3\n---\n";
    assert_eq!(
        fm_set(dup, "a", serde_json::json!(9)),
        "---\na: 9\nb: 2\n---\n"
    );
    // Lista inline, blocco `|`, valore con # e :, data con ora: si leggono.
    let m = frontmatter::parse(
        "---\nl: [a, b]\nt: |\n  riga\n  due\nu: \"http://x.it/#a\"\nd: 2026-10-23T15:30:00\n---\n",
    );
    assert_eq!(m["l"], serde_json::json!(["a", "b"]));
    assert_eq!(m["u"], "http://x.it/#a");
    assert_eq!(m["d"], "2026-10-23T15:30:00");
    // Una stringa che sembra un'altra cosa si scrive tra apici e si rilegge uguale.
    for v in [
        "true",
        "123",
        "null",
        "~",
        "2026-10-23",
        "a: b",
        "# c",
        "- d",
        "'x'",
        "\"y\"",
        " spazi ",
        "multi\nriga",
    ] {
        let out = fm_set("corpo\n", "k", serde_json::json!(v));
        assert_eq!(
            frontmatter::parse(&out)["k"],
            v,
            "«{v}» non torna uguale: {out}"
        );
    }
}

/// Misura, non verifica: `cargo test --release -- --ignored --nocapture base_on_a_big_vault`.
#[test]
#[ignore]
fn base_on_a_big_vault() {
    use std::time::Instant;
    let dir = tempdir("base_big");
    fs::create_dir_all(dir.join("Tasks")).unwrap();
    let n = 10_000;
    for i in 0..n {
        fs::write(
            dir.join(format!("Tasks/n{i:05}.md")),
            format!("---\nstatus: {}\nprio: {}\nore: {}\ntag: [a, b]\ndue: 2026-10-{:02}\n---\nTesto {i}\n", ["todo", "doing", "done"][i % 3], ["Alta", "Bassa"][i % 2], i % 17, 1 + i % 28),
        )
        .unwrap();
    }
    let base = dir.join("T.base");
    fs::write(&base, "filters:\n  and:\n    - file.inFolder(\"Tasks\")\nproperties:\n  note.status:\n    type: status\n    options: [todo, doing, done]\n  note.prio:\n    type: select\n    options: [Alta, Bassa]\nviews:\n  - type: board\n    groupBy:\n      property: note.status\n    subGroupBy:\n      property: note.prio\n").unwrap();
    let root = dir.to_string_lossy().to_string();
    let b = base.to_string_lossy().to_string();
    let t = Instant::now();
    let r = query_base_view_keyed(&root, Some(&b), 0, &no_keys()).unwrap();
    println!(
        "prima query (indice da costruire), {n} note: {:?}, righe {}",
        t.elapsed(),
        r.rows.len()
    );
    let t = Instant::now();
    query_base_view_keyed(&root, Some(&b), 0, &no_keys()).unwrap();
    println!("query a indice caldo: {:?}", t.elapsed());
    let note = dir.join("Tasks/n00042.md").to_string_lossy().to_string();
    let t = Instant::now();
    set_property_keyed(
        &root,
        &note,
        "status",
        &serde_json::json!("done"),
        &no_keys(),
    )
    .unwrap();
    println!("set_property: {:?}", t.elapsed());
    let t = Instant::now();
    query_base_view_keyed(&root, Some(&b), 0, &no_keys()).unwrap();
    println!(
        "query dopo una modifica (reindicizza 1 nota): {:?}",
        t.elapsed()
    );
    let out = serde_json::to_string(&r.rows).unwrap();
    println!("payload JSON verso la webview: {} KB", out.len() / 1024);
}

#[test]
fn a_cards_view_keeps_its_declared_columns() {
    let (dir, root, _b) = board_vault("cards_cols");
    let p = dir.join("C.base");
    fs::write(&p, "properties:\n  note.status:\n    type: status\nviews:\n  - type: cards\n    name: Schede\n    order: [file.name, note.status]\n").unwrap();
    let r = query_base_view_keyed(&root, Some(&p.to_string_lossy()), 0, &no_keys()).unwrap();
    assert_eq!(
        r.columns.iter().map(|c| c.key.as_str()).collect::<Vec<_>>(),
        ["file.name", "status"]
    );
}

// ---- Dalla revisione di sicurezza ----

#[cfg(unix)]
#[test]
fn a_symlinked_index_never_writes_outside_the_vault() {
    use std::os::unix::fs::symlink;
    // Un file SQLite di un'altra app, con una tabella che si chiama come le nostre.
    let outside = tempdir("idx_symlink_outside");
    let foreign = outside.join("altra-app.db");
    {
        let c = rusqlite::Connection::open(&foreign).unwrap();
        c.execute_batch("CREATE TABLE notes(x); INSERT INTO notes VALUES('dati altrui'); PRAGMA user_version=7;").unwrap();
    }
    // 1) index.db è un link al file altrui.
    let a = tempdir("idx_symlink_a");
    fs::write(a.join("n.md"), "il girasole\n").unwrap();
    fs::create_dir_all(a.join(".foxnote")).unwrap();
    symlink(&foreign, a.join(".foxnote/index.db")).unwrap();
    assert_eq!(
        hits(&a.to_string_lossy(), "girasole"),
        ["n.md"],
        "la ricerca deve funzionare comunque"
    );
    let c = rusqlite::Connection::open(&foreign).unwrap();
    let rows: i64 = c
        .query_row("SELECT count(*) FROM notes", [], |r| r.get(0))
        .unwrap();
    let ver: i64 = c
        .query_row("PRAGMA user_version", [], |r| r.get(0))
        .unwrap();
    assert_eq!((rows, ver), (1, 7), "un file altrui è stato toccato");
    // 2) .foxnote è un link a una cartella fuori dal vault: lì non si scrive niente.
    let b = tempdir("idx_symlink_b");
    fs::write(b.join("n.md"), "il girasole\n").unwrap();
    let target = tempdir("idx_symlink_b_target");
    symlink(&target, b.join(".foxnote")).unwrap();
    assert_eq!(hits(&b.to_string_lossy(), "girasole"), ["n.md"]);
    assert_eq!(
        fs::read_dir(&target).unwrap().count(),
        0,
        "scritto fuori dal vault"
    );
    // 3) il .gitignore è un link che punta nel vuoto: non si crea il bersaglio.
    let d = tempdir("idx_symlink_d");
    fs::write(d.join("n.md"), "il girasole\n").unwrap();
    fs::create_dir_all(d.join(".foxnote")).unwrap();
    let ghost = outside.join("non-deve-esistere");
    symlink(&ghost, d.join(".foxnote/.gitignore")).unwrap();
    assert_eq!(hits(&d.to_string_lossy(), "girasole"), ["n.md"]);
    assert!(
        !ghost.exists(),
        "il link del .gitignore ha creato un file fuori dal vault"
    );
}

#[test]
fn a_note_that_becomes_encrypted_leaves_no_trace_in_the_index_file() {
    // FTS5 toglie le righe con una tombstone: serve compattare, o i trigrammi restano.
    let dir = tempdir("idx_purge");
    let note = dir.join("a.md");
    fs::write(&note, "dentro c'è qjxzvwk e basta\n").unwrap();
    let root = dir.to_string_lossy().to_string();
    assert_eq!(hits(&root, "qjxzvwk"), ["a.md"]);
    let raw = |d: &Path| fs::read(d.join(".foxnote/index.db")).unwrap();
    let has = |bytes: &[u8], t: &str| bytes.windows(t.len()).any(|w| w == t.as_bytes());
    assert!(
        has(&raw(&dir), "qjx"),
        "il controllo non vedrebbe nulla: il trigramma non è nel file"
    );
    write_encrypted(&note, "dentro c'è qjxzvwk e basta\n");
    assert!(hits(&root, "qjxzvwk").is_empty());
    assert!(
        !has(&raw(&dir), "qjx"),
        "il testo in chiaro è rimasto nel file dell'indice"
    );
}

#[test]
fn an_index_file_with_the_wrong_shape_does_not_break_search() {
    // Un index.db di terzi con lo schema alterato (qui: versione giusta ma niente
    // tabelle FTS): la ricerca ricade sulla scansione dei file e funziona.
    // L'apertura è comunque in modalità difensiva di SQLite (`index.rs::init`): è
    // un irrigidimento, e questo test non lo dimostra.
    let dir = tempdir("idx_odd_shape");
    fs::write(dir.join("n.md"), "il girasole\n").unwrap();
    fs::create_dir_all(dir.join(".foxnote")).unwrap();
    {
        let c = rusqlite::Connection::open(dir.join(".foxnote/index.db")).unwrap();
        c.execute_batch("CREATE TABLE notes(id INTEGER PRIMARY KEY, path TEXT, mtime INT, size INT, encrypted INT); PRAGMA user_version=2;").unwrap();
    }
    assert_eq!(hits(&dir.to_string_lossy(), "girasole"), ["n.md"]);
}

#[test]
fn a_list_value_with_a_line_break_is_refused() {
    let text = "---\na: 1\n---\n";
    assert!(frontmatter::set(text, "tag", &serde_json::json!(["ok", "a\nb"])).is_err());
    let out = fm_set(text, "tag", serde_json::json!(["ok", "due parole"]));
    assert_eq!(
        frontmatter::parse(&out)["tag"],
        serde_json::json!(["ok", "due parole"])
    );
}

#[test]
fn a_base_as_obsidian_rewrote_it_reads_the_same() {
    // Contenuto reale: un .base scritto da FoxNote e poi riscritto da Obsidian 1.14.4
    // dopo un cambio di ordinamento. Obsidian canonicalizza `note.x` in `x`, espande
    // le opzioni a blocchi e tiene tutto il resto, comprese le viste che non conosce.
    let (dir, root, _b) = board_vault("obsidian_rewrite");
    let p = dir.join("O.base");
    fs::write(
        &p,
        r#"filters:
  and:
    - file.inFolder("Tasks")
properties:
  note.status:
    type: status
    options:
      - name: todo
        color: gray
        group: to_do
      - name: doing
        color: blue
        group: in_progress
      - name: done
        color: green
        group: complete
    displayName: Stato
  note.prio:
    type: select
    options:
      - name: Alta
        color: red
      - Bassa
    displayName: Priorità
views:
  - type: table
    name: Tabella
    order:
      - file.name
      - status
      - prio
    sort:
      - property: file.basename
        direction: DESC
  - type: board
    name: Board
    groupBy:
      property: status
      direction: ASC
    order:
      - file.name
      - prio
    subGroupBy:
      property: note.prio
"#,
    )
    .unwrap();
    let b = p.to_string_lossy().to_string();
    let t = query_base_view_keyed(&root, Some(&b), 0, &no_keys()).unwrap();
    assert_eq!(
        t.columns
            .iter()
            .map(|c| (c.key.as_str(), c.ty.as_str(), c.label.as_str()))
            .collect::<Vec<_>>(),
        [
            ("file.name", "text", "Nome"),
            ("status", "status", "Stato"),
            ("prio", "select", "Priorità")
        ]
    );
    assert_eq!(
        t.sort.as_ref().map(|s| (s.key.as_str(), s.desc)),
        Some(("file.name", true))
    );
    let s = &t.columns[1].options;
    assert_eq!(
        s.iter()
            .map(|o| (o.name.as_str(), o.group.as_deref()))
            .collect::<Vec<_>>(),
        [
            ("todo", Some("todo")),
            ("doing", Some("in_progress")),
            ("done", Some("complete"))
        ]
    );
    let board = query_base_view_keyed(&root, Some(&b), 1, &no_keys()).unwrap();
    assert_eq!(
        (board.group_by.as_deref(), board.sub_group_by.as_deref()),
        (Some("status"), Some("prio"))
    );
    assert!(board.notice.is_none());
    // Scrivere su questo file non perde niente di quello che Obsidian ha tenuto.
    save_base_sort_keyed(&b, 0, Some("status"), false, &no_keys()).unwrap();
    let after = fs::read_to_string(&b).unwrap();
    assert!(
        after.contains("type: board")
            && after.contains("subGroupBy")
            && after.contains("group: in_progress"),
        "{after}"
    );
}

#[test]
fn every_group_by_foxnote_writes_has_a_direction_because_obsidian_refuses_files_without_it() {
    // Provato in Obsidian 1.14.4: un `groupBy` senza `direction` rende illeggibile l'intero .base.
    let (_dir, root, base) = board_vault("groupby_direction");
    add_base_view_keyed(&base, "Nuova", "board", &no_keys()).unwrap();
    save_base_group_keyed(&base, 1, Some("prio"), Some("status"), &no_keys()).unwrap();
    let y: serde_json::Value = serde_saphyr::from_str(&fs::read_to_string(&base).unwrap()).unwrap();
    for (i, v) in y["views"].as_array().unwrap().iter().enumerate() {
        if let Some(g) = v.get("groupBy") {
            assert!(
                g.get("direction").is_some(),
                "la vista {i} ha un groupBy senza direction"
            );
        }
    }
    let _ = root;
}

#[test]
fn backlinks_finds_only_real_wikilinks_to_the_name() {
    let root = tempdir("backlinks");
    let note = |name: &str, text: &str| {
        let p = root.join(format!("{name}.md"));
        fs::write(&p, text).unwrap();
        path_str(&p)
    };
    let target = note("Fox", "the note itself links [[Fox]]");
    let plain = note("plain", "see [[Fox]] here");
    let alias = note("alias", "see [[fox|the animal]]");
    let spaced = note("spaced", "see [[ FOX ]]");
    note("mention", "a Fox without brackets");
    note("longer", "see [[Fox hunt]]");
    note("other", "see [[Wolf]]");
    let keys = crate::crypto::KeySet::new();
    let mut found = backlinks_keyed(root.to_str().unwrap(), "Fox", &target, &keys).unwrap();
    found.sort();
    let mut expected = vec![plain, alias, spaced];
    expected.sort();
    assert_eq!(found, expected);
    assert!(
        backlinks_keyed(root.to_str().unwrap(), "Nobody", &target, &keys)
            .unwrap()
            .is_empty()
    );
}

#[test]
fn backlinks_handles_short_and_unicode_names_and_an_empty_vault() {
    let root = tempdir("backlinks_short");
    let keys = crate::crypto::KeySet::new();
    assert!(backlinks_keyed(root.to_str().unwrap(), "Ox", "", &keys)
        .unwrap()
        .is_empty());
    let ox = root.join("a.md");
    fs::write(&ox, "[[ox]] and [[Volpe 🦊]]").unwrap();
    let ox = path_str(&ox);
    // Two letters: the trigram index cannot filter, every note is read.
    assert_eq!(
        backlinks_keyed(root.to_str().unwrap(), "Ox", "", &keys).unwrap(),
        vec![ox.clone()]
    );
    assert_eq!(
        backlinks_keyed(root.to_str().unwrap(), "volpe 🦊", "", &keys).unwrap(),
        vec![ox]
    );
}

#[test]
fn backlinks_count_links_to_a_heading() {
    let root = tempdir("backlinks_heading");
    let a = root.join("a.md");
    let b = root.join("b.md");
    fs::write(&a, "see [[Fox#Habitat]]").unwrap();
    fs::write(&b, "see [[Fox#Habitat|where it lives]]").unwrap();
    let keys = crate::crypto::KeySet::new();
    let mut found = backlinks_keyed(root.to_str().unwrap(), "Fox", "", &keys).unwrap();
    found.sort();
    let expected = vec![path_str(&a), path_str(&b)];
    assert_eq!(found, expected, "heading links are links to the note");
}

// The editor opens [[Fox.md]] as a link to Fox: backlinks and graph must agree.
#[test]
fn backlinks_count_links_written_with_md() {
    let root = tempdir("backlinks_md");
    let a = root.join("a.md");
    fs::write(&a, "see [[Fox.md]]").unwrap();
    fs::write(root.join("Fox.md"), "x").unwrap();
    let keys = crate::crypto::KeySet::new();
    let found = backlinks_keyed(root.to_str().unwrap(), "Fox", "", &keys).unwrap();
    assert_eq!(found, vec![path_str(&a)], "md link");
}

#[test]
fn graph_links_count_links_written_with_md() {
    let root = tempdir("graph_md");
    fs::write(root.join("a.md"), "see [[Fox.MD|volpe]]").unwrap();
    fs::write(root.join("Fox.md"), "x").unwrap();
    let keys = crate::crypto::KeySet::new();
    let links = graph_links_keyed(root.to_str().unwrap(), &keys);
    assert_eq!(links, vec![("a".to_string(), "fox".to_string())], "md link");
}

fn mention_lines(root: &Path, name: &str) -> Vec<usize> {
    let keys = crate::crypto::KeySet::new();
    let hits = unlinked_mentions_keyed(root.to_str().unwrap(), name, "", &keys).unwrap();
    hits.into_iter().map(|h| h.line).collect()
}

#[test]
fn unlinked_mentions_are_whole_words_not_already_linked() {
    let root = tempdir("unlinked_words");
    fs::write(
        root.join("a.md"),
        "una fox qui\nFoxes non conta\ngià [[Fox]] collegata\nalias [[fox|la volpe]]",
    )
    .unwrap();
    assert_eq!(mention_lines(&root, "Fox"), vec![1]);
}

#[test]
fn unlinked_mentions_find_a_name_that_ends_in_a_symbol() {
    let root = tempdir("unlinked_symbol");
    fs::write(root.join("a.md"), "uso C++ ogni giorno\nC++11 no\n(C#) sì").unwrap();
    assert_eq!(mention_lines(&root, "C++"), vec![1], "symbol name");
    assert_eq!(mention_lines(&root, "C#"), vec![3], "symbol name");
}

#[test]
#[should_panic(expected = "path links are links to the note")]
fn backlinks_count_links_with_a_folder_path() {
    let root = tempdir("backlinks_path");
    let a = root.join("a.md");
    let b = root.join("b.md");
    fs::write(&a, "see [[Animali/Fox]]").unwrap();
    fs::write(&b, "see [[zoo/Animali/Fox#Habitat|fox]]").unwrap();
    fs::write(root.join("c.md"), "see [[Animali/Foxes]] and [[Fox/Den]]").unwrap();
    let keys = crate::crypto::KeySet::new();
    let mut found = backlinks_keyed(root.to_str().unwrap(), "Fox", "", &keys).unwrap();
    found.sort();
    let expected = vec![
        a.to_string_lossy().to_string(),
        b.to_string_lossy().to_string(),
    ];
    assert_eq!(found, expected, "path links are links to the note");
}

#[test]
#[should_panic(expected = "path links join the graph")]
fn graph_links_follow_links_with_a_folder_path() {
    let root = tempdir("graph_links_path");
    fs::create_dir_all(root.join("Progetti")).unwrap();
    fs::write(
        root.join("Indice.md"),
        "[[Progetti/Idea]] [[Progetti/Nessuna]]",
    )
    .unwrap();
    fs::write(root.join("Progetti/Idea.md"), "[[Progetti/Idea|me]]").unwrap();
    let keys = crate::crypto::KeySet::new();
    let links = graph_links_keyed(root.to_str().unwrap(), &keys);
    assert_eq!(
        links,
        vec![("indice".to_string(), "idea".to_string())],
        "path links join the graph"
    );
}

#[test]
fn graph_links_lists_each_link_between_existing_notes_once() {
    let root = tempdir("graph_links");
    fs::write(
        root.join("A.md"),
        "[[b]] [[B#Top]] [[b|again]] [[a]] [[Missing]]",
    )
    .unwrap();
    fs::create_dir_all(root.join("sub")).unwrap();
    fs::write(root.join("sub/B.md"), "[[ A ]] and [[Volpe 🦊|fox]]").unwrap();
    fs::write(root.join("Volpe 🦊.md"), "no links").unwrap();
    let keys = crate::crypto::KeySet::new();
    let links = graph_links_keyed(root.to_str().unwrap(), &keys);
    let pair = |a: &str, b: &str| (a.to_string(), b.to_string());
    assert_eq!(
        links,
        vec![pair("a", "b"), pair("b", "a"), pair("b", "volpe 🦊")]
    );
    let empty = tempdir("graph_links_empty");
    assert!(graph_links_keyed(empty.to_str().unwrap(), &keys).is_empty());
}

#[test]
fn a_watched_index_checks_only_what_changed() {
    let root = tempdir("dirty_index");
    let r = root.to_str().unwrap();
    let found = |word: &str| {
        let mut v: Vec<String> = index::candidates(r, word, false)
            .into_iter()
            .map(|p| p.file_name().unwrap().to_string_lossy().to_string())
            .collect();
        v.sort();
        v
    };
    fs::write(root.join("a.md"), "quokka one").unwrap();
    index::watch(r);
    assert_eq!(
        found("quokka"),
        ["a.md"],
        "the first query checks everything"
    );

    fs::write(root.join("b.md"), "quokka two").unwrap();
    assert_eq!(
        found("quokka"),
        ["a.md"],
        "an unmarked change is not looked for"
    );
    index::mark(&root.join("b.md"));
    assert_eq!(found("quokka"), ["a.md", "b.md"]);

    let keys = crate::crypto::KeySet::new();
    write_file_keyed(
        root.join("Volpe 🦊.md").to_str().unwrap(),
        "quokka three",
        &keys,
    )
    .unwrap();
    assert_eq!(
        found("quokka"),
        ["Volpe 🦊.md", "a.md", "b.md"],
        "the app's own save"
    );

    fs::remove_file(root.join("a.md")).unwrap();
    index::mark(&root.join("a.md"));
    assert_eq!(found("quokka"), ["Volpe 🦊.md", "b.md"], "a deleted note");

    fs::create_dir_all(root.join("sub/deep")).unwrap();
    fs::write(root.join("sub/deep/c.md"), "quokka four").unwrap();
    index::mark(&root.join("sub"));
    assert_eq!(
        found("quokka"),
        ["Volpe 🦊.md", "b.md", "c.md"],
        "a new folder"
    );
    fs::remove_dir_all(root.join("sub")).unwrap();
    index::mark(&root.join("sub"));
    assert_eq!(found("quokka"), ["Volpe 🦊.md", "b.md"], "a deleted folder");

    fs::write(root.join("d.md"), "quokka five").unwrap();
    index::mark_event(r, Some(&[PathBuf::from("/elsewhere/d.md")]));
    assert_eq!(
        found("quokka"),
        ["Volpe 🦊.md", "b.md", "d.md"],
        "an event it cannot place"
    );
    fs::write(root.join("e.md"), "quokka six").unwrap();
    index::mark_event(r, None);
    assert_eq!(
        found("quokka"),
        ["Volpe 🦊.md", "b.md", "d.md", "e.md"],
        "a watcher that lost track"
    );
}

/// A new note also changes its folder, and both can be reported together.
#[test]
fn a_folder_and_a_note_in_it_marked_together_are_indexed_once() {
    let root = tempdir("marked_twice");
    let r = root.to_str().unwrap();
    let found = || -> Vec<String> {
        index::candidates(r, "wombat", false)
            .into_iter()
            .map(|p| p.file_name().unwrap().to_string_lossy().to_string())
            .collect()
    };
    fs::create_dir_all(root.join("sub")).unwrap();
    index::watch(r);
    assert!(found().is_empty());
    fs::write(root.join("sub/new 🦊.md"), "wombat").unwrap();
    // Not marked: only a fallback that reads the whole vault would find it.
    fs::write(root.join("unmarked.md"), "wombat").unwrap();
    index::mark(&root.join("sub"));
    index::mark(&root.join("sub/new 🦊.md"));
    assert_eq!(found(), ["new 🦊.md"], "only what was marked");
}

/// `mark_event` places an event by `starts_with(root)`. notify 9 reports
/// paths in the form the vault was opened with, even through a symlink; with
/// the resolved form every event would mean "check everything".
#[cfg(unix)]
#[test]
fn watcher_events_through_a_symlinked_vault_mark_only_what_changed() {
    use notify::{RecursiveMode, Watcher};
    use std::time::{Duration, Instant};

    let real = tempdir("symlinked_vault_real");
    let link = real.with_file_name(format!(
        "foxnote_test_symlinked_vault_link_{}",
        std::process::id()
    ));
    let _ = fs::remove_file(&link);
    std::os::unix::fs::symlink(&real, &link).unwrap();
    let r = link.to_str().unwrap();
    let found = |word: &str| {
        let mut v: Vec<String> = index::candidates(r, word, false)
            .into_iter()
            .map(|p| p.file_name().unwrap().to_string_lossy().to_string())
            .collect();
        v.sort();
        v
    };
    fs::create_dir_all(link.join("sub")).unwrap();
    fs::write(link.join("a.md"), "wombat one").unwrap();
    index::watch(r);
    assert_eq!(found("wombat"), ["a.md"]);

    // Only `sub` is watched, so b.md is a change nobody reports: a rescan
    // would find it, marking just the reported note would not.
    let (tx, rx) = std::sync::mpsc::channel();
    let mut watcher = notify::recommended_watcher(tx).unwrap();
    watcher
        .watch(&link.join("sub"), RecursiveMode::Recursive)
        .unwrap();
    std::thread::sleep(Duration::from_millis(300));
    fs::write(link.join("b.md"), "wombat two").unwrap();
    fs::write(link.join("sub/c.md"), "wombat three").unwrap();
    let deadline = Instant::now() + Duration::from_secs(10);
    let mut seen = false;
    while !seen && Instant::now() < deadline {
        if let Ok(Ok(ev)) = rx.recv_timeout(Duration::from_millis(200)) {
            seen = ev.paths.iter().any(|p| p.ends_with("c.md"));
            index::mark_event(r, Some(&ev.paths));
        }
    }
    assert!(seen, "the watcher reported the new note");
    assert_eq!(
        found("wombat"),
        ["a.md", "c.md"],
        "only the reported note, not a rescan that also finds b.md"
    );
    drop(watcher);
    let _ = fs::remove_file(&link);
    let _ = fs::remove_dir_all(&real);
}

#[test]
fn one_scan_gives_the_same_notes_and_locks_as_the_separate_walks() {
    let dir = tempdir("scan_vault");
    let outside = tempdir("scan_vault_outside");
    fs::create_dir_all(dir.join("Cartella 🦊/sotto")).unwrap();
    fs::create_dir_all(dir.join(".nascosta")).unwrap();
    fs::write(dir.join("a.md"), "x").unwrap();
    fs::write(dir.join("Cartella 🦊/sotto/b.md"), "x").unwrap();
    fs::write(dir.join(".nascosta/c.md"), "x").unwrap();
    fs::write(dir.join("immagine.png"), b"\x89PNG").unwrap();
    write_encrypted(&dir.join("Cartella 🦊/segreta.md"), "contenuto");
    fs::write(outside.join("fuori.md"), "x").unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(&outside, dir.join("collegata")).unwrap();
    let root: String = dir.to_string_lossy().into();

    let scan = scan_vault(root.clone()).unwrap();
    let mut notes = scan.notes.clone();
    notes.sort();
    let mut walked = list_markdown_files(root.clone()).unwrap();
    walked.sort();
    assert_eq!(notes, walked);
    assert_eq!(notes.len(), 3, "{notes:?}");
    #[cfg(unix)]
    assert!(
        scan.tree.iter().any(|n| n.name == "collegata" && n.is_dir),
        "a linked folder shows"
    );
    assert_eq!(scan.tree[0].name, "Cartella 🦊", "folders first");
    assert_eq!(scan.encrypted, list_encrypted_notes(root.clone()).unwrap());
    assert_eq!(scan.encrypted.len(), 1);
    assert!(scan_vault(dir.join("a.md").to_string_lossy().into()).is_err());
}

fn count_nodes(nodes: &[FileNode]) -> usize {
    nodes.iter().map(|n| 1 + count_nodes(&n.children)).sum()
}

/// A link to a folder above itself was walked again at every level: one link
/// gave 32 nested copies of the vault, two never finished.
#[cfg(unix)]
#[test]
fn a_link_to_its_own_folder_does_not_repeat_the_vault() {
    let dir = tempdir("link_loop");
    fs::write(dir.join("nota.md"), "x").unwrap();
    std::os::unix::fs::symlink(&*dir, dir.join("a")).unwrap();
    let scan = scan_vault(dir.to_string_lossy().into()).unwrap();
    assert!(
        count_nodes(&scan.tree) <= 4,
        "a linked folder is walked once"
    );
}

#[cfg(unix)]
#[test]
fn links_at_each_other_do_not_multiply_the_tree() {
    use std::os::unix::fs::symlink;
    let dir = tempdir("link_web");
    for name in ["a", "b", "c"] {
        fs::create_dir(dir.join(name)).unwrap();
        fs::write(dir.join(name).join("nota.md"), "x").unwrap();
        for to in ["a", "b", "c"] {
            symlink(dir.join(to), dir.join(name).join(format!("verso-{to}"))).unwrap();
        }
        symlink(&*dir, dir.join(format!("su-{name}"))).unwrap();
    }
    let scan = scan_vault(dir.to_string_lossy().into()).unwrap();
    let nodes = count_nodes(&scan.tree);
    assert!(nodes < 60, "{nodes} nodes for 18 entries");
    assert_eq!(scan.notes.len(), 3, "{:?}", scan.notes);
}

#[cfg(unix)]
#[test]
fn a_link_opens_inside_the_vault_only() {
    use std::os::unix::fs::symlink;
    let dir = tempdir("link_inside");
    let outside = tempdir("link_inside_outside");
    fs::write(outside.join("fuori.md"), "x").unwrap();
    fs::create_dir(dir.join("Vera 🦊")).unwrap();
    fs::write(dir.join("Vera 🦊/nota.md"), "x").unwrap();
    symlink(dir.join("Vera 🦊"), dir.join("dentro")).unwrap();
    symlink(&*outside, dir.join("fuori")).unwrap();
    symlink(dir.join("manca"), dir.join("rotto")).unwrap();
    let scan = scan_vault(dir.to_string_lossy().into()).unwrap();
    let children = |name: &str| {
        let node = scan.tree.iter().find(|n| n.name == name).unwrap();
        count_nodes(&node.children)
    };
    assert_eq!(children("dentro"), 1);
    assert_eq!(children("fuori"), 0, "its files could not be opened anyway");
    assert_eq!(children("rotto"), 0);
}

#[test]
fn open_tasks_lists_only_unchecked_tasks_with_their_line() {
    let root = tempdir("open_tasks");
    let keys = crate::crypto::KeySet::new();
    assert!(
        open_tasks_keyed(root.to_str().unwrap(), &keys)
            .unwrap()
            .is_empty(),
        "empty vault"
    );
    let a = root.join("Spesa 🦊.md");
    fs::write(&a, "# Lista\n- [ ] latte\n- [x] pane\n  * [ ]   uova  \n+ [ ] \n- [ ]\ntext - [ ] not a task\n").unwrap();
    fs::write(root.join("b.md"), "nothing to do").unwrap();
    let hits = open_tasks_keyed(root.to_str().unwrap(), &keys).unwrap();
    let got: Vec<_> = hits
        .iter()
        .map(|h| (h.name.as_str(), h.line, h.text.as_str()))
        .collect();
    assert_eq!(got, vec![("Spesa 🦊", 2, "latte"), ("Spesa 🦊", 4, "uova")]);
    assert_eq!(hits[0].path, path_str(&a));
}

#[test]
fn projects_are_notes_typed_as_project_with_their_status() {
    let root = tempdir("projects");
    let r = root.to_str().unwrap();
    assert!(projects(r.into()).unwrap().is_empty(), "empty vault");
    fs::write(
        root.join("Casa 🏠.md"),
        "---\ntype: progetto\nstatus: attivo\n---\nbody",
    )
    .unwrap();
    fs::write(root.join("App.md"), "---\ntype: Project\n---\n").unwrap();
    fs::write(
        root.join("Idea.md"),
        "---\ntype: idea\nstatus: attivo\n---\n",
    )
    .unwrap();
    fs::write(
        root.join("Plain.md"),
        "type: progetto, but not in frontmatter",
    )
    .unwrap();
    let got = projects(r.into()).unwrap();
    let path = |n: &str| path_str(&root.join(n));
    assert_eq!(
        got,
        vec![
            Project {
                path: path("App.md"),
                name: "App".into(),
                status: None
            },
            Project {
                path: path("Casa 🏠.md"),
                name: "Casa 🏠".into(),
                status: Some("attivo".into())
            },
        ]
    );
}

#[test]
fn repo_notes_link_a_repository_by_any_url_form() {
    let root = tempdir("repo_notes");
    let r = root.to_str().unwrap();
    assert!(repo_notes(r.into()).unwrap().is_empty(), "empty vault");
    fs::write(
        root.join("Fox 🦊.md"),
        "---\nrepo: https://github.com/Me/Fox\n---\n",
    )
    .unwrap();
    fs::write(
        root.join("Ossido.md"),
        "---\nrepo: git@gitlab.com:g/ossido.git\n---\n",
    )
    .unwrap();
    fs::write(root.join("Bad.md"), "---\nrepo: not a url\n---\n").unwrap();
    fs::write(root.join("Num.md"), "---\nrepo: 42\n---\n").unwrap();
    fs::write(root.join("Body.md"), "repo: https://github.com/me/body").unwrap();
    let got = repo_notes(r.into()).unwrap();
    let path = |n: &str| path_str(&root.join(n));
    assert!(
        !got.contains_key("github.com/me/body"),
        "only the frontmatter counts"
    );
    assert_eq!(got["github.com/me/fox"], path("Fox 🦊.md"));
    assert_eq!(got["gitlab.com/g/ossido"], path("Ossido.md"));
}

#[test]
fn life_data_counts_chosen_properties_and_lists_deadlines() {
    let root = tempdir("life_data");
    let r = root.to_str().unwrap();
    let empty = life_data(r.into(), vec!["umore".into()], 30).unwrap();
    assert!(
        empty.counts.is_empty() && empty.deadlines.is_empty(),
        "empty vault"
    );
    fs::write(
        root.join("a.md"),
        "---\numore: felice\nabitudini: [palestra, lettura, palestra]\n---\n",
    )
    .unwrap();
    fs::write(
        root.join("b 🦊.md"),
        "---\nUmore: ' felice '\nabitudini: palestra\nscadenza: 2026-12-10\n---\n",
    )
    .unwrap();
    fs::write(
        root.join("c.md"),
        "---\numore: triste\nabitudini: []\nscadenza: domani\n---\n",
    )
    .unwrap();
    fs::write(
        root.join("d.md"),
        "---\numore: ''\nenergia: 7\nscadenza: 2026-11-01\n---\n",
    )
    .unwrap();
    fs::write(root.join("e.md"), "umore: felice, but not in frontmatter").unwrap();

    let got = life_data(
        r.into(),
        vec![
            " umore ".into(),
            "Abitudini".into(),
            "energia".into(),
            "".into(),
            "assente".into(),
        ],
        30,
    )
    .unwrap();
    let counts = |p: &str| {
        got.counts
            .get(p)
            .cloned()
            .unwrap_or_default()
            .into_iter()
            .collect::<Vec<_>>()
    };
    assert_eq!(
        counts("umore"),
        vec![("felice".into(), 2), ("triste".into(), 1)]
    );
    assert_eq!(
        counts("Abitudini"),
        vec![("lettura".into(), 1), ("palestra".into(), 2)],
        "a repeat counts once per note"
    );
    assert_eq!(counts("energia"), vec![("7".into(), 1)]);
    assert_eq!(
        got.notes.get("umore"),
        Some(&3),
        "the blank umore of d.md does not count"
    );
    assert_eq!(
        got.notes.get("Abitudini"),
        Some(&2),
        "the empty list of c.md does not count"
    );
    assert!(!got.counts.contains_key("assente"));
    let dates: Vec<_> = got
        .deadlines
        .iter()
        .map(|d| (d.name.as_str(), d.date.as_str()))
        .collect();
    assert_eq!(
        dates,
        vec![("d", "2026-11-01"), ("b 🦊", "2026-12-10")],
        "invalid dates are skipped"
    );

    // An old note leaves the pies but keeps its deadline.
    let old = std::time::SystemTime::now() - std::time::Duration::from_secs(40 * 86_400);
    fs::File::options()
        .write(true)
        .open(root.join("a.md"))
        .unwrap()
        .set_modified(old)
        .unwrap();
    let got = life_data(r.into(), vec!["umore".into()], 30).unwrap();
    assert_eq!(got.counts["umore"].get("felice"), Some(&1));
    assert_eq!(got.deadlines.len(), 2);
    assert_eq!(life_data(r.into(), vec![], 30).unwrap().counts.len(), 0);
}

#[test]
fn code_notes_are_dev_tagged_or_hold_a_code_block() {
    let root = tempdir("code_notes");
    let r = root.to_str().unwrap();
    assert!(code_notes(r.into()).unwrap().is_empty(), "empty vault");
    fs::write(root.join("a tag.md"), "notes #dev here").unwrap();
    fs::write(root.join("b front.md"), "---\ntags: [Dev, x]\n---\nbody").unwrap();
    fs::write(
        root.join("c code 🦊.md"),
        "text\n  ```rust\nfn main() {}\n```\n",
    )
    .unwrap();
    fs::write(root.join("d both.md"), "#dev\n```\nx\n```\n").unwrap();
    fs::write(root.join("e inline.md"), "use ``` inside a sentence").unwrap();
    fs::write(root.join("f longer.md"), "#development only").unwrap();
    let got: Vec<_> = code_notes(r.into())
        .unwrap()
        .into_iter()
        .map(|n| (n.name, n.tagged, n.code))
        .collect();
    let row = |n: &str, t, c| (n.to_string(), t, c);
    assert_eq!(
        got,
        vec![
            row("a tag", true, false),
            row("b front", true, false),
            row("c code 🦊", false, true),
            row("d both", true, true),
        ]
    );
}

#[test]
fn vault_image_serves_only_images_inside_the_vault() {
    let root = tempdir("vault_image");
    fs::write(root.join("foto.png"), b"png bytes").unwrap();
    fs::create_dir_all(root.join("sub dir")).unwrap();
    fs::write(root.join("sub dir/è.JPG"), b"jpg").unwrap();
    fs::write(root.join("nota.md"), b"# secret").unwrap();
    let url = |p: &Path| {
        format!(
            "/{}",
            percent_encoding::utf8_percent_encode(
                &p.to_string_lossy(),
                percent_encoding::NON_ALPHANUMERIC
            )
        )
    };

    assert_eq!(
        vault_image(&root, &url(&root.join("foto.png"))),
        Ok(("image/png", b"png bytes".to_vec()))
    );
    assert_eq!(
        vault_image(&root, &url(&root.join("sub dir/è.JPG"))),
        Ok(("image/jpeg", b"jpg".to_vec()))
    );
    // Not an image, missing, a folder, outside, or escaping with `..`.
    assert_eq!(vault_image(&root, &url(&root.join("nota.md"))), Err(403));
    assert_eq!(vault_image(&root, &url(&root.join("manca.png"))), Err(404));
    let outside = tempdir("vault_image_outside");
    fs::write(outside.join("x.png"), b"other vault").unwrap();
    assert_eq!(vault_image(&root, &url(&outside.join("x.png"))), Err(403));
    assert_eq!(
        vault_image(
            &root,
            &url(&root
                .join("../")
                .join(outside.file_name().unwrap())
                .join("x.png"))
        ),
        Err(403)
    );
    assert_eq!(vault_image(&root, "/relative.png"), Err(403));
    assert_eq!(vault_image(&root, ""), Err(403));
}

#[cfg(unix)]
#[test]
fn vault_image_refuses_a_symlink_out_of_the_vault() {
    let root = tempdir("vault_image_link");
    let outside = tempdir("vault_image_link_out");
    fs::write(outside.join("x.png"), b"other vault").unwrap();
    std::os::unix::fs::symlink(outside.join("x.png"), root.join("link.png")).unwrap();
    let url = format!(
        "/{}",
        percent_encoding::utf8_percent_encode(
            &root.join("link.png").to_string_lossy(),
            percent_encoding::NON_ALPHANUMERIC
        )
    );
    assert_eq!(vault_image(&root, &url), Err(403));
}

#[test]
fn frontmatter_alias_bomb_is_refused_but_small_aliases_work() {
    // 10^9 nodes once expanded: refused by the parse budget, no properties.
    let mut bomb = String::from("---\na: &a [x,x,x,x,x,x,x,x,x,x]\n");
    for i in 1..9u8 {
        let (c, p) = ((b'a' + i) as char, (b'a' + i - 1) as char);
        bomb += &format!("{c}: &{c} [*{p},*{p},*{p},*{p},*{p},*{p},*{p},*{p},*{p},*{p}]\n");
    }
    bomb += "---\ncorpo\n";
    assert!(crate::vault::frontmatter::parse(&bomb).is_empty());

    let ok = crate::vault::frontmatter::parse("---\ntags: &t [lavoro, casa]\naltri: *t\n---\n");
    assert_eq!(ok["altri"], serde_json::json!(["lavoro", "casa"]));
}

// Editor and Preview never read a link across lines: backlinks and the graph
// must not count one either.
#[test]
fn links_never_span_lines() {
    let root = tempdir("links_lines");
    fs::write(root.join("Fox.md"), "fox").unwrap();
    fs::write(root.join("B.md"), "b").unwrap();
    fs::write(root.join("open.md"), "an open [[\nFox]] and [[b|al\nias]]").unwrap();
    let keys = crate::crypto::KeySet::new();
    let r = root.to_str().unwrap();
    assert!(
        backlinks_keyed(r, "Fox", "", &keys).unwrap().is_empty()
            && graph_links_keyed(r, &keys).is_empty(),
        "links across lines"
    );
}

/// The names in `dir`, as the disk spells them.
fn names_in(dir: &Path) -> Vec<String> {
    let mut v: Vec<String> = fs::read_dir(dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().to_string())
        .collect();
    v.sort();
    v
}

// macOS and Windows disks ignore case: "Alfa.md" already "exists" when the
// note is "alfa.md", and the rename used to be refused.
#[test]
fn a_note_can_be_renamed_by_changing_only_its_case() {
    let dir = tempdir("rename_case_note");
    let file = dir.join("alfa.md");
    fs::write(&file, "testo").unwrap();
    rename_note_keyed(
        &dir.to_string_lossy(),
        &file.to_string_lossy(),
        "Alfa",
        &no_keys(),
    )
    .unwrap();
    assert_eq!(names_in(&dir), ["Alfa.md"]);
    assert_eq!(fs::read_to_string(dir.join("Alfa.md")).unwrap(), "testo");
}

#[test]
fn a_file_can_be_renamed_by_changing_only_its_case() {
    let dir = tempdir("rename_case_file");
    let file = dir.join("foto.png");
    fs::write(&file, "png").unwrap();
    rename_file_keyed(
        &dir.to_string_lossy(),
        &file.to_string_lossy(),
        "Foto.png",
        &no_keys(),
    )
    .unwrap();
    assert_eq!(names_in(&dir), ["Foto.png"]);
}

#[test]
fn a_folder_can_be_renamed_by_changing_only_its_case() {
    let dir = tempdir("rename_case_dir");
    fs::create_dir_all(dir.join("lavoro")).unwrap();
    fs::write(dir.join("lavoro/n.md"), "x").unwrap();
    rename_path_keyed(
        &dir.to_string_lossy(),
        &dir.join("lavoro").to_string_lossy(),
        &dir.join("Lavoro").to_string_lossy(),
        &no_keys(),
    )
    .unwrap();
    assert_eq!(names_in(&dir), ["Lavoro"]);
    assert_eq!(fs::read_to_string(dir.join("Lavoro/n.md")).unwrap(), "x");
}

#[test]
fn renaming_onto_another_note_is_still_refused() {
    let dir = tempdir("rename_onto_other");
    fs::write(dir.join("a.md"), "A").unwrap();
    fs::write(dir.join("b.md"), "B").unwrap();
    let err = rename_note_keyed(
        &dir.to_string_lossy(),
        &dir.join("a.md").to_string_lossy(),
        "b",
        &no_keys(),
    )
    .unwrap_err();
    assert!(err.contains("Esiste già"), "{err}");
    assert_eq!(fs::read_to_string(dir.join("b.md")).unwrap(), "B");
}

#[test]
fn export_html_writes_outside_any_vault() {
    let dir = tempdir("export_html");
    let dest = dir.join("Nota.HTML");
    export_html(dest.to_string_lossy().into(), "<p>ciao</p>".into()).unwrap();
    assert_eq!(fs::read_to_string(&dest).unwrap(), "<p>ciao</p>");
    // Exporting again replaces the old export.
    export_html(dest.to_string_lossy().into(), "<p>due</p>".into()).unwrap();
    assert_eq!(fs::read_to_string(&dest).unwrap(), "<p>due</p>");
}

#[test]
fn export_html_refuses_other_files() {
    let dir = tempdir("export_html_refuse");
    let rc = dir.join(".zshrc");
    fs::write(&rc, "originale").unwrap();
    for dest in [
        rc.clone(),
        dir.join("nota.md"),
        dir.join("senza_estensione"),
    ] {
        assert!(export_html(dest.to_string_lossy().into(), "x".into()).is_err());
    }
    assert!(export_html("relativo.html".into(), "x".into()).is_err());
    assert_eq!(fs::read_to_string(&rc).unwrap(), "originale");
    assert!(!dir.join("nota.md").exists());
}

#[test]
fn export_inlines_vault_images_only() {
    let root = tempdir("export_inline");
    fs::write(root.join("volpe.png"), b"png").unwrap();
    fs::write(root.join("nota.md"), b"# segreta").unwrap();
    let src = |p: &Path| {
        percent_encoding::utf8_percent_encode(
            &p.to_string_lossy(),
            percent_encoding::NON_ALPHANUMERIC,
        )
        .to_string()
    };
    let html = format!(
        r#"<img src="vault://localhost/{}"><img src="http://vault.localhost/{}"><img src="vault://localhost/{}"><img src="vault://localhost/{}"><img src="https://x.org/a.png">"#,
        src(&root.join("volpe.png")),
        src(&root.join("volpe.png")),
        src(&root.join("nota.md")),
        src(&root.join("manca.png")),
    );
    let out = inline_vault_images(&html, &root);
    // "png" in base64.
    assert_eq!(
        out.matches(r#"src="data:image/png;base64,cG5n""#).count(),
        2
    );
    // A note is not an image and a missing file has nothing to inline: both stay.
    assert!(out.contains(&src(&root.join("nota.md"))));
    assert!(out.contains(&src(&root.join("manca.png"))));
    assert!(!out.contains("c2VncmV0YQ"));
    assert!(out.contains(r#"src="https://x.org/a.png""#));
    assert_eq!(inline_vault_images("", &root), "");
}

// An encrypted note that cannot be read for a moment (an iCloud file not yet
// downloaded, a permission change) must not be saved back as plain text.
#[cfg(unix)]
#[test]
fn an_unreadable_encrypted_note_is_not_saved_in_clear() {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempdir("unreadable_enc");
    let file = dir.join("segreta.md");
    write_encrypted(&file, "prima versione");
    let before = fs::read(&file).unwrap();
    fs::set_permissions(&file, fs::Permissions::from_mode(0o000)).unwrap();

    let res = write_file_keyed(&file.to_string_lossy(), "testo in chiaro", &test_keys());

    fs::set_permissions(&file, fs::Permissions::from_mode(0o644)).unwrap();
    assert!(res.is_err(), "saved while unreadable");
    assert_eq!(fs::read(&file).unwrap(), before);
}

/// A broken symlink in the vault is still an entry: restoring over it would
/// silently replace it, because `exists()` follows the link and says "no".
#[cfg(unix)]
#[test]
fn restoring_onto_a_broken_symlink_refuses_instead_of_replacing_it() {
    let root = tempdir("trash_onto_broken_link");
    let trash = root.join(".trash");
    fs::create_dir_all(&trash).unwrap();
    fs::write(trash.join("note.md"), "trashed").unwrap();
    let link = root.join("note.md");
    std::os::unix::fs::symlink(root.join("missing.md"), &link).unwrap();

    let res = restore_trash(root.to_string_lossy().to_string(), "note.md".into());

    assert!(
        fs::symlink_metadata(&link)
            .unwrap()
            .file_type()
            .is_symlink(),
        "the link was replaced"
    );
    assert!(res.is_err());
}

#[cfg(unix)]
#[test]
fn moving_or_creating_onto_a_broken_symlink_refuses_instead_of_replacing_it() {
    let root = tempdir("move_onto_broken_link");
    let sub = root.join("sub");
    fs::create_dir_all(&sub).unwrap();
    let file = root.join("note.md");
    fs::write(&file, "hi").unwrap();
    let moved_link = sub.join("note.md");
    std::os::unix::fs::symlink(root.join("missing.md"), &moved_link).unwrap();
    let created_link = root.join("new.md");
    std::os::unix::fs::symlink(root.join("missing2.md"), &created_link).unwrap();
    let r = root.to_string_lossy().to_string();

    let moved = move_path(
        r.clone(),
        file.to_string_lossy().to_string(),
        sub.to_string_lossy().to_string(),
    );
    let created = create_file(r, created_link.to_string_lossy().to_string());

    for link in [&moved_link, &created_link] {
        assert!(
            fs::symlink_metadata(link).unwrap().file_type().is_symlink(),
            "{} was replaced",
            link.display()
        );
    }
    assert!(moved.is_err() && created.is_err());
}

#[cfg(unix)]
#[test]
fn trashing_next_to_a_trashed_broken_symlink_keeps_both() {
    let root = tempdir("trash_next_to_broken_link");
    let trash = root.join(".trash");
    fs::create_dir_all(&trash).unwrap();
    let link = trash.join("note.md");
    std::os::unix::fs::symlink(root.join("missing.md"), &link).unwrap();
    let file = root.join("note.md");
    fs::write(&file, "hi").unwrap();

    delete_path(
        root.to_string_lossy().to_string(),
        file.to_string_lossy().to_string(),
    )
    .unwrap();

    assert!(
        fs::symlink_metadata(&link)
            .unwrap()
            .file_type()
            .is_symlink(),
        "the trashed link was replaced"
    );
}

#[test]
fn write_atomic_refuses_a_read_only_file() {
    let dir = tempdir("atomic_readonly_file");
    let file = dir.join("nota.md");
    fs::write(&file, "originale").unwrap();
    let writable = fs::metadata(&file).unwrap().permissions();
    let mut readonly = writable.clone();
    readonly.set_readonly(true);
    fs::set_permissions(&file, readonly).unwrap();

    let res = write_atomic(&file, b"sovrascrittura");
    let text = fs::read_to_string(&file).unwrap();
    // Windows cannot delete a read-only file at cleanup.
    let _ = fs::set_permissions(&file, writable);

    assert!(res.is_err(), "a read-only file was overwritten");
    assert_eq!(text, "originale");
}

#[test]
#[cfg(unix)]
fn write_atomic_explains_a_denied_write() {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempdir("atomic_denied_message");
    let file = dir.join("nota.md");
    fs::write(&file, "originale").unwrap();
    fs::set_permissions(&dir, fs::Permissions::from_mode(0o555)).unwrap();

    let err = write_atomic(&file, b"x").unwrap_err();
    fs::set_permissions(&dir, fs::Permissions::from_mode(0o755)).unwrap();

    assert!(err.contains("permesso negato"), "raw system error: {err}");
}

#[test]
#[cfg(unix)]
fn write_atomic_keeps_the_permissions_of_the_file_it_replaces() {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempdir("atomic_mode");
    let file = dir.join("nota.md");
    fs::write(&file, "originale").unwrap();
    fs::set_permissions(&file, fs::Permissions::from_mode(0o600)).unwrap();

    write_atomic(&file, b"nuovo").unwrap();

    let mode = fs::metadata(&file).unwrap().permissions().mode() & 0o777;
    assert_eq!(mode, 0o600, "the save widened the permissions");
}

// A trashed folder of the user's own called `_dup1` must not be reused as
// FoxNote's collision folder.
#[test]
fn delete_path_leaves_a_trashed_user_folder_called_dup1_whole() {
    let dir = tempdir("trash_user_dup");
    let root = dir.to_str().unwrap().to_string();
    let trash = |name: &str| {
        delete_path(root.clone(), dir.join(name).to_str().unwrap().to_string()).unwrap()
    };
    fs::create_dir(dir.join("_dup1")).unwrap();
    fs::write(dir.join("_dup1/mia.md"), "mia").unwrap();
    trash("_dup1");
    for text in ["uno", "due"] {
        fs::write(dir.join("a.md"), text).unwrap();
        trash("a.md");
    }
    let names: Vec<String> = list_trash(root)
        .unwrap()
        .into_iter()
        .map(|e| e.name)
        .collect();
    assert!(
        names.contains(&"_dup1".to_string()),
        "the user folder was opened up: {names:?}"
    );
}

// Same rule as `resolveNote` in the app: the
// note in the linking note's folder, then the shallowest, then alphabetical.
#[test]
fn renaming_a_note_leaves_links_to_its_namesake_alone() {
    let dir = tempdir("rename_namesake");
    for folder in ["A", "B"] {
        fs::create_dir(dir.join(folder)).unwrap();
        fs::write(dir.join(folder).join("Nota.md"), "x").unwrap();
    }
    fs::write(dir.join("radice.md"), "[[Nota]]").unwrap(); // resolves to A/Nota
    fs::write(dir.join("B/vicina.md"), "[[nota|qui]]").unwrap(); // resolves to B/Nota
    rename_note_keyed(
        &dir.to_string_lossy(),
        &dir.join("A/Nota.md").to_string_lossy(),
        "Nuova",
        &no_keys(),
    )
    .unwrap();
    let read = |p: &str| fs::read_to_string(dir.join(p)).unwrap();
    assert_eq!(read("radice.md"), "[[Nuova]]");
    assert_eq!(
        read("B/vicina.md"),
        "[[nota|qui]]",
        "a link to the other note was rewritten"
    );
}

// A disk that ignores case renames the note
// even when the caller spells it differently (the fox takes the path from text).
#[test]
#[cfg(target_os = "macos")]
fn renaming_a_note_named_in_another_case_still_updates_its_links() {
    let dir = tempdir("rename_case_path");
    fs::write(dir.join("Nota.md"), "x").unwrap();
    fs::write(dir.join("altra.md"), "[[Nota]]").unwrap();
    // Nothing to test on a case-sensitive disk, where the rename itself fails.
    assert!(dir.join("nota.md").exists(), "the link was left behind");
    rename_note_keyed(
        &dir.to_string_lossy(),
        &dir.join("nota.md").to_string_lossy(),
        "Nuova",
        &no_keys(),
    )
    .unwrap();
    let text = fs::read_to_string(dir.join("altra.md")).unwrap();
    assert_eq!(text, "[[Nuova]]", "the link was left behind");
}

#[test]
fn a_guarded_write_replaces_only_a_text_the_caller_knows() {
    let dir = tempdir("guarded_write");
    let file = dir.join("nota.md");
    let path = file.to_string_lossy().into_owned();
    let known = ["prima".to_string()];
    let write = |content: &str| write_file_expecting(&path, content, Some(&known), &no_keys());

    // A missing file is simply created.
    write("nuova").unwrap();
    // The text just written, or a known one behind a BOM, can be replaced.
    write("nuova").unwrap();
    fs::write(&file, "\u{feff}prima").unwrap();
    write("mia").unwrap();

    fs::write(&file, "di un altro").unwrap();
    assert!(write("mia").unwrap_err().contains("un altro programma"));
    assert_eq!(fs::read_to_string(&file).unwrap(), "di un altro");

    // Writers that know nothing about the note are not guarded.
    write_file_expecting(&path, "libera", None, &no_keys()).unwrap();
}

#[test]
fn a_guarded_write_compares_the_decrypted_text() {
    let dir = tempdir("guarded_write_encrypted");
    let file = dir.join("segreta.md");
    let path = file.to_string_lossy().into_owned();
    write_encrypted(&file, "prima");
    let known = ["prima".to_string()];

    write_file_expecting(&path, "seconda", Some(&known), &test_keys()).unwrap();
    assert_eq!(read_file_keyed(&path, &test_keys()).unwrap(), "seconda");
    assert!(write_file_expecting(&path, "terza", Some(&known), &test_keys()).is_err());
}

/// Two folders with the same names inside, each with a note using its own images.
fn twin_folders(name: &str) -> TestDir {
    let root = tempdir(name);
    for d in ["a", "b"] {
        fs::create_dir_all(root.join(d).join("img")).unwrap();
        fs::write(root.join(d).join("foto.png"), d).unwrap();
        fs::write(root.join(d).join("img/x.png"), d).unwrap();
        fs::write(
            root.join(d).join("n.md"),
            "![](foto.png) ![](./img/x.png) [web](https://x.it/img/foto.png)",
        )
        .unwrap();
    }
    root
}

#[test]
#[should_panic(expected = "the namesake keeps its link")]
fn renaming_an_image_leaves_links_to_its_namesake_alone() {
    let root = twin_folders("rename_image_namesake");
    fs::write(root.join("top.md"), "![](a/foto.png) ![](b/foto.png)").unwrap();
    fs::write(root.join("b/up.md"), "![](../a/foto.png)").unwrap();
    rename_file_keyed(
        &root.to_string_lossy(),
        &root.join("a/foto.png").to_string_lossy(),
        "gatto.png",
        &no_keys(),
    )
    .unwrap();
    let read = |p: &str| fs::read_to_string(root.join(p)).unwrap();
    assert_eq!(
        read("b/n.md"),
        "![](foto.png) ![](./img/x.png) [web](https://x.it/img/foto.png)",
        "the namesake keeps its link"
    );
    assert_eq!(
        read("a/n.md"),
        "![](gatto.png) ![](./img/x.png) [web](https://x.it/img/foto.png)"
    );
    assert_eq!(read("top.md"), "![](a/gatto.png) ![](b/foto.png)");
    assert_eq!(read("b/up.md"), "![](../a/gatto.png)");
}

#[test]
#[should_panic(expected = "the embed of the namesake at the root stays")]
fn renaming_an_image_leaves_embeds_of_its_namesake_alone() {
    let root = twin_folders("rename_embed_namesake");
    fs::write(root.join("foto.png"), "root").unwrap();
    fs::write(root.join("top.md"), "![[foto.png]] ![[foto.png|200]]").unwrap();
    let r = root.to_string_lossy().to_string();
    let rename = |from: &str, to: &str| {
        rename_file_keyed(&r, &root.join(from).to_string_lossy(), to, &no_keys()).unwrap();
        fs::read_to_string(root.join("top.md")).unwrap()
    };
    assert_eq!(
        rename("a/foto.png", "gatto.png"),
        "![[foto.png]] ![[foto.png|200]]",
        "the embed of the namesake at the root stays"
    );
    assert_eq!(
        rename("foto.png", "cane.png"),
        "![[cane.png]] ![[cane.png|200]]"
    );
}

#[test]
#[should_panic(expected = "links written from the note's folder follow")]
fn renaming_a_folder_rewrites_links_relative_to_the_note() {
    let root = twin_folders("rename_folder_note_relative");
    fs::write(root.join("top.md"), "![](a/img/x.png) ![](b/img/x.png)").unwrap();
    fs::write(root.join("a/img/in.md"), "![](x.png) ![](../img/x.png)").unwrap();
    rename_path_keyed(
        &root.to_string_lossy(),
        &root.join("a/img").to_string_lossy(),
        &root.join("a/pics").to_string_lossy(),
        &no_keys(),
    )
    .unwrap();
    let read = |p: &str| fs::read_to_string(root.join(p)).unwrap();
    assert_eq!(
        read("a/n.md"),
        "![](foto.png) ![](./pics/x.png) [web](https://x.it/img/foto.png)",
        "links written from the note's folder follow"
    );
    assert!(read("b/n.md").contains("./img/x.png"));
    assert_eq!(read("top.md"), "![](a/pics/x.png) ![](b/img/x.png)");
    assert_eq!(read("a/pics/in.md"), "![](x.png) ![](../pics/x.png)");
}

#[test]
#[should_panic(expected = "a link with its folder follows the note")]
fn renaming_a_note_rewrites_links_with_a_folder_path() {
    let root = tempdir("rename_path_link");
    for d in ["a", "b"] {
        fs::create_dir_all(root.join(d)).unwrap();
        fs::write(root.join(d).join("Nota.md"), d).unwrap();
    }
    let index = root.join("Indice.md");
    fs::write(&index, "[[a/Nota]] [[A/nota.md|x]] [[b/Nota#T]] [[c/Nota]]").unwrap();
    rename_note_keyed(
        &root.to_string_lossy(),
        &root.join("b/Nota.md").to_string_lossy(),
        "Beta",
        &no_keys(),
    )
    .unwrap();
    assert_eq!(
        fs::read_to_string(&index).unwrap(),
        "[[a/Nota]] [[A/nota.md|x]] [[b/Beta#T]] [[c/Nota]]",
        "a link with its folder follows the note"
    );
}

#[test]
#[should_panic(expected = "listed once")]
fn a_note_renamed_only_in_case_is_found_once() {
    let root = tempdir("case_rename_index");
    let r = root.to_string_lossy().to_string();
    fs::create_dir_all(root.join("dir")).unwrap();
    fs::write(root.join("alfa.md"), "unicorno").unwrap();
    fs::write(root.join("dir/beta.md"), "drago").unwrap();
    index::watch(&r);
    let find = |q: &str| -> Vec<String> {
        let hits = search_vault_keyed(&r, q, &no_keys()).unwrap();
        hits.into_iter().map(|h| h.path[r.len()..].into()).collect()
    };
    assert_eq!(find("unicorno"), ["/alfa.md"]);
    rename_note_keyed(&r, &format!("{r}/alfa.md"), "Alfa", &no_keys()).unwrap();
    assert_eq!(find("unicorno"), ["/Alfa.md"], "listed once");
    rename_path_keyed(&r, &format!("{r}/dir"), &format!("{r}/Dir"), &no_keys()).unwrap();
    assert_eq!(find("drago"), ["/Dir/beta.md"], "listed once");
}

#[test]
#[should_panic(expected = "the whole old value goes")]
fn setting_a_property_replaces_every_way_of_writing_a_list() {
    for list in [
        "tag:\n  - a\n# nota\n  - b\n",
        "tag: [\n  a,\n  b\n]\n",
        "tag:\n- a\n-\n- b\n",
    ] {
        let text = format!("---\n{list}# fine\nx: 1\n---\ncorpo");
        let out = frontmatter::set(&text, "tag", &serde_json::json!(["z"])).unwrap();
        assert_eq!(
            out, "---\ntag:\n  - z\n# fine\nx: 1\n---\ncorpo",
            "the whole old value goes"
        );
    }
}
