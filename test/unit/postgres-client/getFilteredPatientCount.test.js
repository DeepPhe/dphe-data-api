const { db } = require('../../../src/db');
const { PostgresClient } = require('../../../src/db/postgres-client');

jest.setTimeout(30000);

describe('PostgresClient.getFilteredPatientCount', () => {
  let raceValues;
  let genderValues;

  beforeAll(async () => {
    await db.open();
    const [raceRows, genderRows] = await Promise.all([
      db.getOmopInstances('RACE', false),
      db.getOmopInstances('GENDER', false),
    ]);
    raceValues = raceRows.map((row) => row.race).filter(Boolean);
    genderValues = genderRows.map((row) => row.gender).filter(Boolean);

    expect(raceValues.length).toBeGreaterThan(0);
    expect(genderValues.length).toBeGreaterThan(0);
  });

  afterAll(() => db.close());

  test('returns count and timing for a single filter', async () => {
    const result = await db.getFilteredPatientCount([
      { type: 'omop', class: 'RACE', instances: raceValues.slice(0, 2) },
    ]);

    expect(result.count).toBeGreaterThanOrEqual(0);
    expect(result.timing.totalMs).toBeGreaterThan(0);
    expect(result.patient_ids).toHaveLength(result.count);
  });

  test('intersects multiple filters', async () => {
    const filters = [
      { type: 'omop', class: 'RACE', instances: raceValues.slice(0, 2) },
      { type: 'omop', class: 'GENDER', instances: genderValues.slice(0, 1) },
    ];
    const result = await db.getFilteredPatientCount(filters);

    expect(result.timing.itemCounts).toHaveLength(filters.length);
    result.timing.itemCounts.forEach((itemCount) => {
      expect(result.count).toBeLessThanOrEqual(itemCount);
    });
  });

  test('filters attribute instances by attribute group and classUri', async () => {
    const result = await db.getFilteredPatientCount([
      { type: 'attributes', class: 'stage', instances: ['AJCC_Stage_II'] },
    ]);

    expect(result.count).toBe(1);
    expect(result.patient_ids).toEqual(['fake_patient1']);
    expect(result.timing.itemCounts).toEqual([1]);
  });

  test('filters cancer instances by classUri', async () => {
    const result = await db.getFilteredPatientCount([
      { type: 'cancers', class: 'ignored-for-cancers', instances: ['Lung_Cancer'] },
    ]);

    expect(result.count).toBe(1);
    expect(result.patient_ids).toEqual(['fake_patient2']);
    expect(result.timing.itemCounts).toEqual([1]);
  });

  test('filters concept instances by dpheGroup and classUri', async () => {
    const result = await db.getFilteredPatientCount([
      { type: 'concepts', class: 'Biomarker', instances: ['HER2'] },
    ]);

    expect(result.count).toBe(1);
    expect(result.patient_ids).toEqual(['fake_patient1']);
    expect(result.timing.itemCounts).toEqual([1]);
  });

  test('intersects non-OMOP filter types together', async () => {
    const filters = [
      { type: 'attributes', class: 'stage', instances: ['AJCC_Stage_II'] },
      { type: 'cancers', class: 'ignored-for-cancers', instances: ['Breast_Cancer'] },
      { type: 'concepts', class: 'Biomarker', instances: ['HER2'] },
    ];

    const result = await db.getFilteredPatientCount(filters);

    expect(result.count).toBe(1);
    expect(result.patient_ids).toEqual(['fake_patient1']);
    expect(result.timing.itemCounts).toEqual([1, 2, 1]);
  });

  test('explicitly includes patient IDs', async () => {
    const result = await db.getFilteredPatientCount(
      [
        {
          type: 'omop',
          class: 'GENDER',
          instances: genderValues.slice(0, 1),
        },
      ],
      true,
    );

    expect(result.count).toBeGreaterThan(0);
    expect(result.patient_ids).toHaveLength(result.count);
    // resolveMs is rounded to 0.01 ms, so a lookup from the cached ID mapping can report 0.
    expect(result.timing.resolveMs).toBeGreaterThanOrEqual(0);
  });

  test('handles repeated filters in under two seconds', async () => {
    const pool = [
      { type: 'omop', class: 'RACE', instances: raceValues.slice(0, 2) },
      { type: 'omop', class: 'GENDER', instances: genderValues.slice(0, 1) },
    ];
    const filters = Array.from({ length: 10 }, (_, index) => {
      return pool[index % pool.length];
    });

    const result = await db.getFilteredPatientCount(filters);

    expect(result.count).toBeGreaterThanOrEqual(0);
    expect(result.timing.totalMs).toBeLessThan(2000);
  });

  test('rejects an invalid filter type', async () => {
    await expect(
      db.getFilteredPatientCount([{ type: 'bogus', class: 'X', instances: ['Y'] }]),
    ).rejects.toThrow('Invalid filter type');
  });

  test('rejects an invalid OMOP class', async () => {
    await expect(
      db.getFilteredPatientCount([{ type: 'omop', class: 'NONEXISTENT', instances: ['Y'] }]),
    ).rejects.toThrow('Invalid OMOP class');
  });

  test('returns zero for non-matching instances', async () => {
    const result = await db.getFilteredPatientCount([
      {
        type: 'omop',
        class: 'RACE',
        instances: ['ZZZ_NO_SUCH_RACE_VALUE'],
      },
    ]);

    expect(result.count).toBe(0);
    expect(result.patient_ids).toEqual([]);
    expect(result.timing.itemCounts).toEqual([0]);
  });

  test('throws when the database is closed', async () => {
    const closedDb = new PostgresClient('postgresql://dphe:dphe@localhost:1/closed_test');

    await expect(
      closedDb.getFilteredPatientCount([{ type: 'omop', class: 'RACE', instances: ['White'] }]),
    ).rejects.toThrow('Database is not open');
  });

  test('can disable automatic patient ID inclusion', async () => {
    const result = await db.getFilteredPatientCount(
      [{ type: 'omop', class: 'RACE', instances: raceValues.slice(0, 2) }],
      false,
      0,
    );

    expect(result.patient_ids).toEqual([]);
  });

  test('the in-memory index gives the same answers as the SQL path', async () => {
    const sqlClient = new PostgresClient(process.env.DATABASE_URL, { cache: false });
    await sqlClient.open();

    try {
      const filterSets = [
        [{ type: 'omop', class: 'RACE', instances: raceValues }],
        [{ type: 'omop', class: 'gender', instances: genderValues }],
        [{ type: 'omop', class: 'RACE', instances: ['ZZZ_NO_SUCH_RACE_VALUE'] }],
        [{ type: 'attributes', class: 'stage', instances: ['AJCC_Stage_II', 'AJCC_Stage_III'] }],
        [{ type: 'attributes', class: 'stage', instances: [] }],
        [{ type: 'cancers', class: 'ignored', instances: ['Breast_Cancer', 'Lung_Cancer'] }],
        [
          { type: 'attributes', class: 'stage', instances: ['AJCC_Stage_II'] },
          { type: 'cancers', class: 'ignored', instances: ['Breast_Cancer'] },
          { type: 'concepts', class: 'Biomarker', instances: ['HER2'] },
        ],
        [
          { type: 'concepts', class: 'Biomarker', instances: ['HER2'] },
          { type: 'attributes', class: 'stage', instances: ['AJCC_Stage_III'] },
          { type: 'cancers', class: 'ignored', instances: ['Breast_Cancer'] },
        ],
      ];

      for (const filters of filterSets) {
        for (const [includePatientIds, threshold] of [
          [true, 20],
          [false, 20],
          [false, 0],
        ]) {
          const cached = await db.getFilteredPatientCount(filters, includePatientIds, threshold);
          const direct = await sqlClient.getFilteredPatientCount(
            filters,
            includePatientIds,
            threshold,
          );
          expect(cached.count).toBe(direct.count);
          expect(cached.patient_ids).toEqual(direct.patient_ids);
          expect(Object.keys(cached.timing)).toEqual(Object.keys(direct.timing));
          expect(cached.timing.itemCounts).toEqual(direct.timing.itemCounts);
        }
      }
    } finally {
      await sqlClient.close();
    }
  });
});
