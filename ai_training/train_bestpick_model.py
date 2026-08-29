#!/usr/bin/env python3
"""
Pipeline di training offline per l'AI Supervisor del backend.

Obiettivo:
  addestrare un classificatore tabellare (XGBoost) che NON genera nuovi
  mercati, ma valuta i candidati già prodotti dal motore deterministico
  (`apps/backend/src/services/markets.service.ts`) e assegna a ciascuno una
  probabilità di essere il "best pick" corretto rispetto all'esito reale.

Dataset atteso:
  il CSV deve contenere:
    - le 18 feature numeriche nello STESSO identico ordine/semantica definite
      in `apps/backend/src/types/ai.ts` e costruite dal backend tramite
      `apps/backend/src/ai/feature-builder.ts` / `buildCandidateFeatureSets`
    - una colonna `outcome` binaria (0/1), dove 1 indica che il candidato
      valutato si è poi verificato correttamente sul risultato reale.

Flusso:
  1. Carica il CSV e valida schema/colonne.
  2. Esegue train/test split stratificato (20% test, seed fisso 42).
  3. Addestra `xgboost.XGBClassifier`.
  4. Stampa metriche minime di validazione (AUC e accuracy).
  5. Esporta il modello in ONNX con input unico `features` shape [None, 18].
  6. Salva il file ONNX nel percorso passato con `--output`, pronto per essere
     usato dal backend via `AI_SUPERVISOR_MODEL_PATH`.

Esempio:
  python ai_training/train_bestpick_model.py ^
    --input data/bestpick_training.csv ^
    --output apps/backend/models/bestpick-model.onnx
"""

import argparse
from pathlib import Path

import onnx
import onnxmltools
import pandas as pd
import xgboost as xgb
from onnxmltools.convert.common.data_types import FloatTensorType
from sklearn.metrics import accuracy_score, roc_auc_score
from sklearn.model_selection import train_test_split


# Deve restare sincronizzato 1:1 con apps/backend/src/types/ai.ts.
FEATURE_NAMES = [
    "probability",
    "confidence",
    "fairOdds",
    "oddsAttractiveness",
    "spreadVsComplement",
    "marketTypeCode",
    "marketComplexity",
    "expectedGoalsHome",
    "expectedGoalsAway",
    "homeFormScore",
    "awayFormScore",
    "standingsDelta",
    "headToHeadDelta",
    "marketSkew",
    "bookmakersCount",
    "insufficientData",
    "historicalMarketAccuracy",
    "historicalLeagueAccuracy",
]
LABEL_COLUMN = "outcome"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Addestra ed esporta in ONNX il modello AI Supervisor per il best pick."
    )
    parser.add_argument("--input", required=True, help="Percorso del CSV di training etichettato.")
    parser.add_argument(
        "--output",
        default="apps/backend/models/bestpick-model.onnx",
        help="Percorso di output del modello ONNX esportato.",
    )
    return parser.parse_args()


def validate_columns(dataframe: pd.DataFrame) -> None:
    expected_columns = FEATURE_NAMES + [LABEL_COLUMN]
    missing = [column for column in expected_columns if column not in dataframe.columns]
    unexpected_feature_columns = [
        column for column in dataframe.columns if column != LABEL_COLUMN and column not in FEATURE_NAMES
    ]

    if missing:
        raise ValueError(f"CSV non valido: colonne mancanti: {missing}")
    if unexpected_feature_columns:
        raise ValueError(
            "CSV non valido: presenti colonne feature inattese "
            f"(ammesse solo {FEATURE_NAMES} + {LABEL_COLUMN}): {unexpected_feature_columns}"
        )


def main() -> None:
    args = parse_args()
    input_path = Path(args.input)
    output_path = Path(args.output)

    dataframe = pd.read_csv(input_path)
    validate_columns(dataframe)

    # NOTA: si converte esplicitamente in array numpy (senza nomi di colonna)
    # prima di addestrare XGBoost. Se si passa un DataFrame pandas, XGBoost
    # salva i nomi delle colonne originali nel booster e onnxmltools fallisce
    # in conversione (si aspetta i nomi standard "f0".."fN" generati da XGBoost
    # quando riceve un array "anonimo"). Le colonne restano comunque nello
    # STESSO ordine di FEATURE_NAMES, quindi la corrispondenza e' garantita.
    x = dataframe[FEATURE_NAMES].astype("float32").to_numpy()
    y = dataframe[LABEL_COLUMN].astype("int32").to_numpy()

    x_train, x_test, y_train, y_test = train_test_split(
        x,
        y,
        test_size=0.2,
        random_state=42,
        stratify=y,
    )

    model = xgb.XGBClassifier(
        n_estimators=200,
        max_depth=4,
        learning_rate=0.05,
        objective="binary:logistic",
        eval_metric="logloss",
        random_state=42,
    )
    model.fit(x_train, y_train)

    probabilities = model.predict_proba(x_test)[:, 1]
    predictions = (probabilities >= 0.5).astype("int32")
    auc = roc_auc_score(y_test, probabilities)
    accuracy = accuracy_score(y_test, predictions)

    print(f"Test AUC: {auc:.4f}")
    print(f"Test accuracy: {accuracy:.4f}")

    initial_types = [("features", FloatTensorType([None, len(FEATURE_NAMES)]))]
    onnx_model = onnxmltools.convert_xgboost(model, initial_types=initial_types)

    output_path.parent.mkdir(parents=True, exist_ok=True)
    onnxmltools.utils.save_model(onnx_model, str(output_path))

    loaded = onnx.load(output_path)
    output_names = [output.name for output in loaded.graph.output]
    print(f"Modello ONNX salvato in: {output_path}")
    print(f"Output ONNX: {output_names}")


if __name__ == "__main__":
    main()
