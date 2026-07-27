//! Proprietà verificate su input generati a caso.
//!
//! I test unitari provano i casi a cui abbiamo pensato; questi provano quelli a
//! cui non abbiamo pensato. La proprietà che conta quasi ovunque qui è la più
//! semplice: **nessun input deve far andare in panico il processo**. Un panico
//! dentro un comando Tauri non è un errore che l'interfaccia può mostrare, è
//! l'app che muore mentre l'utente ha del lavoro aperto.
//!
//! È così che è emerso il difetto sul numero di blocchi: nessun test scritto a
//! mano pensava a una nota che dichiara quattro miliardi di blocchi.
//!
//! I casi trovati vanno **riportati come test unitari** accanto agli altri: il
//! corpus non è la prova, il test lo è.

#![cfg(test)]

use proptest::prelude::*;

use crate::crypto::{
    decrypt_any, encrypt_text, is_encrypted, is_supported, recover_text, SessionKey, KEY_ID_LEN,
    KEY_LEN,
};
use crate::vault;
use zeroize::Zeroizing;

fn chiave(seme: u8) -> SessionKey {
    SessionKey {
        id: [seme; KEY_ID_LEN],
        key: Zeroizing::new([seme; KEY_LEN]),
    }
}

fn chiavi() -> Vec<SessionKey> {
    vec![chiave(1), chiave(2)]
}

proptest! {
    // Il seme è stampato quando un caso fallisce, e proptest lo salva in
    // `proptest-regressions/`: il fallimento è quindi sempre riproducibile.
    #![proptest_config(ProptestConfig { cases: 512, ..ProptestConfig::default() })]

    /// Byte qualunque dati in pasto alla decifratura: può fallire quanto vuole,
    /// ma deve restituire un `Result`, non far morire il processo.
    #[test]
    fn decifrare_byte_arbitrari_non_va_mai_in_panico(dati: Vec<u8>) {
        let _ = decrypt_any(&chiavi(), &dati);
        let _ = is_encrypted(&dati);
        let _ = is_supported(&dati);
        let _ = recover_text(&chiavi(), &dati);
    }

    /// Come sopra, ma partendo da una busta valida e guastandola: sono gli input
    /// che somigliano davvero a una nota corrotta sul disco.
    #[test]
    fn una_busta_guastata_non_va_mai_in_panico(
        testo: String,
        guasti: Vec<(usize, u8)>,
    ) {
        let k = chiave(1);
        let mut busta = encrypt_text(&k, &testo).unwrap();
        for (pos, val) in guasti {
            if !busta.is_empty() {
                let i = pos % busta.len();
                busta[i] ^= val;
            }
        }
        let _ = decrypt_any(&chiavi(), &busta);
        let _ = recover_text(&chiavi(), &busta);
    }

    /// Troncare una busta in un punto qualsiasi: nessun panico, e mai un
    /// risultato positivo, perché una nota troncata non è la nota.
    #[test]
    fn una_busta_troncata_non_viene_mai_accettata(testo: String, taglio: usize) {
        let k = chiave(1);
        let busta = encrypt_text(&k, &testo).unwrap();
        prop_assume!(busta.len() > 1);
        let n = taglio % busta.len();
        let mozza = &busta[..n];
        prop_assert!(
            decrypt_any(&vec![k], mozza).is_err(),
            "una busta troncata a {n} byte su {} è stata accettata",
            busta.len()
        );
    }

    /// **L'invariante che conta sull'intestazione.** Se l'analisi della busta
    /// riesce, il numero di blocchi dichiarato deve corrispondere a quelli
    /// trovati *e* stare dentro ciò che il file può contenere.
    ///
    /// Formulata così perché la versione precedente — «non deve andare in
    /// panico» — non catturava il difetto sul conteggio: su macOS la riserva da
    /// 137 GB è virtuale e nessun panico avviene. L'assenza di crash non è la
    /// proprietà giusta; la coerenza dell'intestazione sì.
    #[test]
    fn una_busta_analizzata_dichiara_sempre_il_vero(
        testo: String,
        dichiarati: u32,
        guasta_intestazione: bool,
    ) {
        let k = chiave(1);
        let mut busta = encrypt_text(&k, &testo).unwrap();
        if guasta_intestazione {
            // Il campo «numero di blocchi» sta dopo magic, versione e id chiave.
            let off = 6 + 1 + KEY_ID_LEN;
            busta[off..off + 4].copy_from_slice(&dichiarati.to_be_bytes());
        }
        if let Ok((dichiarati, trovati, intestazione)) = crate::crypto::parse_v2_for_test(&busta) {
            prop_assert_eq!(
                dichiarati as usize, trovati,
                "accettata una busta che dichiara {} blocchi ma ne contiene {}",
                dichiarati, trovati
            );
            // Ogni blocco costa almeno 4 byte di lunghezza più 16 di tag.
            let massimo = (busta.len() - intestazione) / 20;
            prop_assert!(
                dichiarati as usize <= massimo,
                "accettati {} blocchi in un file che ne può contenere al più {}",
                dichiarati, massimo
            );
        }
    }

    /// Andata e ritorno: qualunque stringa, anche vuota, con emoji, caratteri di
    /// controllo o accenti, deve tornare identica.
    #[test]
    fn cifrare_e_decifrare_restituisce_la_stessa_stringa(testo: String) {
        let k = chiave(3);
        let busta = encrypt_text(&k, &testo).unwrap();
        prop_assert_eq!(decrypt_any(&vec![k], &busta).unwrap(), testo);
    }

    /// Stesso testo, due cifrature: mai lo stesso risultato, perché il nonce è
    /// nuovo a ogni scrittura.
    #[test]
    fn due_cifrature_dello_stesso_testo_sono_sempre_diverse(testo: String) {
        let k = chiave(4);
        prop_assert_ne!(
            encrypt_text(&k, &testo).unwrap(),
            encrypt_text(&k, &testo).unwrap()
        );
    }

    /// Una chiave che non è quella giusta non deve mai aprire la nota.
    #[test]
    fn una_chiave_estranea_non_apre_mai_la_nota(testo: String) {
        let busta = encrypt_text(&chiave(5), &testo).unwrap();
        prop_assert!(decrypt_any(&vec![chiave(6)], &busta).is_err());
    }

    /// I controlli sui percorsi non devono andare in panico su stringhe
    /// qualunque — comprese quelle vuote, con byte strani o lunghissime.
    #[test]
    fn i_controlli_di_percorso_non_vanno_mai_in_panico(s: String) {
        let _ = vault::safe_name_for_test(&s);
        let _ = vault::reject_traversal_for_test(&s);
        let _ = vault::tmp_path_for_test(&s);
    }

    /// Nessun nome accettato da `safe_name` deve poter cambiare cartella.
    #[test]
    fn un_nome_accettato_non_puo_mai_cambiare_cartella(s: String) {
        if vault::safe_name_for_test(&s).is_ok() {
            prop_assert!(!s.contains('/'), "accettato un nome con '/': {s:?}");
            prop_assert!(!s.contains('\\'), "accettato un nome con '\\': {s:?}");
            prop_assert!(!s.contains(".."), "accettato un nome con '..': {s:?}");
            prop_assert!(!s.is_empty());
        }
    }

    /// Il keyfile arriva dal disco e può essere qualunque cosa.
    #[test]
    fn leggere_un_keyfile_qualunque_non_va_mai_in_panico(contenuto: String) {
        let dir = std::env::temp_dir().join(format!(
            "foxnote_fuzz_keyfile_{}_{}",
            std::process::id(),
            contenuto.len()
        ));
        let _ = std::fs::create_dir_all(&dir);
        let _ = std::fs::write(dir.join(".foxnote-key"), &contenuto);
        let _ = crate::crypto::unwrap_all_for_test(&dir.to_string_lossy(), "pw");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
