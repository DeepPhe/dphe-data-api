const { PostgresClient } = require('../../../src/db/postgres-client');
const { seedPostgres } = require('../../helpers/seed-postgres');
const { TEST_DATABASE_URL } = require('../../helpers/test-env');

// Sequential IDs in the seed: White [0], Asian [1], concept HER2 [0], cancer Lung_Cancer [1],
// Grade3 of a tumor [1, 2], Grade2 of a tumor [0].
const white = { type: 'omop', class: 'RACE', instances: ['White'] };
const asian = { type: 'omop', class: 'RACE', instances: ['Asian'] };
const her2 = { type: 'concepts', class: 'Biomarker', instances: ['HER2'] };
const lung = { type: 'cancers', class: 'cancers', instances: ['Lung_Cancer'] };
const tumorGrade3 = { type: 'attributes', class: 'Grade', level: 'tumor', instances: ['Grade3'] };
const noSuchValue = { type: 'concepts', class: 'Biomarker', instances: ['No such value'] };

describe.each([
  ['in-memory index', {}],
  ['SQL path', { cache: false }],
])('anyOf filter items (%s)', (_name, options) => {
  let client;
  const count = async (...filters) =>
    (await client.getFilteredPatientCount(filters, false, 0)).count;

  beforeAll(async () => {
    await seedPostgres(TEST_DATABASE_URL);
    client = new PostgresClient(TEST_DATABASE_URL, options);
    await client.open();
  });

  afterAll(async () => {
    await client.close();
  });

  test('matches the patients of any part, each counted once', async () => {
    expect(await count({ anyOf: [white, her2] })).toBe(1);
    expect(await count({ anyOf: [white, lung] })).toBe(2);
    expect(await count({ anyOf: [her2, tumorGrade3] })).toBe(3);
  });

  test('a part that matches nobody takes nothing away', async () => {
    expect(await count({ anyOf: [noSuchValue, tumorGrade3] })).toBe(2);
    expect(await count({ anyOf: [noSuchValue] })).toBe(0);
  });

  test('is ANDed with the other items', async () => {
    expect(await count({ anyOf: [her2, tumorGrade3] }, asian)).toBe(1);
    expect(await count({ anyOf: [her2, tumorGrade3] }, { anyOf: [white, asian] })).toBe(2);
  });

  test('leaves the shared index as it was', async () => {
    await count({ anyOf: [her2, tumorGrade3] });
    expect(await count(her2)).toBe(1);
    expect(await count(tumorGrade3)).toBe(2);
  });
});
