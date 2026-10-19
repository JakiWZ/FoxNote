# Database di Notion: cosa manca a FoxNote

Analisi del 19 ottobre 2026, fatta dopo la fase 2a (tabella con celle modificabili da un file `.base`). Ho costruito in Notion un database di prova con ogni tipo di proprietà e otto viste, e l'ho osservato in due modi: dall'API (schemi, configurazioni delle viste, come escono i dati) e dall'interfaccia (cosa si può fare con il mouse). Ho poi confrontato con la documentazione di Notion e di Obsidian Bases.

Ogni riga della tabella dice **come l'ho verificata**: *API*, *interfaccia* o *documentazione*. Quello che non ho potuto verificare è in fondo, non è dato per mancante.

## Come ragiona Notion

Lo schema sta nel database: ogni proprietà ha un nome e un tipo (con opzioni, colori, gruppi). Le righe sono pagine. Le **viste** sono configurazioni salvate sopra lo stesso schema: layout, filtri, ordinamenti, raggruppamento, proprietà visibili. È la stessa forma di `properties` e `views` in un file `.base`, quindi il modello regge.

## Matrice

| Funzione di Notion | Verifica | FoxNote oggi | Costo | Valore |
|---|---|---|---|---|
| Tipo **status** a gruppi To-do / In progress / Complete, con colore | API, interfaccia | manca | medio | alto |
| **Colori delle opzioni**; creare un'opzione al volo dalla cella | interfaccia | manca | medio | alto |
| **Più viste per database**, a schede riordinabili, con ricerca | interfaccia | si legge solo la prima | medio | alto |
| **Board**: colonne per stato, corsie per un secondo campo, trascinare una carta cambia solo la proprietà di raggruppamento | API, interfaccia | manca | medio | alto |
| **Editor di filtri**: gruppi And/Or annidati (fino a 3 livelli), operatori per tipo, date relative, barra dei quick filter | API, interfaccia, documentazione | solo nel file, pochi operatori | alto | alto |
| Ordinamento a più livelli; raggruppamento con gruppi comprimibili | API, interfaccia | un solo livello, nessun gruppo | medio | medio-alto |
| **Gestione colonne** da interfaccia: aggiungere, rinominare, cambiare tipo, nascondere, riordinare, bloccare, duplicare, "Display as" | interfaccia | si modifica il `.base` a mano | medio | alto |
| **Date**: intervallo, data con ora, fuso | API | solo data semplice | medio | alto |
| **Calendario** mensile: contatore "senza data", intervalli come barre, ora sull'evento | interfaccia | manca | medio | alto |
| **Timeline** a barre con scala e linea di oggi | interfaccia | manca | alto | medio |
| **Relazioni vere** (a due vie, selettore di pagine) e **sotto-elementi** (relazione su sé stesso) | API, interfaccia | testo `[[nota]]` | alto | alto |
| **Rollup e formule** | API | manca | alto | medio |
| **Calcoli a piè di colonna** (Count, Percent; somma, media, min, max sui numeri) | interfaccia, documentazione | manca | basso-medio | medio |
| **Modifica in blocco** delle righe selezionate; selezione di cella con tastiera | interfaccia | manca | medio | medio |
| **Template di riga** e "New" con valori predefiniti | interfaccia | nuova riga vuota | medio | medio |
| Apertura in **side peek**, center peek o pagina intera | interfaccia | si apre la nota intera | medio | medio |
| Opzioni di layout della tabella: linee verticali, icona di pagina, testo a capo, "Open pages in" | interfaccia | no | basso | basso-medio |
| url, email, telefono; created/edited time; ID univoco con prefisso | API | mancano | basso | basso-medio |
| Lista, galleria con copertina, grafico (colonne, barre, linee, ciambella, numero) | API, interfaccia | mancano | basso-medio | medio-basso |

Nel selettore di layout di Notion compaiono nove layout: Table, Board, Timeline, Calendar, List, Gallery, Chart, Feed, Map.

## Cose da sapere per il formato su file

Ricavate da come Notion serializza i dati.

- **Date**: Notion tiene inizio, fine e "ha l'ora"; l'ora è salvata in UTC. In YAML un intervallo non ha una forma standard: conviene **due proprietà** (inizio e fine), come fa la prassi di Obsidian.
- **Multi-select** → lista YAML. **Relazione** → lista di `[[nota]]`.
- **Rollup e formule si calcolano, non si scrivono.** L'API non ne dà nemmeno il valore, solo un riferimento: vanno calcolati dalla vista a partire dall'indice, mai scritti nel frontmatter.
- **Colori e gruppi delle opzioni** vanno nel `.base`: `options` deve poter essere una lista di oggetti (nome, colore, gruppo) oltre che di stringhe.
- **Una vista di Notion** ha: raggruppamento (proprietà, "per opzione" o "per gruppo", mostra o nascondi i vuoti, ordine), sotto-raggruppamento, proprietà visibili, layout della carta, proprietà della data per calendario e timeline, filtri avanzati annidati, quick filter, ordinamenti. Sono le chiavi da prevedere in `views[]`.
- **Trascinare una carta** scrive solo la proprietà di raggruppamento (verificato: cambia `Stato` e il "modificato" automatico, niente altro). Nella board l'ordine manuale dentro una cella non ha un equivalente su file: si ordina per una proprietà.
- **ID univoco**: l'API lo dà come numero, l'interfaccia lo mostra con il prefisso (`FX-4`). Su file serve un contatore, che con sincronizzazione esterna può collidere: da rimandare.
- **Obsidian** (provato con la 1.14.4): conserva `type`, `options` (anche a oggetti con `color` e `group`), `displayName`, le viste che non conosce (`board`, `cards`) e `subGroupBy` quando riscrive un `.base`. Cambia solo la grafia dei riferimenti (`note.x` → `x`), che FoxNote legge in entrambe le forme. Mostra `displayName` solo se la proprietà è scritta `note.x`. La chiave `sort` esiste anche se la documentazione non la elenca.
- **Vista `board` in Obsidian**: la riconosce come "unknown view type: board" **solo in quella vista**, le altre restano usabili. Attenzione: un `groupBy` **senza `direction`** rende illeggibile l'intero file ("groupBy must be a object"): FoxNote lo scrive sempre con `direction`, ma una board scritta a mano deve averlo.

## Concorrenti locali

- **Logseq** ha una versione con database SQLite come fonte di verità, e per questo si è diviso in due app (file Markdown da una parte, database dall'altra) perdendo la modifica diretta dei file e il sync con Git. Conferma la scelta di FoxNote: Markdown come verità, indice come cache.
- **Anytype** ha set e collezioni con viste griglia, kanban e calendario ancora disomogenee; la sua community chiede timeline, raggruppamenti e formule.
- **Obsidian Bases** ha tabella, cards, list e map; formule e riepiloghi; board e calendario annunciati ma non confermati dalla fonte ufficiale.

## Non verificato

Automazioni e bottoni, "AI Autofill", Connections, Dependencies, dashboard (non è nel selettore di layout), colore condizionale, editor dei template, form (creata ma non osservata) e mappa (richiede un campo luogo). Vanno considerati sconosciuti, non assenti.

## Ordine proposto

1. **2b**: schede di viste, colori delle opzioni, tipo status, board con trascinamento.
2. **2c**: filtri e ordinamenti da interfaccia, salvati nel `.base`, con raggruppamento.
3. **2d**: gestione delle colonne e creazione guidata di un `.base`.
4. **2e**: date con intervallo e ora, calendario e timeline.
5. Dopo: relazioni vere e sotto-elementi, calcoli a piè di colonna, rollup e formule, template di riga, side peek.

## Fonti

- [Views, filters, sorts & groups](https://www.notion.com/en-gb/help/views-filters-and-sorts) (Notion)
- [Database properties](https://notion.com/help/database-properties) (Notion)
- [Buttons e automazioni](https://www.notion.com/es/help/guides/automatically-generate-blocks-pages-with-buttons) (Notion)
- [Bases syntax](https://obsidian.md/help/bases/syntax) (Obsidian)
- [Introducing Bases, v1.9.0](https://obsidian.md/changelog/2025-05-21-desktop-v1.9.0) (Obsidian)
- [Logseq OG (markdown) vs Logseq (DB: sqlite)](https://discuss.logseq.com/t/logseq-og-markdown-vs-logseq-db-sqlite/34608)
- [Sets/Collections v2: richieste della community](https://community.anytype.io/t/what-do-you-want-to-be-added-in-sets-collections-v2/22425) (Anytype)
