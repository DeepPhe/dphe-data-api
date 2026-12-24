const { Pool } = require('pg');
const { PostgresClient } = require('../../../src/db/postgres-client');
const { seedPostgres } = require('../../helpers/seed-postgres');
const { TEST_DATABASE_URL } = require('../../helpers/test-env');

// Everyone in the cohort, by the seed's OMOP tables: sequential IDs 0 (fake_patient1, White) and
// 1 (fake_patient2, Asian). IDs 2 to 5 have attribute values but no OMOP record.
const patients = { 0: 'fake_patient1', 1: 'fake_patient2' };
const white = { type: 'omop', class: 'RACE', instances: ['White'] };
const asian = { type: 'omop', class: 'RACE', instances: ['Asian'] };
const noneOf = (...sources) => ({
  noneOf: sources.map(([type, className, level]) => ({
    type,
    class: className,
    ...(level ? { level } : {}),
  })),
});
const noBiomarker = noneOf(['concepts', 'Biomarker']); // ID 1

async function runSql(...statements) {
  const pool = new Pool({ connectionString: TEST_DATABASE_URL });
  try {
    for (const sql of statements) {
      await pool.query(sql);
    }
  } finally {
    await pool.end();
  }
}

// An attribute row for ID 0, the patients of the seed's HER2 concept.
const attributeOfFirstPatient = (name, classUri, value, negated = false) => `
  INSERT INTO deepphe.attributes_by_group
    (attribute_name, level, classuri, value, negated, uncertain, historic, num_patients, patient_bitmap)
  SELECT '${name}', 'tumor', '${classUri}', '${value}', ${negated}, false, false, 1, patient_bitmap
  FROM deepphe.concepts_by_group WHERE classuri = 'HER2'`;

describe.each([
  ['in-memory index', {}],
  ['SQL path', { cache: false }],
])('noneOf filter items (%s)', (_name, options) => {
  let client;
  const match = async (...filters) => {
    const result = await client.getFilteredPatientCount(filters, true, 0);
    expect(result.patient_ids).toHaveLength(result.count);
    return result.patient_ids.sort();
  };

  beforeAll(async () => {
    await seedPostgres(TEST_DATABASE_URL);
    await runSql(
      attributeOfFirstPatient('Empty Status', 'EmptyStatus', ''),
      attributeOfFirstPatient('Negated Status', 'NegatedStatus', 'Present', true),
      attributeOfFirstPatient('Test Results', 'HER2_sl_NeuStatus', '2+;Equivocal'),
    );
    client = new PostgresClient(TEST_DATABASE_URL, options);
    await client.open();
  });

  afterAll(async () => {
    await client.close();
  });

  test.each([
    ['a concept class', [['concepts', 'Biomarker']], [1]],
    ['a cancer, by its classUri', [['cancers', 'Lung_Cancer']], [0]],
    ['an OMOP class that everyone has', [['omop', 'RACE']], []],
    ['an attribute class that everyone has', [['attributes', 'Grade']], []],
    ['an attribute class at one level', [['attributes', 'biomarker', 'tumor']], []],
    ['an attribute class at the other level', [['attributes', 'biomarker', 'cancer']], [0, 1]],
    ['an empty value, which counts as a value', [['attributes', 'Empty Status']], [1]],
    ['a negated value, which counts as a value', [['attributes', 'Negated Status']], [1]],
    ['a derived attribute class', [['attributes', 'HER2 IHC Score', 'tumor']], [1]],
    ['a derived class at the other level', [['attributes', 'HER2 IHC Score', 'cancer']], [0, 1]],
    ['a class that is not in the database', [['concepts', 'No such class']], [0, 1]],
    [
      'two classes, only when both lack a value',
      [
        ['concepts', 'Biomarker'],
        ['cancers', 'Lung_Cancer'],
      ],
      [],
    ],
    [
      'two classes of which one adds nobody',
      [
        ['concepts', 'Biomarker'],
        ['attributes', 'Empty Status'],
      ],
      [1],
    ],
  ])('%s', async (_description, sources, expected) => {
    expect(await match(noneOf(...sources))).toEqual(expected.map((id) => patients[id]));
  });

  test('combines with a value by OR inside an anyOf, and with other items by AND', async () => {
    expect(await match({ anyOf: [white, noBiomarker] })).toHaveLength(2);
    expect(await match({ anyOf: [white, noBiomarker] }, asian)).toEqual(['fake_patient2']);
    expect(await match({ anyOf: [noneOf(['cancers', 'Lung_Cancer']), noBiomarker] })).toHaveLength(
      2,
    );
    expect(await match(noBiomarker, asian)).toEqual(['fake_patient2']);
    expect(await match(noBiomarker, white)).toEqual([]);
  });

  test('never matches a patient without an OMOP record', async () => {
    // Grade at the cancer level has IDs 0 and 1; IDs 2 to 5 have no such value either.
    expect(
      (await client.getFilteredPatientCount([noneOf(['attributes', 'Grade', 'cancer'])])).count,
    ).toBe(0);
  });

  test('leaves the shared index as it was', async () => {
    await match({ anyOf: [white, noBiomarker] });
    expect(await match(white)).toEqual(['fake_patient1']);
    expect(await match(noBiomarker)).toEqual(['fake_patient2']);
    expect(await match(noneOf(['concepts', 'No such class']))).toHaveLength(2);
  });
});

describe.each([
  ['in-memory index', {}],
  ['SQL path', { cache: false }],
])('noneOf on a database that cannot answer it (%s)', (_name, options) => {
  async function withDatabase(statements, check) {
    await seedPostgres(TEST_DATABASE_URL);
    await runSql(...statements);
    const client = new PostgresClient(TEST_DATABASE_URL, options);
    await client.open();
    try {
      await check(client);
    } finally {
      await client.close();
    }
  }
  const omopTables = ['age_at_dx', 'ethnicity', 'gender', 'race', 'cancers'].map(
    (name) => `deepphe.lookup_${name}_by_group`,
  );

  afterAll(() => seedPostgres(TEST_DATABASE_URL));

  test.each([
    ['no OMOP tables', omopTables.map((table) => `DROP TABLE ${table}`)],
    ['no OMOP records', omopTables.map((table) => `DELETE FROM ${table}`)],
  ])('refuses it when there are %s', async (_description, statements) => {
    await withDatabase(statements, async (client) => {
      await expect(client.getFilteredPatientCount([noBiomarker])).rejects.toMatchObject({
        name: 'CohortNotAvailableError',
        statusCode: 400,
      });
    });
  });

  test('refuses a level that the database does not record', async () => {
    await withDatabase(
      ['ALTER TABLE deepphe.attributes_by_group DROP COLUMN level'],
      async (client) => {
        await expect(
          client.getFilteredPatientCount([noneOf(['attributes', 'Grade', 'cancer'])]),
        ).rejects.toMatchObject({ name: 'LevelNotAvailableError', statusCode: 400 });
        expect(
          (await client.getFilteredPatientCount([noneOf(['attributes', 'Grade'])])).count,
        ).toBe(0);
      },
    );
  });
});
