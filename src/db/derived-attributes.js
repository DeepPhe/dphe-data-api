// Attribute classes that are not stored in attributes_by_group but derived from its rows on read.
//
// Each definition reads the source rows (attribute_name = sourceAttributeName and classuri =
// sourceClassUri), splits their `value` on ';', and emits one row per distinct word that is in
// `words`. The derived row is the source row with attribute_name = name and value = the word, so it
// keeps the source row's id, flags, num_patients and patient_bitmap. The database is left unchanged.
//
// To add another derived class, add an entry here.
const DERIVED_ATTRIBUTES = [
  {
    name: 'HER2 IHC Score',
    sourceAttributeName: 'Test Results',
    sourceClassUri: 'HER2_sl_NeuStatus',
    words: ['0', '1+', '2+', '3+'],
  },
];

function getDerivedAttribute(name) {
  return DERIVED_ATTRIBUTES.find((definition) => definition.name === name) || null;
}

// Pure: source rows -> derived rows for one definition. Rows of other attributes or class URIs are
// ignored, and a word that occurs more than once in a row yields a single derived row.
function deriveRows(rows, definition) {
  const derived = [];
  for (const row of rows) {
    if (
      row.attribute_name !== definition.sourceAttributeName ||
      row.classuri !== definition.sourceClassUri ||
      typeof row.value !== 'string'
    ) {
      continue;
    }
    const seen = new Set(row.value.split(';').map((word) => word.trim()));
    for (const word of definition.words) {
      if (seen.has(word)) {
        derived.push({ ...row, attribute_name: definition.name, value: word });
      }
    }
  }
  return derived;
}

// Derived rows for every definition.
function deriveAllRows(rows) {
  return DERIVED_ATTRIBUTES.flatMap((definition) => deriveRows(rows, definition));
}

module.exports = { DERIVED_ATTRIBUTES, getDerivedAttribute, deriveRows, deriveAllRows };
