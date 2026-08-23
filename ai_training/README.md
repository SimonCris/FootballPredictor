# AI Supervisor

L'**AI Supervisor** non ricalcola il pronostico della partita e non sostituisce il motore statistico principale: valuta invece i **candidati di mercato già prodotti** da `apps/backend/src/services/markets.service.ts` e sceglie il `bestPick` finale con un modello tabellare esportato in **ONNX**.

## Cosa fa / cosa non fa

- **Fa:** prende in input feature già calcolabili dal `Prediction` finale (`buildCandidateFeatureSets`) e assegna uno score a ogni candidato.
- **Non fa:** non contatta provider esterni, non ricostruisce i mercati, non cambia le probabilità 1X2/Over-Under/BTTS già calcolate.
- **Fail-safe:** se `AI_SUPERVISOR_ENABLED=false`, il modello ONNX manca o `onnxruntime-node` non è installato, il backend usa automaticamente il best-pick deterministico storico senza cambiare comportamento.

## Come costruire il CSV di training

Per ogni match storico servono:

1. il `Prediction` già calcolato dal backend;
2. i candidati prodotti da `buildMarketCandidates(...)`;
3. le feature prodotte da `apps/backend/src/ai/feature-builder.ts` (`buildCandidateFeatureSets`);
4. una colonna finale `outcome`:
   - `1` se quel candidato si è poi verificato sul risultato reale;
   - `0` altrimenti.

Le 16 colonne feature devono restare **esattamente** nello stesso ordine definito in:

- `apps/backend/src/types/ai.ts`
- `apps/backend/src/ai/feature-builder.ts`
- `ai_training/train_bestpick_model.py`

## Training del modello reale

```powershell
pip install -r ai_training\requirements.txt
python ai_training\train_bestpick_model.py --input <training.csv> --output apps\backend\models\bestpick-model.onnx
```

Lo script stampa AUC, accuracy e i nomi degli output ONNX generati.

## Abilitazione nel backend

In `apps/backend/.env`:

```dotenv
AI_SUPERVISOR_ENABLED=true
AI_SUPERVISOR_MODEL_PATH=models/bestpick-model.onnx
```

Con `NODE_ENV=development`, il backend aggiunge anche `prediction.aiSupervisor` per mostrare score AI, fallback e alternative valutate.

## Modello dummy per test integrazione

Per avere subito un file ONNX di esempio (non addestrato, solo fixture di wiring):

```powershell
python scripts\create_dummy_onnx_model.py
```

Questo genera `apps/backend/models/bestpick-model.onnx`. Il modello reale, invece, va sempre prodotto con `train_bestpick_model.py`.
