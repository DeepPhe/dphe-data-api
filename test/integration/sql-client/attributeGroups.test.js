const { db } = require('../../../src/db');
const { PostgresClient } = require('../../../src/db/postgres-client');

describe('attribute groups (getAttributesClasses / getAttributesInstances)', () => {
  beforeAll(() => db.open());
  afterAll(() => db.close());

  test('returns unique attribute classes', async () => {
    const classes = await db.getAttributesClasses();

    expect(classes.length).toBeGreaterThan(0);
    expect(classes.every((value) => typeof value === 'string')).toBe(true);
    expect(new Set(classes).size).toBe(classes.length);
  });

  test('returns instances for an existing class', async () => {
    const [groupName] = await db.getAttributesClasses();
    const instances = await db.getAttributesInstances(groupName);

    expect(Array.isArray(instances)).toBe(true);
    expect(instances.length).toBeGreaterThan(0);
  });

  test('returns the public attribute row shape, not physical PostgreSQL column names', async () => {
    const instances = await db.getAttributesInstances('stage', false);

    expect(instances[0]).toMatchObject({
      id: expect.any(Number),
      attribute_name: 'stage',
      classUri: expect.any(String),
      negated: expect.any(Number),
      uncertain: expect.any(Number),
      historic: expect.any(Number),
      num_patients: expect.any(Number),
    });
    expect(instances[0]).not.toHaveProperty('classuri');
    expect([0, 1]).toContain(instances[0].negated);
    expect([0, 1]).toContain(instances[0].uncertain);
    expect([0, 1]).toContain(instances[0].historic);
  });

  test('omits patient IDs and raw bitmaps when includePatientIds is false', async () => {
    const [groupName] = await db.getAttributesClasses();
    const instances = await db.getAttributesInstances(groupName, false);

    expect(instances.length).toBeGreaterThan(0);
    instances.forEach((instance) => {
      expect(instance).not.toHaveProperty('patient_ids');
      expect(instance).not.toHaveProperty('patient_bitmap');
      expect(instance).not.toHaveProperty('patientbitmap');
    });
  });

  test('returns value on instance rows and counts patients per value', async () => {
    const className = 'Estrogen Receptor Status';
    const instances = await db.getAttributesInstances(className, false);
    expect(instances.map((row) => row.value).sort()).toEqual([
      '',
      'Negative',
      'Negative',
      'Positive',
      'Positive',
    ]);

    const summary = await db.getAttributesSummary(false);
    for (const row of summary.instancesByClass[className]) {
      expect(row.value_num_patients).toBe(6);
      expect(row.value_text_num_patients).toBe(row.value === '' ? 1 : 3);
    }
  });

  test.each([
    ['Positive', 3, true],
    ['Positive', 3, false],
    ['', 1, true],
    ['', 1, false],
  ])('a filter on value %j selects %i patient(s) (cache: %s)', async (value, expected, cache) => {
    const client = new PostgresClient(process.env.DATABASE_URL, { cache });
    await client.open();
    try {
      const result = await client.getFilteredPatientCount(
        [{ type: 'attributes', class: 'Estrogen Receptor Status', instances: [value] }],
        false,
        0,
      );
      expect(result.count).toBe(expected);
    } finally {
      await client.close();
    }
  });

  test('returns an empty array for an unknown class', async () => {
    await expect(db.getAttributesInstances('non-existent-attribute-group')).resolves.toEqual([]);
  });

  test('throws when the database is not open', async () => {
    const closedDb = new PostgresClient(
      'postgresql://dphe:dphe@localhost:1/closed_attributes_test',
    );

    await expect(closedDb.getAttributesClasses()).rejects.toThrow('Database is not open');
    await expect(closedDb.getAttributesInstances('any-class')).rejects.toThrow(
      'Database is not open',
    );
  });
});
