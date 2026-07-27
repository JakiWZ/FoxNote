//! Benchmark delle scansioni del vault.
//!
//! Il modello di minaccia cita esplicitamente, nella sezione "Cosa resta
//! scoperto": «Prestazioni su vault molto grandi: mai misurate. Ogni
//! scansione rilegge tutto il vault, ora anche decifrando.»
//!
//! Qui si misurano le tre scansioni che l'app fa davvero (`list_markdown_files`,
//! `search_vault`, `collect_tags`) su vault di 1k / 5k / 10k note. Sono
//! cifre di riferimento: non c'è un target, c'è una baseline ripetibile.
//!
//! Run: `cargo bench --bench vault` (o `-- --save-baseline` per confronti).
use criterion::{criterion_group, criterion_main, BenchmarkId, Criterion};
use foxnote_app_lib::{collect_tags_keyed, list_markdown_files, search_vault_keyed};
use std::fs;
use std::path::PathBuf;

/// Genera un vault temporaneo con `n` note, ognuna di 5–10 righe con un
/// wikilink, un tag e la parola "ago" da qualche parte. Il contenuto è
/// volutamente omogeneo per non inquinare il tempo con casi speciali.
fn vault_with_notes(n: usize) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "foxnote_bench_{n}_{}",
        std::process::id()
    ));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();

    // Poche sottocartelle per avere un albero realistico, non 10k file piatti.
    let buckets = 16;
    for b in 0..buckets {
        fs::create_dir_all(dir.join(format!("bucket-{b}"))).unwrap();
    }
    for i in 0..n {
        let bucket = dir.join(format!("bucket-{}", i % buckets));
        let path = bucket.join(format!("nota-{i:07}.md"));
        // Cinque righe di contenuto realistico: testo, un wikilink, un tag,
        // una riga con la parola "ago" (cosé la ricerca ha match), e una
        // firma finale. Non troppo corta: il costo di read è dominante.
        let tag_index = i % 32;
        let body = format!(
            "# Nota numero {i}\n\
             Questa è una nota di prova del vault di benchmark.\n\
             Vedi [[nota-{:07}]] per dettagli.\n\
             #argomento{tag_index} #prova\n\
             Qui c'è un ago nel pagliaio, riga {i}.\n",
            (i + 1) % n
        );
        fs::write(&path, body).unwrap();
    }
    dir
}

/// KeySet vuoto = vault senza cifratura, il caso più comune.
fn no_keys() -> foxnote_app_lib::KeySet {
    Vec::new()
}

fn bench_list(c: &mut Criterion) {
    let mut group = c.benchmark_group("list_markdown_files");
    for &n in &[1_000usize, 5_000, 10_000] {
        let dir = vault_with_notes(n);
        let root = dir.to_string_lossy().to_string();
        group.bench_with_input(BenchmarkId::from_parameter(n), &root, |b, root| {
            b.iter(|| list_markdown_files(root.clone()).unwrap());
        });
        let _ = fs::remove_dir_all(&dir);
    }
    group.finish();
}

fn bench_search(c: &mut Criterion) {
    let mut group = c.benchmark_group("search_vault");
    for &n in &[1_000usize, 5_000, 10_000] {
        let dir = vault_with_notes(n);
        let root = dir.to_string_lossy().to_string();
        let keys = no_keys();
        group.bench_with_input(
            BenchmarkId::new("hit", n),
            &(root.clone(), keys.clone()),
            |b, (root, keys)| {
                b.iter(|| {
                    // "ago" appare in ogni nota: misura il caso più comune ma
                    // anche quello favorevole all'early-exit a 300 hit.
                    search_vault_keyed(root, "ago", keys).unwrap()
                });
            },
        );
        group.bench_with_input(
            BenchmarkId::new("no_match", n),
            &(root, keys),
            |b, (root, keys)| {
                b.iter(|| {
                    // Query che non c'è mai: nessun early-exit, misura il costo
                    // pieno di leggere tutto il vault riga per riga.
                    search_vault_keyed(root, "zzzzzzzzz_non_esiste", keys).unwrap()
                });
            },
        );
        let _ = fs::remove_dir_all(&dir);
    }
    group.finish();
}

fn bench_tags(c: &mut Criterion) {
    let mut group = c.benchmark_group("collect_tags");
    for &n in &[1_000usize, 5_000, 10_000] {
        let dir = vault_with_notes(n);
        let root = dir.to_string_lossy().to_string();
        let keys = no_keys();
        group.bench_with_input(
            BenchmarkId::from_parameter(n),
            &(root, keys),
            |b, (root, keys)| {
                b.iter(|| collect_tags_keyed(root, keys).unwrap());
            },
        );
        let _ = fs::remove_dir_all(&dir);
    }
    group.finish();
}

criterion_group!(benches, bench_list, bench_search, bench_tags);
criterion_main!(benches);
