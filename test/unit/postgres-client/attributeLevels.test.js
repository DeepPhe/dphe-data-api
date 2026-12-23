const { Pool } = require('pg');
const { PostgresClient } = require('../../../src/db/postgres-client');
const { seedPostgres } = require('../../helpers/seed-postgres');
const { TEST_DATABASE_URL } = require('../../helpers/test-env');

// The seed gives Grade3 to the cancer of patients 0 and 1 and to a tumor of patients 1 and 2, and
// Grade2 to a tumor of patient 0.
const grade = (instances, level) => [
  { type: 'attributes', class: 'Grade', instances, ...(level ? { level } : {}) },
];

async function runSql(sql) {
  const pool = new Pool({ connectionString: TEST_DATABASE_URL });
  try {
    await pool.query(sql);
  } finally {
    await pool.end();
  }
}

describe.each([
  ['in-memory index', {}],
  ['SQL path', { cache: false }],
])('attribute levels (%s)', (_name, options) => {
  let client;

  beforeAll(async () => {
    await seedPostgres(TEST_DATABASE_URL);
    client = new PostgresClient(TEST_DATABASE_URL, options);
    await client.open();
  });

  afterAll(async () => {
    await client.close();
  });

  test.each([
    ['cancer', ['Grade3'], 2],
    ['tumor', ['Grade3'], 2],
    [undefined, ['Grade3'], 3],
    ['cancer', ['Grade2'], 0],
    ['tumor', ['Grade2'], 1],
    ['tumor', ['Grade2', 'Grade3'], 3],
    ['cancer', ['G3'], 2],
  ])('level %s with %j matches %i patients', async (level, instances, expected) => {
    const result = await client.getFilteredPatientCount(grade(instances, level), false, 0);
    expect(result.count).toBe(expected);
  });

  test('a cancer filter and a tumor filter on one attribute are ANDed', async () => {
    const both = [...grade(['Grade3'], 'cancer'), ...grade(['Grade2'], 'tumor')];
    const result = await client.getFilteredPatientCount(both, true);
    expect(result.patient_ids).toEqual(['fake_patient1']);
  });

  test('summary rows carry their level and counts for that level', async () => {
    const { instancesByClass } = await client.getAttributesSummary(false);
    const rows = instancesByClass.Grade.map((row) => [
      row.level,
      row.classUri,
      row.num_patients,
      row.value_num_patients,
      row.level_value_num_patients,
      row.level_value_text_num_patients,
    ]);
    expect(rows).toEqual([
      ['tumor', 'Grade2', 1, 1, 1, 1],
      ['cancer', 'Grade3', 2, 3, 2, 2],
      ['tumor', 'Grade3', 2, 3, 2, 2],
    ]);
  });

  test('level counts take in every negated, uncertain and historic row of the value', async () => {
    const { instancesByClass } = await client.getAttributesSummary(false);
    const positive = instancesByClass['Estrogen Receptor Status'].filter(
      (row) => row.value === 'Positive',
    );
    expect(positive.map((row) => row.num_patients)).toEqual([2, 2]);
    expect(positive.map((row) => row.level_value_text_num_patients)).toEqual([3, 3]);
  });
});

describe.each([
  ['in-memory index', {}],
  ['SQL path', { cache: false }],
])('a database without the level column (%s)', (_name, options) => {
  let client;

  beforeAll(async () => {
    await seedPostgres(TEST_DATABASE_URL);
    await runSql('ALTER TABLE deepphe.attributes_by_group DROP COLUMN level');
    client = new PostgresClient(TEST_DATABASE_URL, options);
    await client.open();
  });

  afterAll(async () => {
    await client.close();
    await seedPostgres(TEST_DATABASE_URL);
  });

  test('still answers filters and summaries, without level fields', async () => {
    const result = await client.getFilteredPatientCount(grade(['Grade3']), false, 0);
    expect(result.count).toBe(3);

    const { instancesByClass } = await client.getAttributesSummary(false);
    for (const row of instancesByClass.Grade) {
      expect(row).toHaveProperty('value_num_patients');
      expect(row).not.toHaveProperty('level');
      expect(row).not.toHaveProperty('level_value_num_patients');
      expect(row).not.toHaveProperty('level_value_text_num_patients');
    }
  });

  test('refuses a filter with a level instead of counting both levels', async () => {
    await expect(
      client.getFilteredPatientCount(grade(['Grade3'], 'cancer'), false, 0),
    ).rejects.toMatchObject({ name: 'LevelNotAvailableError', statusCode: 400 });
  });
});
