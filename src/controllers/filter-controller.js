const { getInstance } = require('../db/postgres-client');

const VALID_TYPES = ['omop', 'attributes', 'cancers', 'concepts'];
// DeepPhe gives an attribute value to a cancer or to one of its tumors.
const VALID_LEVELS = ['cancer', 'tumor'];

/**
 * Validate a single filter item: { type, class, instances[, level] }, { noneOf: [{ type, class[, level] }] },
 * or { anyOf: [such items] }.
 * @param {Object} item
 * @param {string} path - where the item is in the request (for error messages)
 * @returns {string|null} error message or null if valid
 */
function validateFilterItem(item, path) {
  if (!item || typeof item !== 'object') {
    return `${path} must be an object`;
  }
  if (item.anyOf !== undefined) {
    if (!Array.isArray(item.anyOf) || item.anyOf.length === 0) {
      return `${path}.anyOf must be a non-empty array`;
    }
    if (item.noneOf !== undefined) {
      return `${path} must not have both anyOf and noneOf`;
    }
    // Neither can be applied together with anyOf, so say so instead of ignoring it.
    if (['type', 'class', 'instances', 'level'].some((key) => item[key] !== undefined)) {
      return `${path} must have either anyOf or type, class and instances`;
    }
    for (let i = 0; i < item.anyOf.length; i++) {
      const partPath = `${path}.anyOf[${i}]`;
      if (item.anyOf[i] && item.anyOf[i].anyOf !== undefined) {
        return `${partPath} must not have an anyOf of its own`;
      }
      const err = validateFilterItem(item.anyOf[i], partPath);
      if (err) {
        return err;
      }
    }
    return null;
  }
  if (item.noneOf !== undefined) {
    if (!Array.isArray(item.noneOf) || item.noneOf.length === 0) {
      return `${path}.noneOf must be a non-empty array`;
    }
    if (['type', 'class', 'instances', 'level'].some((key) => item[key] !== undefined)) {
      return `${path} must have either noneOf or type, class and instances`;
    }
    for (let i = 0; i < item.noneOf.length; i++) {
      const err = validateNoneOfPart(item.noneOf[i], `${path}.noneOf[${i}]`);
      if (err) {
        return err;
      }
    }
    return null;
  }
  const err = validateFilterClass(item, path);
  if (err) {
    return err;
  }
  if (!Array.isArray(item.instances) || item.instances.length === 0) {
    return `${path}.instances must be a non-empty array`;
  }
  return validateFilterLevel(item, path);
}

// One class of a noneOf. It asks about the whole class, so anything narrower than that is refused
// instead of ignored.
function validateNoneOfPart(part, path) {
  if (!part || typeof part !== 'object') {
    return `${path} must be an object`;
  }
  const extraKey = ['anyOf', 'noneOf', 'instances'].find((key) => part[key] !== undefined);
  if (extraKey) {
    return `${path} must not have ${extraKey}: a noneOf takes only type, class and level`;
  }
  return validateFilterClass(part, path) || validateFilterLevel(part, path);
}

function validateFilterClass(item, path) {
  if (!VALID_TYPES.includes(item.type)) {
    return `${path}.type must be one of: ${VALID_TYPES.join(', ')}`;
  }
  if (!item.class || typeof item.class !== 'string') {
    return `${path}.class must be a non-empty string`;
  }
  return null;
}

function validateFilterLevel(item, path) {
  if (item.level !== undefined) {
    if (item.type !== 'attributes') {
      return `${path}.level is only allowed when type is attributes`;
    }
    if (!VALID_LEVELS.includes(item.level)) {
      return `${path}.level must be one of: ${VALID_LEVELS.join(', ')}`;
    }
  }
  return null;
}

/**
 * POST /count
 *
 * Accepts an array of filter items, each with { type, class, instances[] }. An attributes item can
 * also have a level ('cancer' or 'tumor'), to match only the values DeepPhe gave to one of the two.
 * Within an item, instances are OR'd (patient matches any).
 * An item can also be { noneOf: [{ type, class[, level] }] }: a patient matches it by having no value in
 * any of those classes. It is counted among the patients who have a record in any OMOP class.
 * An item can also be { anyOf: [items] }: a patient matches it by matching any of those items.
 * Across items, results are AND'd (patient must match all).
 *
 * Query params:
 *   ?includePatientIds=true  also returns the matching patient ID list
 */
exports.getFilteredPatientCount = async (req, res) => {
  try {
    const { filters } = req.body || {};

    // Validate the request body.
    if (!filters || !Array.isArray(filters) || filters.length === 0) {
      return res.status(400).json({
        error: 'Missing required body parameter: filters (must be a non-empty array)',
      });
    }

    for (let i = 0; i < filters.length; i++) {
      const err = validateFilterItem(filters[i], `filters[${i}]`);
      if (err) {
        return res.status(400).json({ error: err });
      }
    }

    const includePatientIds = String(req.query.includePatientIds).toLowerCase() === 'true';

    // Auto-include patient IDs when result count is below this threshold.
    // Callers can override via ?autoIncludeThreshold=<n>  (0 disables).
    const rawThreshold = req.query.autoIncludeThreshold;
    const autoIncludeThreshold =
      rawThreshold !== undefined ? Math.max(0, Number(rawThreshold) || 0) : 20;

    const db = getInstance();
    await db.open();

    const result = await db.getFilteredPatientCount(
      filters,
      includePatientIds,
      autoIncludeThreshold,
    );

    return res.status(200).json(result);
  } catch (error) {
    if (error.statusCode === 400) {
      return res.status(400).json({ error: error.message });
    }
    console.error('Error in getFilteredPatientCount:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
};

// A query is about 180 bytes of JSON, so a full batch is under 1 MB, far below the 10 MB body limit.
// The viewer sends its first chunk at 500 and the rest at 2000, to cut the round trips for the ~19,000
// row counts it asks for after a filter click.
const MAX_BATCH_SIZE = 5000;
const DEFAULT_BATCH_CONCURRENCY = 10;

function resolveBatchConcurrency() {
  const configured = Number(process.env.FILTER_BATCH_CONCURRENCY || process.env.PG_POOL_MAX);
  if (Number.isSafeInteger(configured) && configured > 0) {
    return configured;
  }
  return DEFAULT_BATCH_CONCURRENCY;
}

async function mapWithConcurrency(items, limit, mapper) {
  const results = new Array(items.length);
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < items.length) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      results[currentIndex] = await mapper(items[currentIndex], currentIndex);
    }
  }

  const workerCount = Math.min(Math.max(1, limit), items.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}

/**
 * POST /count/batch
 *
 * Accepts an array of independent filter queries and returns a result for each.
 * Each query has the same shape as the body of POST /count, plus an optional
 * `includePatientIds` boolean and `autoIncludeThreshold` integer.
 *
 * Queries are executed with bounded concurrency. A per-query error is captured
 * and returned inline (as `{ error }`) rather than failing the entire batch.
 */
exports.getBatchFilteredPatientCount = async (req, res) => {
  try {
    const { queries } = req.body || {};

    if (!Array.isArray(queries) || queries.length === 0) {
      return res.status(400).json({
        error: 'Missing required body parameter: queries (must be a non-empty array)',
      });
    }

    if (queries.length > MAX_BATCH_SIZE) {
      return res.status(400).json({
        error: `Batch size ${queries.length} exceeds maximum of ${MAX_BATCH_SIZE}`,
      });
    }

    for (let q = 0; q < queries.length; q++) {
      const query = queries[q];
      if (!query || typeof query !== 'object') {
        return res.status(400).json({ error: `queries[${q}] must be an object` });
      }
      if (!Array.isArray(query.filters) || query.filters.length === 0) {
        return res.status(400).json({
          error: `queries[${q}].filters must be a non-empty array`,
        });
      }
      for (let i = 0; i < query.filters.length; i++) {
        const err = validateFilterItem(query.filters[i], `filters[${i}]`);
        if (err) {
          return res.status(400).json({ error: `queries[${q}]: ${err}` });
        }
      }
    }

    const db = getInstance();
    await db.open();

    const results = await mapWithConcurrency(queries, resolveBatchConcurrency(), async (query) => {
      const includePatientIds =
        query.includePatientIds === true ||
        String(query.includePatientIds).toLowerCase() === 'true';
      const rawThreshold = query.autoIncludeThreshold;
      const autoIncludeThreshold =
        rawThreshold !== undefined ? Math.max(0, Number(rawThreshold) || 0) : 20;
      try {
        return await db.getFilteredPatientCount(
          query.filters,
          includePatientIds,
          autoIncludeThreshold,
        );
      } catch (err) {
        return { error: err.message || 'Query failed', count: 0, patient_ids: [] };
      }
    });

    return res.status(200).json({ results });
  } catch (error) {
    console.error('Error in getBatchFilteredPatientCount:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
};

/**
 * POST /summary
 *
 * Accepts an array of patient IDs and returns a list of patient summaries.
 * The returned json_text is uncompressed UTF-8 text.
 *
 * @param {Object} req.body - Request body
 * @param {Array<string|number>} req.body.patient_ids - Patient IDs to fetch
 */
exports.getPatientSummaries = async (req, res) => {
  try {
    const { patient_ids: patientIds } = req.body || {};

    if (!Array.isArray(patientIds) || patientIds.length === 0) {
      return res.status(400).json({
        error: 'Missing required body parameter: patient_ids (must be a non-empty array)',
      });
    }

    const invalidTypes = patientIds.filter(
      (id) => typeof id !== 'string' && typeof id !== 'number',
    );

    if (invalidTypes.length > 0) {
      return res.status(400).json({
        error: 'patient_ids must contain only strings or numbers',
      });
    }

    const normalizedIds = patientIds.map((id) => String(id).trim()).filter(Boolean);

    if (normalizedIds.length === 0) {
      return res.status(400).json({
        error: 'patient_ids must include at least one non-empty ID',
      });
    }

    const db = getInstance();
    await db.open();

    const summaries = await db.getPatientSummariesByPatientIds(normalizedIds);
    return res.status(200).json(summaries);
  } catch (error) {
    console.error('Error in getPatientSummaries:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
};
