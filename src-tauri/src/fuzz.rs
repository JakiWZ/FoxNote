//! Proprietà sui confini del vault, verificate su input generati a caso.
//!
//! Le proprietà sulla cifratura stanno in `foxnote-crypto`, insieme al codice
//! che verificano. Qui restano quelle che hanno bisogno del vault.

#![cfg(test)]

use proptest::prelude::*;

use crate::vault;

proptest! {
    #![proptest_config(ProptestConfig { cases: 512, ..ProptestConfig::default() })]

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
}
