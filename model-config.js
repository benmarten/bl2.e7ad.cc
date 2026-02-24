const fs = require('fs');
const path = require('path');

const DEFAULT_MODEL_CONFIG = Object.freeze({
  homeAdv: 1.15,
  formWeight: 0.55,
  powerTilt: 0.04,
  xgRatioCap: 1.6,
});

function numOrDefault(v, d) {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function sanitizeModelConfig(input) {
  const cfg = input || {};
  return {
    homeAdv: clamp(numOrDefault(cfg.homeAdv, DEFAULT_MODEL_CONFIG.homeAdv), 0.8, 1.5),
    formWeight: clamp(numOrDefault(cfg.formWeight, DEFAULT_MODEL_CONFIG.formWeight), 0, 1),
    powerTilt: clamp(numOrDefault(cfg.powerTilt, DEFAULT_MODEL_CONFIG.powerTilt), 0, 0.4),
    xgRatioCap: clamp(numOrDefault(cfg.xgRatioCap, DEFAULT_MODEL_CONFIG.xgRatioCap), 1.1, 4.0),
  };
}

function loadModelConfig(opts = {}) {
  const baseDir = opts.baseDir || __dirname;
  const env = opts.env || process.env;
  const filePath = opts.filePath || path.join(baseDir, 'data', 'current-season', 'model-config.json');
  let fileCfg = {};
  if (fs.existsSync(filePath)) {
    try {
      fileCfg = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch (_) {
      fileCfg = {};
    }
  }
  const merged = {
    ...DEFAULT_MODEL_CONFIG,
    ...sanitizeModelConfig(fileCfg),
  };

  if (env.HOME_ADV !== undefined) merged.homeAdv = numOrDefault(env.HOME_ADV, merged.homeAdv);
  if (env.FORM_WEIGHT !== undefined) merged.formWeight = numOrDefault(env.FORM_WEIGHT, merged.formWeight);
  if (env.POWER_TILT !== undefined) merged.powerTilt = numOrDefault(env.POWER_TILT, merged.powerTilt);
  if (env.XG_RATIO_CAP !== undefined) merged.xgRatioCap = numOrDefault(env.XG_RATIO_CAP, merged.xgRatioCap);
  return sanitizeModelConfig(merged);
}

module.exports = {
  DEFAULT_MODEL_CONFIG,
  loadModelConfig,
  sanitizeModelConfig,
};
