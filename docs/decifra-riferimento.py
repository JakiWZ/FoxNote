#!/usr/bin/env python3
"""Decifratore di riferimento per le note di FoxNote.

Non serve a FoxNote: serve a dimostrare che il formato descritto in
FORMATO-CIFRATURA.md è completo, e che le note restano recuperabili anche se
FoxNote un giorno non esiste più. È l'unica parte di questo progetto pensata
per essere letta fra dieci anni.

    pip install pynacl argon2-cffi
    python3 decifra-riferimento.py <cartella-vault> <nota.md>

Chiede la password e stampa il testo in chiaro.
"""

import base64
import getpass
import json
import sys
from pathlib import Path

from argon2.low_level import Type, hash_secret_raw
from nacl.bindings import crypto_aead_xchacha20poly1305_ietf_decrypt

MAGIC = b"FOXENC"
HEADER_LEN = len(MAGIC) + 1  # magic + byte di versione
KEY_ID_LEN = 16
NONCE_LEN = 24
KEY_LEN = 32
V2_HEADER_LEN = HEADER_LEN + KEY_ID_LEN + 4 + NONCE_LEN


def deriva_kek(password: str, salt: bytes, m: int, t: int, p: int) -> bytes:
    """password -> chiave di avvolgimento, con Argon2id."""
    return hash_secret_raw(
        secret=password.encode(),
        salt=salt,
        time_cost=t,
        memory_cost=m,
        parallelism=p,
        hash_len=KEY_LEN,
        type=Type.ID,
    )


def apri_keyfile(vault: Path, password: str) -> dict[bytes, bytes]:
    """Restituisce {id chiave -> master key in chiaro}."""
    kf = json.loads((vault / ".foxnote-key").read_text())
    if kf.get("kdf") != "argon2id":
        raise SystemExit(f"KDF non riconosciuto: {kf.get('kdf')}")

    if kf["v"] == 1:  # una chiave sola, senza identificatore
        voci = [{"id": "00" * KEY_ID_LEN, **kf}]
        m, t, p = kf.get("m", 19456), kf.get("t", 2), kf.get("p", 1)
    elif kf["v"] == 2:
        voci = kf["keys"]
        m, t, p = kf["m"], kf["t"], kf["p"]
    else:
        raise SystemExit(f"Versione di keyfile non gestita: {kf['v']}")

    chiavi = {}
    for v in voci:
        kek = deriva_kek(password, base64.b64decode(v["salt"]), m, t, p)
        try:
            master = crypto_aead_xchacha20poly1305_ietf_decrypt(
                base64.b64decode(v["wrapped"]), b"", base64.b64decode(v["nonce"]), kek
            )
        except Exception:
            continue  # password errata per questa chiave
        chiavi[bytes.fromhex(v["id"])] = master
    if not chiavi:
        raise SystemExit("Password errata.")
    return chiavi


def nonce_blocco(base: bytes, i: int) -> bytes:
    return base[: NONCE_LEN - 4] + i.to_bytes(4, "big")


def aad_blocco(key_id: bytes, i: int, totale: int) -> bytes:
    return MAGIC + bytes([2]) + key_id + i.to_bytes(4, "big") + totale.to_bytes(4, "big")


def decifra(dati: bytes, chiavi: dict[bytes, bytes]) -> str:
    if not dati.startswith(MAGIC):
        raise SystemExit("Non è una nota cifrata da FoxNote.")
    versione = dati[len(MAGIC)]

    if versione == 1:
        nonce = dati[HEADER_LEN : HEADER_LEN + NONCE_LEN]
        corpo = dati[HEADER_LEN + NONCE_LEN :]
        for master in chiavi.values():  # v1 non dice quale chiave
            try:
                return crypto_aead_xchacha20poly1305_ietf_decrypt(
                    corpo, b"", nonce, master
                ).decode()
            except Exception:
                continue
        raise SystemExit("Nessuna chiave apre questa nota.")

    if versione == 2:
        key_id = dati[HEADER_LEN : HEADER_LEN + KEY_ID_LEN]
        off = HEADER_LEN + KEY_ID_LEN
        totale = int.from_bytes(dati[off : off + 4], "big")
        base = dati[off + 4 : V2_HEADER_LEN]
        master = chiavi.get(key_id)
        if master is None:
            raise SystemExit("La chiave di questa nota non è nel keyfile.")

        fuori, pos, i = b"", V2_HEADER_LEN, 0
        while pos < len(dati):
            n = int.from_bytes(dati[pos : pos + 4], "big")
            pos += 4
            fuori += crypto_aead_xchacha20poly1305_ietf_decrypt(
                dati[pos : pos + n], aad_blocco(key_id, i, totale), nonce_blocco(base, i), master
            )
            pos += n
            i += 1
        if i != totale:
            raise SystemExit("Nota troncata: blocchi mancanti.")
        return fuori.decode()

    raise SystemExit(f"Versione di busta non gestita: {versione}")


def main() -> None:
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    vault, nota = Path(sys.argv[1]), Path(sys.argv[2])
    password = getpass.getpass("Password del vault: ")
    print(decifra(nota.read_bytes(), apri_keyfile(vault, password)), end="")


if __name__ == "__main__":
    main()
