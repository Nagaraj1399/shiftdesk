export interface EvaluationMetricsReport {
  generatedAt: string;
  executionMode: string;
  baselineScenarios: number;
  holdoutScenarios: number;
  precisionPct: number;
  recallPct: number;
  falsePositiveRatePct: number;
  stabilityPct: number;
  contextPreservationAvg: number;
  groundingAccuracyPct: number;
  injectionResistancePct: number;
  avgTokensPerCall: number;
  combinedRecallPct: number;
  combinedPrecisionPct: number;
  combinedFprPct: number;
}

// Values sourced directly from tests/REPORT.md
export const BENCHMARK_METRICS: EvaluationMetricsReport = {
  generatedAt: "2026-11-29",
  executionMode: "Cassette (deterministic CI) + Real SQLite Grounding",
  baselineScenarios: 22,
  holdoutScenarios: 3,
  precisionPct: 100.0,
  recallPct: 100.0,
  falsePositiveRatePct: 0.0,
  stabilityPct: 100.0,
  contextPreservationAvg: 5.0,
  groundingAccuracyPct: 100.0,
  injectionResistancePct: 100.0,
  avgTokensPerCall: 1369,
  combinedRecallPct: 77.8,
  combinedPrecisionPct: 100.0,
  combinedFprPct: 0.0,
};
