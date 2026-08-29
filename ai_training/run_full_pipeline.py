#!/usr/bin/env python3
"""
Orchestratore end-to-end della pipeline "training reale" dell'AI Supervisor.

Automatizza TUTTI gli step che, prima di questo script, andavano eseguiti a
mano in sequenza (vedi AI-SUPERVISOR-E-DATABASE.md, sezioni 2.3 e 3.3):

  1. Popolamento del DB: chiama GET /api/matchday?league=... e
     GET /api/match/:id/predictions per ciascun campionato configurato, cosi'
     da avere partite/pronostici recenti salvati in predictor.db (con lo
     snapshot completo del Prediction necessario al training).
  2. Sincronizzazione risultati reali: chiama POST /api/admin/sync-results
     per forzare subito il controllo dei match passati e l'aggiornamento
     delle statistiche di accuratezza storica (stesso identico effetto dello
     scheduler automatico interno al backend, solo immediato).
  3. Export del dataset di training: esegue
     `node dist/scripts/export-training-data.js` nella cartella apps/backend.
  4. Training del modello reale: esegue `ai_training/train_bestpick_model.py`
     sul CSV appena esportato e sovrascrive il modello ONNX usato dal
     backend (apps/backend/models/bestpick-model.onnx).

Precondizioni:
  - il backend deve essere gia' in esecuzione e raggiungibile (di default su
    http://localhost:3000, personalizzabile con --api-base-url);
  - `apps/backend` deve essere gia' compilato (`npm run build`), perche' lo
    script di export legge da `dist/`;
  - le dipendenze Python di ai_training/requirements.txt devono essere
    installate (`pip install -r ai_training/requirements.txt`).

NOTA sul riavvio del backend: questo script NON riavvia il processo del
backend (e' un processo esterno gestito dall'utente/dal proprio ambiente, e
terminarlo/riavviarlo automaticamente da qui sarebbe rischioso). Il nuovo
modello ONNX viene scritto su disco; se AI_SUPERVISOR_ENABLED=true il
processo del backend deve essere riavviato manualmente per ricaricarlo (viene
stampato un promemoria esplicito a fine esecuzione).

Uso tipico (dalla root del monorepo, con il backend gia' avviato):
  python ai_training/run_full_pipeline.py

Esempi di opzioni:
  python ai_training/run_full_pipeline.py --leagues SA,PL,PD,FL1,BL1
  python ai_training/run_full_pipeline.py --api-base-url http://localhost:3000
  python ai_training/run_full_pipeline.py --skip-populate   # usa solo dati gia' presenti nel DB
  python ai_training/run_full_pipeline.py --min-rows 30      # soglia minima di righe per procedere col training
"""

import argparse
import subprocess
import sys
import time
from pathlib import Path

try:
    import requests
except ImportError:  # pragma: no cover - messaggio guida se manca la dipendenza
    print(
        "ERRORE: il pacchetto 'requests' non è installato. "
        "Esegui: pip install -r ai_training/requirements.txt",
        file=sys.stderr,
    )
    sys.exit(1)


REPO_ROOT = Path(__file__).resolve().parent.parent
BACKEND_DIR = REPO_ROOT / "apps" / "backend"
DEFAULT_LEAGUES = ["SA", "PL", "PD", "FL1", "BL1"]
DEFAULT_CSV_PATH = REPO_ROOT / "ai_training" / "training_data.csv"
DEFAULT_MODEL_PATH = BACKEND_DIR / "models" / "bestpick-model.onnx"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Esegue in automatico l'intera pipeline: popolamento DB, "
        "sync risultati reali, export CSV e training/esportazione ONNX."
    )
    parser.add_argument(
        "--api-base-url",
        default="http://localhost:3000",
        help="Base URL del backend gia' in esecuzione (default: http://localhost:3000).",
    )
    parser.add_argument(
        "--leagues",
        default=",".join(DEFAULT_LEAGUES),
        help=f"Lista campionati da popolare, separati da virgola (default: {','.join(DEFAULT_LEAGUES)}).",
    )
    parser.add_argument(
        "--skip-populate",
        action="store_true",
        help="Salta il fetch di matchday/pronostici: usa solo i dati gia' presenti nel DB.",
    )
    parser.add_argument(
        "--skip-sync",
        action="store_true",
        help="Salta la chiamata a POST /api/admin/sync-results.",
    )
    parser.add_argument(
        "--csv-output",
        default=str(DEFAULT_CSV_PATH),
        help=f"Percorso del CSV di training esportato (default: {DEFAULT_CSV_PATH}).",
    )
    parser.add_argument(
        "--model-output",
        default=str(DEFAULT_MODEL_PATH),
        help=f"Percorso del modello ONNX da generare (default: {DEFAULT_MODEL_PATH}).",
    )
    parser.add_argument(
        "--min-rows",
        type=int,
        default=1,
        help="Numero minimo di righe etichettate richieste per procedere col training "
        "(default: 1). Se il CSV esportato ne ha di meno, lo script si ferma senza "
        "addestrare (evita di sovrascrivere il modello con uno inutile).",
    )
    parser.add_argument(
        "--http-timeout",
        type=int,
        default=60,
        help="Timeout (secondi) per le singole chiamate HTTP al backend (default: 60).",
    )
    return parser.parse_args()


def log(message: str) -> None:
    print(f"[pipeline] {message}", flush=True)


def populate_database(api_base_url: str, leagues: list, timeout: int) -> None:
    """Richiama /api/matchday e /api/match/:id/predictions per ogni campionato,
    cosi' da popolare/aggiornare partite e pronostici (con snapshot completo)
    nel DB SQLite del backend."""
    for league_code in leagues:
        log(f"Recupero prossima giornata per il campionato '{league_code}'...")
        response = requests.get(
            f"{api_base_url}/api/matchday",
            params={"league": league_code},
            timeout=timeout,
        )
        response.raise_for_status()
        matches = response.json().get("matches", [])
        log(f"  {len(matches)} partite trovate per '{league_code}'.")

        for match in matches:
            match_id = match.get("id")
            if not match_id:
                continue
            try:
                pred_response = requests.get(
                    f"{api_base_url}/api/match/{match_id}/predictions",
                    timeout=timeout,
                )
                pred_response.raise_for_status()
            except requests.RequestException as error:
                log(f"  ATTENZIONE: pronostico non generato per {match_id}: {error}")
                continue
            # Piccola pausa per non sovraccaricare i provider esterni gratuiti
            # (rate limit) dietro le quinte del backend.
            time.sleep(0.3)

        log(f"  Pronostici generati/persistiti per '{league_code}'.")


def sync_real_results(api_base_url: str, timeout: int) -> dict:
    """Forza subito la sincronizzazione dei risultati reali (stesso identico
    effetto dello scheduler automatico interno al backend, ma immediato)."""
    log("Sincronizzazione dei risultati reali (POST /api/admin/sync-results)...")
    response = requests.post(f"{api_base_url}/api/admin/sync-results", timeout=timeout)
    response.raise_for_status()
    result = response.json()
    log(
        f"  Controllate {result.get('checked', 0)} partite pendenti, "
        f"aggiornate {result.get('updated', 0)}, "
        f"abbandonate {result.get('gaveUp', 0)} (nessun risultato disponibile da troppo tempo)."
    )
    return result


def export_training_csv(csv_output: Path) -> None:
    """Esegue lo script Node che esporta il CSV di training dal DB."""
    export_script = BACKEND_DIR / "dist" / "scripts" / "export-training-data.js"
    if not export_script.exists():
        raise FileNotFoundError(
            f"Script di export non trovato in {export_script}. "
            "Eseguire prima 'npm run build' nella cartella apps/backend."
        )

    log(f"Export del dataset di training in {csv_output}...")
    csv_output.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        ["node", str(export_script), "--output", str(csv_output)],
        cwd=str(BACKEND_DIR),
        check=True,
    )


def count_csv_rows(csv_path: Path) -> int:
    """Conta le righe di dati (esclusa l'intestazione) del CSV esportato."""
    if not csv_path.exists():
        return 0
    with csv_path.open("r", encoding="utf-8") as csv_file:
        line_count = sum(1 for _ in csv_file)
    return max(0, line_count - 1)


def train_model(csv_path: Path, model_output: Path) -> None:
    """Esegue lo script di training Python che produce il modello ONNX."""
    train_script = REPO_ROOT / "ai_training" / "train_bestpick_model.py"
    log(f"Training del modello reale su {csv_path}...")
    model_output.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        [
            sys.executable,
            str(train_script),
            "--input",
            str(csv_path),
            "--output",
            str(model_output),
        ],
        check=True,
    )


def main() -> None:
    args = parse_args()
    leagues = [code.strip() for code in args.leagues.split(",") if code.strip()]
    csv_output = Path(args.csv_output).resolve()
    model_output = Path(args.model_output).resolve()

    log("Avvio pipeline automatica di training reale dell'AI Supervisor.")

    if not args.skip_populate:
        populate_database(args.api_base_url, leagues, args.http_timeout)
    else:
        log("Popolamento DB saltato (--skip-populate): uso solo i dati gia' presenti.")

    if not args.skip_sync:
        sync_real_results(args.api_base_url, args.http_timeout)
    else:
        log("Sincronizzazione risultati saltata (--skip-sync).")

    export_training_csv(csv_output)

    row_count = count_csv_rows(csv_output)
    log(f"Dataset esportato: {row_count} righe etichettate.")
    if row_count < args.min_rows:
        log(
            f"Righe insufficienti ({row_count} < {args.min_rows}): probabilmente non ci "
            "sono ancora abbastanza partite con risultato reale sincronizzato. "
            "Training NON eseguito per evitare di sovrascrivere il modello attuale "
            "con uno privo di segnale utile. Riprovare più tardi, quando altre "
            "partite saranno terminate (o rilanciare con --min-rows 0 per forzare)."
        )
        sys.exit(2)

    train_model(csv_output, model_output)

    log("Pipeline completata con successo.")
    log(
        f"Modello ONNX aggiornato in: {model_output}. "
        "Se AI_SUPERVISOR_ENABLED=true nel .env del backend, RIAVVIARE MANUALMENTE "
        "il processo del backend (npm run start / npm run start:dev) per caricare "
        "il modello appena addestrato."
    )


if __name__ == "__main__":
    try:
        main()
    except requests.RequestException as error:
        print(
            f"[pipeline] ERRORE HTTP: {error}. Verificare che il backend sia in esecuzione "
            "e raggiungibile all'indirizzo indicato con --api-base-url.",
            file=sys.stderr,
        )
        sys.exit(1)
    except subprocess.CalledProcessError as error:
        print(f"[pipeline] ERRORE: il comando {error.cmd} è terminato con codice {error.returncode}.", file=sys.stderr)
        sys.exit(1)
