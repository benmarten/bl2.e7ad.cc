# Backtest & Tuning (2. Bundesliga)

Generated: 2026-02-24T16:04:52.526Z
Seasons: 30
Objective: min(1.000*logLoss + 0.100*rankMae + 0.350*ECE - 0.030*BalancedHit - 0.020*Pairwise - 0.020*Spearman - 0.015*Top3Hit)
Ranking rounds for rank metrics: 10-30

## Best Config

```json
{
  "homeAdv": 1.15,
  "formWeight": 0.55,
  "powerTilt": 0.04,
  "xgRatioCap": 1.6,
  "momentumWeight": 0,
  "momentumWindow": 5
}
```

- LogLoss: 1.0608
- Brier: 0.2135
- Top-1 Trefferquote (roh): 44.4%
- Balanced Trefferquote: 36.9%
- ECE (Kalibrierung): 0.0110
- Spearman (Tabellenrang): 0.832
- Pairwise-Order-Accuracy: 84.2%
- Top3-Set-Hit: 73.3%
- Rank MAE: 2.148
- Score: 1.2239

## Top 10

| # | HomeAdv | Form | Tilt | Cap | MomW | MomN | LogLoss | Brier | HitRate | BalancedHit | ECE | Spearman | Pairwise | Top3Hit | RankMAE | Score |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 1.15 | 0.55 | 0.04 | 1.60 | 0.00 | 5 | 1.0608 | 0.2135 | 44.4% | 36.9% | 0.0110 | 0.832 | 84.2% | 73.3% | 2.148 | 1.2239 |
| 2 | 1.15 | 0.55 | 0.04 | 2.00 | 0.00 | 5 | 1.0608 | 0.2135 | 44.4% | 36.9% | 0.0110 | 0.832 | 84.2% | 73.3% | 2.148 | 1.2239 |
| 3 | 1.15 | 0.55 | 0.04 | 2.40 | 0.00 | 5 | 1.0608 | 0.2135 | 44.4% | 36.9% | 0.0110 | 0.832 | 84.2% | 73.3% | 2.148 | 1.2239 |
| 4 | 1.12 | 0.55 | 0.04 | 1.60 | 0.00 | 5 | 1.0626 | 0.2139 | 44.2% | 37.7% | 0.0121 | 0.832 | 84.2% | 73.2% | 2.149 | 1.2260 |
| 5 | 1.12 | 0.55 | 0.04 | 2.00 | 0.00 | 5 | 1.0626 | 0.2139 | 44.2% | 37.7% | 0.0121 | 0.832 | 84.2% | 73.2% | 2.149 | 1.2260 |
| 6 | 1.12 | 0.55 | 0.04 | 2.40 | 0.00 | 5 | 1.0626 | 0.2139 | 44.2% | 37.7% | 0.0121 | 0.832 | 84.2% | 73.2% | 2.149 | 1.2260 |
| 7 | 1.18 | 0.55 | 0.04 | 1.60 | 0.00 | 5 | 1.0604 | 0.2134 | 45.2% | 37.0% | 0.0196 | 0.832 | 84.2% | 73.1% | 2.149 | 1.2267 |
| 8 | 1.18 | 0.55 | 0.04 | 2.00 | 0.00 | 5 | 1.0604 | 0.2134 | 45.2% | 37.0% | 0.0196 | 0.832 | 84.2% | 73.1% | 2.149 | 1.2267 |
| 9 | 1.18 | 0.55 | 0.04 | 2.40 | 0.00 | 5 | 1.0604 | 0.2134 | 45.2% | 37.0% | 0.0196 | 0.832 | 84.2% | 73.1% | 2.149 | 1.2267 |
| 10 | 1.10 | 0.55 | 0.04 | 1.60 | 0.00 | 5 | 1.0646 | 0.2144 | 44.0% | 38.2% | 0.0144 | 0.832 | 84.2% | 73.3% | 2.149 | 1.2286 |

## Leave-One-Season-Out (Out-of-Sample)

- Folds: 30
- LogLoss: 1.0608
- Brier: 0.2135
- Top-1 Trefferquote (roh): 44.4%
- Balanced Trefferquote: 36.9%
- ECE (Kalibrierung): 0.0110
- Spearman (Tabellenrang): 0.832
- Pairwise-Order-Accuracy: 84.2%
- Top3-Set-Hit: 73.3%
- Rank MAE: 2.148
- Score: 1.2239

Most selected configs in folds:
- 30x -> homeAdv=1.15, form=0.55, tilt=0.04, cap=1.60

## Train/Test Split (Chronologisch)

- Train-Saisons: 24 (2bundesliga-1993-1994.json .. 2bundesliga-2017-2018.json)
- Test-Saisons: 6 (2bundesliga-2018-2019.json .. 2bundesliga-2024-2025.json)
- Gewählte Konfiguration (auf Train): homeAdv=1.15, form=0.55, tilt=0.04, cap=1.60, momW=0.00, momN=5
- Train-Score: 1.2263 | Test-Score: 1.2150
- Test LogLoss: 1.0639 | Brier: 0.2139 | BalancedHit: 37.1% | ECE: 0.0084 | RankMAE: 2.031

## Walk-Forward Validation

- Folds: 18 | minTrain=12, horizon=1, step=1
- Out-of-sample Score: 1.2423 | LogLoss: 1.0717 | Brier: 0.2161 | BalancedHit: 36.7% | ECE: 0.0543 | RankMAE: 2.071
Häufigste Konfigurationen über Folds:
- 11x -> homeAdv=1.18, form=0.55, tilt=0.04, cap=1.60, momW=0.00, momN=5
- 7x -> homeAdv=1.15, form=0.55, tilt=0.04, cap=1.60, momW=0.00, momN=5

Saved `data/current-season/model-config.json` for runtime usage.
