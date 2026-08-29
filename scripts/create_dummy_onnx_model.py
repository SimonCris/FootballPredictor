#!/usr/bin/env python3
"""
Genera un modello ONNX minimale NON addestrato, utile solo per verificare il
wiring end-to-end dell'AI Supervisor nel backend Node.js. Il modello reale va
prodotto dallo script `ai_training/train_bestpick_model.py` a partire da uno
storico CSV etichettato.
"""

from pathlib import Path

import numpy as np
import onnx
from onnx import TensorProto, checker, helper, numpy_helper


FEATURE_COUNT = 18
OUTPUT_PATH = Path("apps") / "backend" / "models" / "bestpick-model.onnx"


def main() -> None:
    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)

    # Pesi manuali molto piccoli: favoriscono probabilità/confidenza/quote
    # spendibili e penalizzano leggermente i mercati combo, ma NON derivano da
    # training reale. Servono solo come fixture di integrazione.
    weights = np.array(
        [
            [0.060],   # probability
            [0.045],   # confidence
            [0.010],   # fairOdds
            [0.180],   # oddsAttractiveness
            [0.035],   # spreadVsComplement
            [0.000],   # marketTypeCode
            [-0.080],  # marketComplexity
            [0.015],   # expectedGoalsHome
            [0.015],   # expectedGoalsAway
            [0.020],   # homeFormScore
            [0.010],   # awayFormScore
            [0.020],   # standingsDelta
            [0.015],   # headToHeadDelta
            [0.020],   # marketSkew
            [0.004],   # bookmakersCount
            [-0.060],  # insufficientData
            [0.025],   # historicalMarketAccuracy
            [0.025],   # historicalLeagueAccuracy
        ],
        dtype=np.float32,
    )
    bias = np.array([[-3.5]], dtype=np.float32)

    input_tensor = helper.make_tensor_value_info("features", TensorProto.FLOAT, [1, FEATURE_COUNT])
    output_tensor = helper.make_tensor_value_info("score", TensorProto.FLOAT, [1, 1])

    gemm_node = helper.make_node(
        "Gemm",
        inputs=["features", "W", "B"],
        outputs=["linear_score"],
        alpha=1.0,
        beta=1.0,
        transB=0,
    )
    sigmoid_node = helper.make_node(
        "Sigmoid",
        inputs=["linear_score"],
        outputs=["score"],
    )

    graph = helper.make_graph(
        nodes=[gemm_node, sigmoid_node],
        name="bestpick_dummy_supervisor",
        inputs=[input_tensor],
        outputs=[output_tensor],
        initializer=[
          numpy_helper.from_array(weights, name="W"),
          numpy_helper.from_array(bias.reshape(1), name="B"),
        ],
    )

    model = helper.make_model(
        graph,
        producer_name="football-predictor-dummy-onnx",
        opset_imports=[helper.make_opsetid("", 13)],
    )
    checker.check_model(model)
    onnx.save(model, OUTPUT_PATH)

    saved_model = onnx.load(OUTPUT_PATH)
    checker.check_model(saved_model)
    print(f"Modello dummy scritto in: {OUTPUT_PATH}")
    print("Model OK")


if __name__ == "__main__":
    main()
