// Fuzzing del keyfile. È JSON che arriva dal disco e che l'app legge prima di
// qualsiasi altra cosa quando apre un vault cifrato: se un keyfile malformato
// facesse cadere il processo, il vault diventerebbe inapribile e basta.
#![no_main]

use libfuzzer_sys::fuzz_target;

use foxnote_crypto as fc;

fuzz_target!(|dati: &[u8]| {
    if let Ok(testo) = std::str::from_utf8(dati) {
        let _ = fc::keyfile_key_count(testo);
    }
});
