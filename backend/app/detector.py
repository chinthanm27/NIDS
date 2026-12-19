"""Behavioural anomaly detector.

Each device gets its own learned baseline (mean / spread of windowed flow
features). Live windows are standardised against that baseline and scored by an
IsolationForest trained only on baseline windows. A window is flagged when the
forest score crosses a threshold calibrated on the baseline distribution AND at
least one triggering feature is >= 4 sigma *above* baseline, so the explanation always has a concrete,
measurable cause. Isolation forests saturate on values far outside the training range, so a
z-score guardrail also flags any single triggering feature >= 8 sigma above baseline.
"""
from __future__ import annotations

from collections import defaultdict, deque
from dataclasses import dataclass

import numpy as np
from sklearn.ensemble import IsolationForest

FEATURES = [
    "connections",
    "bytes_out",
    "bytes_in",
    "distinct_ports",
    "distinct_destinations",
    "external_ratio",
    "ssh_attempts",
    "avg_packet_size",
]
MIN_DEVICE_SAMPLES = 20  # fewer than this is not a baseline; fall back to the pooled one
# Receiving a lot of data (and the large packets that come with it) is ordinary use, so these features inform
# the forest and the explanation but cannot raise an alert on their own.
CONTEXT_FEATURES = {"bytes_in", "avg_packet_size"}
TRIGGERS = np.array([f not in CONTEXT_FEATURES for f in FEATURES])
# Smallest spread assumed per feature, however quiet the baseline was (byte counts are in log space; a
# download's acknowledgements alone raise outbound bytes by several e-folds; opening one web page makes 50-100
# connections to about 20 hosts, while scans and brute force stand out in ports, destinations and login attempts).
SPREADS = {"connections": 20.0, "distinct_destinations": 3.0, "avg_packet_size": 200.0, "bytes_in": 1.5, "bytes_out": 1.1}
MIN_SPREAD = np.array([SPREADS.get(f, 0.5) for f in FEATURES])
# A short baseline has not seen everyday bursts yet, so assume these
# wider spreads at first and shrink them to MIN_SPREAD as a device's baseline approaches FULL_SAMPLES.
EARLY_SPREADS = {"distinct_destinations": 6.0, "distinct_ports": 1.5}
EARLY_SPREAD = np.array([max(EARLY_SPREADS.get(f, 0.0), m) for f, m in zip(FEATURES, MIN_SPREAD)])
FULL_SAMPLES = 180
MAX_SAMPLES = 900  # most recent windows kept per device
LOG_FEATURES = {"bytes_out", "bytes_in"}
LABELS = {
    "connections": "Connections",
    "bytes_out": "Outbound bytes",
    "bytes_in": "Inbound bytes",
    "distinct_ports": "Distinct destination ports",
    "distinct_destinations": "Distinct destinations",
    "external_ratio": "External traffic ratio",
    "ssh_attempts": "SSH/Telnet attempts",
    "avg_packet_size": "Average packet size",
}


def to_model_space(raw: dict[str, float]) -> np.ndarray:
    return np.array(
        [np.log1p(raw[f]) if f in LOG_FEATURES else raw[f] for f in FEATURES], dtype=float
    )


def from_model_space(name: str, value: float) -> float:
    return float(np.expm1(value)) if name in LOG_FEATURES else float(value)


@dataclass
class Score:
    raw: float
    risk: float
    z: np.ndarray
    flagged: bool


class Detector:
    name = "IsolationForest + z-score guardrail over per-device baselines"

    def __init__(self, seed: int = 7, quantile: float = 0.995):
        self.seed = seed
        self.quantile = quantile
        self.samples: dict[str, deque[np.ndarray]] = defaultdict(lambda: deque(maxlen=MAX_SAMPLES))
        self.spreads: dict[str, np.ndarray] = {}
        self.stats: dict[str, tuple[np.ndarray, np.ndarray]] = {}
        self.global_stats: tuple[np.ndarray, np.ndarray] | None = None
        self.model: IsolationForest | None = None
        self.threshold = 0.0
        self.scale = 1.0
        self.ready = False
        self.trained_samples = 0

    def observe(self, device_id: str, vec: np.ndarray) -> None:
        self.samples[device_id].append(vec)

    @property
    def collected(self) -> int:
        return sum(len(v) for v in self.samples.values())

    def _floor(self, device_id: str, mean: np.ndarray, std: np.ndarray) -> np.ndarray:
        return np.maximum(std, np.maximum(0.1 * np.abs(mean), self.spreads.get(device_id, EARLY_SPREAD)))

    def _z(self, device_id: str, x: np.ndarray) -> np.ndarray:
        """One-sided z-scores: only *increases* over baseline are suspicious. A quiet device is
        not an intrusion signal (offline devices are tracked separately)."""
        mean, std = self.stats.get(device_id) or self.global_stats  # type: ignore[misc]
        return np.maximum((x - mean) / self._floor(device_id, mean, std), 0.0)

    def fit(self) -> None:
        """(Re)build every baseline from the samples collected so far."""
        if not self.samples:
            raise ValueError("no baseline samples collected")
        stacked = []
        for device_id, rows in self.samples.items():
            arr = np.vstack(rows)
            if len(rows) >= MIN_DEVICE_SAMPLES:
                self.stats[device_id] = (arr.mean(0), arr.std(0))
                early = max(0.0, 1.0 - len(rows) / FULL_SAMPLES)
                self.spreads[device_id] = MIN_SPREAD + early * (EARLY_SPREAD - MIN_SPREAD)
            stacked.append(arr)
        everything = np.vstack(stacked)
        self.global_stats = (everything.mean(0), everything.std(0))
        z = np.vstack(
            [np.vstack([self._z(d, r) for r in rows]) for d, rows in self.samples.items()]
        )
        self.model = IsolationForest(n_estimators=120, random_state=self.seed).fit(z)
        raw = -self.model.score_samples(z)
        self.threshold = float(np.quantile(raw, self.quantile))
        self.scale = float(raw.std() + 1e-6)
        self.trained_samples = int(z.shape[0])
        self.ready = True

    def score(self, device_ids: list[str], vectors: list[np.ndarray]) -> list[Score]:
        assert self.model is not None
        z = np.vstack([self._z(d, v) for d, v in zip(device_ids, vectors)])
        raw = -self.model.score_samples(z)
        out = []
        for i, r in enumerate(raw):
            zmax = float(np.max(z[i][TRIGGERS]))
            forest_risk = 100.0 / (1.0 + np.exp(-(r - self.threshold) / self.scale))  # 50 at the forest threshold
            z_risk = 100.0 * (1.0 - np.exp(-max(0.0, zmax - 3.0) / 8.0)) * 0.95 + (5.0 if zmax >= 8 else 0.0)
            risk = float(min(99.0, max(forest_risk, z_risk)))
            flagged = bool(zmax >= 4.0 and (r > self.threshold or zmax >= 8.0))
            out.append(Score(raw=float(r), risk=round(risk, 1), z=z[i], flagged=flagged))
        return out

    def baseline(self, device_id: str) -> np.ndarray:
        mean, _ = self.stats.get(device_id) or self.global_stats  # type: ignore[misc]
        return mean
