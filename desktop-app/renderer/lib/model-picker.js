/**
 * Flatten Cursor.models.list() into a compact picker (one row per model, IDE-style).
 */
const HRCModelPicker = (() => {
  function defaultParamsForModel(model) {
    const parameters = Array.isArray(model.parameters) ? model.parameters : [];
    const params = [];
    for (const param of parameters) {
      const values = param?.values || [];
      if (!values.length || !param?.id) continue;
      const chosen =
        values.find((v) => v?.isDefault)?.value ??
        values.find((v) => v?.value)?.value;
      if (chosen) params.push({ id: param.id, value: chosen });
    }
    return params.length ? params : undefined;
  }

  function normalizeParams(params) {
    if (!Array.isArray(params) || !params.length) return [];
    return params
      .filter((p) => p && typeof p.id === "string" && typeof p.value === "string")
      .map((p) => ({ id: p.id.trim(), value: p.value.trim() }))
      .sort((a, b) => a.id.localeCompare(b.id) || a.value.localeCompare(b.value));
  }

  /** Composer-style: only fast toggles between variants, same displayName on each. */
  function isFastOnlyModel(model) {
    const variants = Array.isArray(model.variants) ? model.variants : [];
    if (variants.length !== 2) return false;
    return variants.every((variant) => {
      const params = normalizeParams(variant.params);
      return params.length === 1 && params[0].id === "fast";
    });
  }

  function buildOptionLabel(baseLabel, params, { fastVariant = false } = {}) {
    if (fastVariant && !/fast/i.test(baseLabel)) {
      return `${baseLabel} · Fast`;
    }
    return baseLabel;
  }

  function dedupeOptions(options) {
    const seen = new Map();
    for (const opt of options) {
      const key = optionKey(opt);
      const existing = seen.get(key);
      if (!existing || opt.isDefault) seen.set(key, opt);
    }
    return [...seen.values()];
  }

  function flattenModels(models) {
    const options = [];
    for (const model of models || []) {
      if (!model?.id) continue;
      const baseLabel = model.displayName || model.id;
      const baseDescription = model.description || "";
      const variants = Array.isArray(model.variants) ? model.variants : [];

      if (isFastOnlyModel(model)) {
        for (const variant of variants) {
          const params = normalizeParams(variant.params);
          const isFast = params.some((p) => p.id === "fast" && p.value === "true");
          options.push({
            id: model.id,
            params: params.length ? params : undefined,
            label: buildOptionLabel(baseLabel, params, { fastVariant: isFast }),
            description: baseDescription,
            isDefault: Boolean(variant.isDefault),
          });
        }
        continue;
      }

      const defaultVariant = variants.find((v) => v.isDefault) || variants[0];
      const params = defaultVariant?.params?.length
        ? normalizeParams(defaultVariant.params)
        : defaultParamsForModel(model);

      options.push({
        id: model.id,
        params: params?.length ? params : undefined,
        label: buildOptionLabel(baseLabel, params),
        description: baseDescription,
        isDefault: true,
      });
    }
    return dedupeOptions(options);
  }

  function optionKey(option) {
    const params = normalizeParams(option?.params);
    return JSON.stringify({ id: option?.id || "", params });
  }

  function modelKey(model) {
    if (!model?.id) return "";
    return JSON.stringify({ id: model.id, params: normalizeParams(model.params) });
  }

  function modelsMatch(a, b) {
    return modelKey(a) === modelKey(b);
  }

  function toSelection(option) {
    if (!option?.id) return null;
    const params = normalizeParams(option.params);
    return params.length ? { id: option.id, params } : { id: option.id };
  }

  function resolveSelection(options, saved) {
    if (!options.length) return null;
    if (saved?.id) {
      const match = options.find((opt) => modelsMatch(toSelection(opt), saved));
      if (match) return toSelection(match);
    }
    const fallback = options.find((opt) => opt.isDefault) || options[0];
    return toSelection(fallback);
  }

  return {
    flattenModels,
    optionKey,
    modelKey,
    modelsMatch,
    toSelection,
    resolveSelection,
  };
})();

if (typeof globalThis !== "undefined") {
  globalThis.HRCModelPicker = HRCModelPicker;
}
