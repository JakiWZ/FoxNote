# Formato di cifratura di FoxNote

Questo documento descrive **per intero** come FoxNote cifra le note, in modo che
si possano recuperare senza FoxNote — con qualunque linguaggio, fra dieci anni,
anche se il progetto non esiste più.

Non è documentazione di cortesia. La cifratura scambia durabilità in cambio di
riservatezza: una nota in chiaro fra vent'anni si legge con qualunque cosa, una
cifrata ha bisogno che sopravvivano quattro cose insieme — **la specifica, un
algoritmo, il keyfile e la password**. Questo file si occupa della prima.

`decifra-riferimento.py`, qui accanto, è l'implementazione di prova: ~140 righe
di Python che aprono entrambi i formati. È verificata a ogni build contro i
fixture in `src-tauri/tests/fixtures/`.

---

## 1. Algoritmi

| Ruolo | Algoritmo | Parametri |
|---|---|---|
| password → chiave di avvolgimento (KEK) | **Argon2id** | memoria 19 456 KiB, iterazioni 2, parallelismo 1, output 32 B (i default del crate `argon2`, che sono i valori raccomandati da OWASP) |
| avvolgimento della master key | **XChaCha20-Poly1305** | nonce 24 B, tag 16 B, nessun dato associato |
| cifratura delle note | **XChaCha20-Poly1305** | nonce 24 B, tag 16 B, dati associati per blocco (v2) |

I parametri di Argon2id sono scritti **dentro il keyfile** (`m`, `t`, `p`): se un
domani cambiano, i keyfile vecchi restano apribili con i loro.

Il costo del KDF è alto solo dove l'ingresso è una password a bassa entropia. Le
note sono cifrate **direttamente con la master key**, che è casuale a 256 bit e
non ha bisogno di stiramento. È la stessa scelta di Joplin, che usa PBKDF2 con
220 000 iterazioni per la master key e 3 per i dati.

## 2. Keyfile — `.foxnote-key` nella radice del vault

Comincia per punto, quindi non compare nell'albero né nelle ricerche.
**Non contiene né la password né le master key in chiaro.**

### v2 (attuale)

```json
{
  "v": 2,
  "kdf": "argon2id",
  "m": 19456, "t": 2, "p": 1,
  "active": "<id esadecimale, 32 caratteri>",
  "keys": [
    {
      "id":      "<id esadecimale, 32 caratteri = 16 byte>",
      "created": "<secondi da epoch, in decimale>",
      "salt":    "<base64, 16 byte>",
      "nonce":   "<base64, 24 byte>",
      "wrapped": "<base64: master key da 32 byte cifrata, + tag da 16>"
    }
  ]
}
```

Per aprire una chiave: `KEK = Argon2id(password, salt, m, t, p)`, poi
`master = XChaCha20Poly1305.decrypt(wrapped, nonce, KEK)` senza dati associati.

Il vault può contenere **più chiavi**: si cifra con quella indicata da `active`,
si legge con quella che la nota nomina. È così che si ruota la chiave senza
ricifrare l'intero vault. Tutte sono avvolte con la stessa password, quindi il
cambio password le riavvolge tutte.

### v1 (ancora letto)

```json
{ "v": 1, "kdf": "argon2id", "m": …, "t": …, "p": …,
  "salt": "<b64>", "nonce": "<b64>", "wrapped": "<b64>" }
```

Una chiave sola, senza identificatore. Chi legge un keyfile v1 le assegni l'id
convenzionale `00000000000000000000000000000000`, che è quello che FoxNote usa
internamente dopo la migrazione.

## 3. Busta di una nota

Il file **mantiene il nome `.md`**: è il contenuto a essere una busta binaria.
Il riconoscimento va fatto **sui byte iniziali, mai sull'estensione**.

```
"FOXENC"   6 byte   magic
<versione> 1 byte   1 oppure 2
```

Chi trova il magic con una versione che non conosce deve considerare il file
**cifrato** e rifiutarsi di riscriverlo, non trattarlo come testo: altrimenti
lo distrugge.

### v2 (scritta oggi)

```
"FOXENC"        6 B    magic
0x02            1 B    versione
<id chiave>    16 B    quale master key ha cifrato
<n blocchi>     4 B    intero senza segno, big-endian
<nonce base>   24 B    casuale a ogni salvataggio
  ripetuto n volte, i = 0, 1, 2, …:
    <lunghezza> 4 B    intero senza segno big-endian: byte del blocco cifrato
    <blocco>           ciphertext + tag da 16 byte
```

- **Blocchi da 65 536 byte** di testo in chiaro (l'ultimo può essere più corto).
- **Nonce del blocco `i`** = i primi 20 byte del nonce base, seguiti da `i` su
  4 byte big-endian. Il nonce base è nuovo a ogni salvataggio, quindi nessun
  nonce viene mai riusato con la stessa chiave.
- **Dati associati del blocco `i`** (autenticati, non cifrati):

  ```
  "FOXENC" ‖ 0x02 ‖ <id chiave, 16 B> ‖ <i, 4 B BE> ‖ <n blocchi, 4 B BE>
  ```

- Una nota vuota ha `n = 0` e nessun blocco.

**Perché i blocchi.** Con una busta unica un solo bit girato rende illeggibile
tutta la nota, perché il tag copre l'intero contenuto. A blocchi si perdono al
massimo 64 KB. In cambio serve legare i blocchi fra loro, altrimenti si
potrebbero riordinare o troncare senza che nessun tag se ne accorga:

| Manomissione | Cosa la rileva |
|---|---|
| blocchi riordinati o duplicati | il nonce, che dipende dalla posizione |
| blocchi tolti dalla coda | il confronto fra blocchi trovati e `n` dichiarato |
| blocchi tolti **e** `n` corretto nell'intestazione | il totale legato nei dati associati |

Una nota con anche un solo blocco guasto va **rifiutata**, non mostrata monca.
Il recupero parziale deve essere una scelta esplicita di chi legge.

### v1 (ancora letta, mai più scritta)

```
"FOXENC"      6 B   magic
0x01          1 B   versione
<nonce>      24 B
<ciphertext>        contenuto cifrato + tag da 16 byte, in un blocco unico
```

Nessun identificatore di chiave: chi legge provi tutte le chiavi del keyfile
finché una autentica. Nessun dato associato.

## 4. Regole per chi implementa

1. **Riconoscere dal magic, non dalla versione.** Una busta di versione ignota è
   comunque una busta.
2. **Non rimuovere mai il supporto in lettura di una versione.** Aggiungere,
   mai togliere: è la ragione per cui il numero di versione sta dentro il file.
   Joplin tiene vivi dieci metodi di cifratura da anni.
3. **Non ricifrare per aggiornare il formato.** Le note passano alla versione
   nuova quando vengono salvate, non tutte insieme: una migrazione di massa è
   il momento in cui si perdono i dati.
4. **Conservare una copia del keyfile.** È un punto singolo di rottura: se si
   corrompe, le note cifrate sono perse anche conoscendo la password.

## 5. Verifica

I fixture in `src-tauri/tests/fixtures/` sono note vere generate dalle versioni
di FoxNote che hanno introdotto ciascun formato, con password
`password-del-fixture`, e sono sotto controllo di versione:

| Fixture | Formato |
|---|---|
| `nota-v1.bin` + `.foxnote-key` | busta v1, keyfile v1 |
| `v2/nota-v2.bin` + `v2/.foxnote-key` | busta v2 su più blocchi, keyfile v2 con due chiavi |

I test Rust li riaprono a ogni esecuzione: se un cambiamento rompesse la
compatibilità all'indietro, diventano rossi. **Vanno aggiunti, mai sostituiti.**

Per provare la specifica invece dell'implementazione:

```sh
pip install pynacl argon2-cffi
python3 docs/decifra-riferimento.py src-tauri/tests/fixtures/v2 \
                                    src-tauri/tests/fixtures/v2/nota-v2.bin
```

Se quello script smette di funzionare, o la specifica è incompleta o il formato
è cambiato senza aggiornarla: in entrambi i casi è un difetto.
