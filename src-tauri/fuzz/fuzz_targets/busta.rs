// Fuzzing della busta cifrata: sono i byte che arrivano dal disco, quindi
// l'input meno fidato che l'app tocchi. Un panico qui non è un errore che
// l'interfaccia può mostrare — è l'app che muore mentre l'utente ha del lavoro
// aperto.
//
// proptest, nella suite normale, genera input a caso; questo li genera guidato
// dalla copertura e arriva in rami che il caso non trova. I due si completano,
// e ciò che salta fuori qui va riportato come test unitario nel crate.
#![no_main]

use libfuzzer_sys::fuzz_target;

use foxnote_crypto as fc;
use zeroize::Zeroizing;

fn chiavi() -> Vec<fc::SessionKey> {
    // Chiavi fisse: al fuzzer non serve indovinare quella giusta, deve trovare
    // un input che rompe l'analisi *prima* della crittografia.
    vec![
        fc::SessionKey {
            id: [1u8; fc::KEY_ID_LEN],
            key: Zeroizing::new([1u8; fc::KEY_LEN]),
        },
        fc::SessionKey {
            id: [2u8; fc::KEY_ID_LEN],
            key: Zeroizing::new([2u8; fc::KEY_LEN]),
        },
    ]
}

fuzz_target!(|dati: &[u8]| {
    let k = chiavi();
    // Il percorso di decifratura completo.
    let _ = fc::decrypt_any(&k, dati);
    // Il recupero parziale, che scorre i blocchi uno per uno.
    let _ = fc::recover_text(&k, dati);
    // E le sonde che il resto dell'app usa per decidere se toccare un file:
    // se una di queste cadesse, cadrebbe anche l'albero delle note.
    let _ = fc::is_encrypted(dati);
    let _ = fc::is_supported(dati);
});
