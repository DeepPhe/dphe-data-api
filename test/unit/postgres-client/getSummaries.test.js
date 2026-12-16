const { PostgresClient } = require('../../../src/db/postgres-client');

describe('PostgresClient summary methods', () => {
  let db;

  beforeEach(() => {
    db = new PostgresClient('postgresql://dphe:dphe@localhost:1/summary_test');
    db.isOpen = true;
  });

  test('getOmopSummary builds classes and instancesByClass using includePatientIds flag', async () => {
    db.getOmopClasses = jest.fn().mockResolvedValue(['RACE', 'GENDER']);
    db.getOmopInstances = jest
      .fn()
      .mockResolvedValueOnce([{ value: 'White', count: 10 }])
      .mockResolvedValueOnce([{ value: 'Female', count: 8 }]);

    const result = await db.getOmopSummary(false);

    expect(db.getOmopClasses).toHaveBeenCalledTimes(1);
    expect(db.getOmopInstances).toHaveBeenNthCalledWith(1, 'RACE', false);
    expect(db.getOmopInstances).toHaveBeenNthCalledWith(2, 'GENDER', false);
    expect(result).toEqual({
      classes: ['RACE', 'GENDER'],
      instancesByClass: {
        RACE: [{ value: 'White', count: 10 }],
        GENDER: [{ value: 'Female', count: 8 }],
      },
    });
  });

  test('getAttributesSummary defaults includePatientIds to true', async () => {
    db.getAttributesClasses = jest.fn().mockResolvedValue(['Behavior']);
    db.getAttributesInstances = jest.fn().mockResolvedValue([{ value: 'Benign', count: 3 }]);

    const result = await db.getAttributesSummary();

    expect(db.getAttributesClasses).toHaveBeenCalledTimes(1);
    expect(db.getAttributesInstances).toHaveBeenCalledWith('Behavior', true);
    expect(result).toEqual({
      classes: ['Behavior'],
      instancesByClass: {
        Behavior: [{ value: 'Benign', count: 3 }],
      },
    });
  });

  test('getCancersSummary builds per-class arrays', async () => {
    db.getCancersClasses = jest.fn().mockResolvedValue(['Breast_Cancer', 'Lung_Cancer']);
    db.getCancersInstances = jest
      .fn()
      .mockResolvedValueOnce([{ value: 'Breast Cancer', count: 5 }])
      .mockResolvedValueOnce([{ value: 'Lung Cancer', count: 2 }]);

    const result = await db.getCancersSummary(false);

    expect(db.getCancersClasses).toHaveBeenCalledTimes(1);
    expect(db.getCancersInstances).toHaveBeenNthCalledWith(1, 'Breast_Cancer', false);
    expect(db.getCancersInstances).toHaveBeenNthCalledWith(2, 'Lung_Cancer', false);
    expect(result.instancesByClass.Breast_Cancer).toEqual([{ value: 'Breast Cancer', count: 5 }]);
    expect(result.instancesByClass.Lung_Cancer).toEqual([{ value: 'Lung Cancer', count: 2 }]);
  });

  test('getConceptsSummary builds per-class arrays', async () => {
    db.getConceptsClasses = jest.fn().mockResolvedValue(['Biomarkers']);
    db.getConceptsInstances = jest.fn().mockResolvedValue([{ value: 'HER2', count: 7 }]);

    const result = await db.getConceptsSummary(false);

    expect(db.getConceptsClasses).toHaveBeenCalledTimes(1);
    expect(db.getConceptsInstances).toHaveBeenCalledWith('Biomarkers', false);
    expect(result).toEqual({
      classes: ['Biomarkers'],
      instancesByClass: {
        Biomarkers: [{ value: 'HER2', count: 7 }],
      },
    });
  });

  test('addValueNumPatients counts each patient once per value across its variant rows', async () => {
    db.getFilteredPatientCount = jest.fn().mockResolvedValue({ count: 33, patient_ids: [] });
    const rows = [
      { classUri: 'Invasive', negated: 0, historic: 0, num_patients: 30 },
      { classUri: 'Invasive', negated: 0, historic: 1, num_patients: 6 },
      { classUri: 'InSitu', negated: 0, historic: 0, num_patients: 12 },
    ];

    const result = await db.addValueNumPatients(rows, {
      type: 'attributes',
      filterClass: 'Behavior',
      valueKey: 'classUri',
    });

    // Only the value with several rows needs the union; the same filter a selection sends.
    expect(db.getFilteredPatientCount).toHaveBeenCalledTimes(1);
    expect(db.getFilteredPatientCount).toHaveBeenCalledWith(
      [{ type: 'attributes', class: 'Behavior', instances: ['Invasive'] }],
      false,
      0,
    );
    expect(result.map((row) => row.value_num_patients)).toEqual([33, 33, 12]);
    expect(result.map((row) => row.num_patients)).toEqual([30, 6, 12]);
    expect(rows[0]).not.toHaveProperty('value_num_patients');
  });

  test('addValueNumPatients leaves rows without the value key unchanged', async () => {
    db.getFilteredPatientCount = jest.fn();
    const rows = [{ value: 'White', count: 10 }];

    const result = await db.addValueNumPatients(rows, {
      type: 'omop',
      filterClass: 'RACE',
      valueKey: 'race',
    });

    expect(result).toEqual([{ value: 'White', count: 10 }]);
    expect(db.getFilteredPatientCount).not.toHaveBeenCalled();
  });

  test('getConceptsSummary adds value_num_patients to each row', async () => {
    db.getConceptsClasses = jest.fn().mockResolvedValue(['Behavior']);
    db.getConceptsInstances = jest.fn().mockResolvedValue([
      { dpheGroup: 'Behavior', classUri: 'Invasive', negated: 0, num_patients: 30 },
      { dpheGroup: 'Behavior', classUri: 'Invasive', negated: 1, num_patients: 6 },
    ]);
    db.getFilteredPatientCount = jest.fn().mockResolvedValue({ count: 33, patient_ids: [] });

    const result = await db.getConceptsSummary(false);

    expect(db.getFilteredPatientCount).toHaveBeenCalledWith(
      [{ type: 'concepts', class: 'Behavior', instances: ['Invasive'] }],
      false,
      0,
    );
    expect(result.instancesByClass.Behavior.map((row) => row.value_num_patients)).toEqual([33, 33]);
  });

  test('getOmopSummary matches OMOP rows on the class value column', async () => {
    db.getOmopClasses = jest.fn().mockResolvedValue(['RACE']);
    db.getOmopInstances = jest.fn().mockResolvedValue([{ race: 'White', num_patients: 10 }]);
    db.getFilteredPatientCount = jest.fn();

    const result = await db.getOmopSummary(false);

    expect(result.instancesByClass.RACE).toEqual([
      { race: 'White', num_patients: 10, value_num_patients: 10 },
    ]);
    expect(db.getFilteredPatientCount).not.toHaveBeenCalled();
  });

  test('summary methods throw when database is not open', async () => {
    db.isOpen = false;

    await expect(db.getOmopSummary()).rejects.toThrow('Database is not open');
    await expect(db.getAttributesSummary()).rejects.toThrow('Database is not open');
    await expect(db.getCancersSummary()).rejects.toThrow('Database is not open');
    await expect(db.getConceptsSummary()).rejects.toThrow('Database is not open');
  });
});
