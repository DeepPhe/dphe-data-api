const roaring = require('roaring-wasm');
const { PostgresClient } = require('../../../src/db/postgres-client');
const { DERIVED_ATTRIBUTES, deriveRows } = require('../../../src/db/derived-attributes');

const HER2 = DERIVED_ATTRIBUTES.find((definition) => definition.name === 'HER2 IHC Score');

function bitmapBuffer(ids) {
  const bitmap = new roaring.RoaringBitmap32();
  bitmap.addMany(ids);
  const buffer = Buffer.from(bitmap.serialize(false));
  roaring.dispose(bitmap);
  return buffer;
}

function source(id, value, overrides = {}) {
  return {
    id,
    attribute_name: 'Test Results',
    classuri: 'HER2_sl_NeuStatus',
    value,
    negated: false,
    uncertain: false,
    historic: false,
    num_patients: 1,
    patient_bitmap: null,
    ...overrides,
  };
}

describe('deriveRows', () => {
  test('splits on ; and trims, one row per distinct score word', () => {
    const rows = deriveRows(
      [source(1, '3+;+;positive'), source(2, ' negative ; 1+ ;0'), source(3, '2+;2+;2+')],
      HER2,
    );

    expect(rows.map((row) => [row.id, row.attribute_name, row.value])).toEqual([
      [1, 'HER2 IHC Score', '3+'],
      [2, 'HER2 IHC Score', '0'],
      [2, 'HER2 IHC Score', '1+'],
      [3, 'HER2 IHC Score', '2+'],
    ]);
  });

  test('keeps the source row otherwise unchanged', () => {
    const bitmap = bitmapBuffer([1]);
    const [row] = deriveRows([source(7, '3+', { num_patients: 4, patient_bitmap: bitmap })], HER2);

    expect(row).toEqual({
      ...source(7, '3+', { num_patients: 4, patient_bitmap: bitmap }),
      attribute_name: 'HER2 IHC Score',
    });
  });

  test('ignores other words, class URIs and attributes', () => {
    const rows = deriveRows(
      [
        source(1, 'positive;+;recommend'),
        source(2, '10;30+;3', {}),
        source(3, '3+', { classuri: 'ER_sl_Status' }),
        source(4, '3+', { attribute_name: 'Other' }),
        source(5, null),
      ],
      HER2,
    );

    expect(rows).toEqual([]);
  });
});

describe('derived attribute class', () => {
  beforeAll(async () => {
    await roaring.roaringLibraryInitialize();
  });

  function createClient(options) {
    const tables = {
      attributes_by_group: [
        source(1, '0;negative', { patient_bitmap: bitmapBuffer([0, 1]) }),
        source(2, '3+;+;positive', { patient_bitmap: bitmapBuffer([1, 2]) }),
        source(3, '3+;positive', { patient_bitmap: bitmapBuffer([3]) }),
        source(4, 'positive', { patient_bitmap: bitmapBuffer([4]) }),
      ],
      cancers_by_group: [],
      concepts_by_group: [],
      patient_id_mapping: [],
    };
    const client = new PostgresClient('postgresql://dphe:dphe@localhost:1/derived_test', options);
    client.isOpen = true;
    client.pool = { query: jest.fn() };
    client.getAllRows = jest.fn(async (sql) => {
      const table = /FROM deepphe\.(\w+)/.exec(sql)[1];
      if (table === 'patient_id_mapping') {
        return [0, 1, 2, 3, 4].map((id) => ({ sequential_id: id, patient_id: `p${id}` }));
      }
      if (!tables[table]) {
        throw Object.assign(new Error('relation does not exist'), { code: '42P01' });
      }
      return tables[table].map((row) => ({ ...row }));
    });
    client.getTableColumns = jest.fn(async () => new Set(['classuri', 'value']));
    return client;
  }

  test('is listed with the stored classes only when it has rows', async () => {
    const client = createClient();
    client.pool.query = jest.fn(async () => ({ rows: [{ attribute_name: 'Test Results' }] }));
    expect(await client.getAttributes()).toEqual(['HER2 IHC Score', 'Test Results']);

    client.getAllRows = jest.fn(async () => []);
    expect(await client.getAttributes()).toEqual(['Test Results']);
  });

  test('returns derived instances with patient counts', async () => {
    const client = createClient();

    const rows = await client.getAttributesInstances('HER2 IHC Score');

    expect(rows.map((row) => [row.attribute_name, row.value, row.classUri])).toEqual([
      ['HER2 IHC Score', '0', 'HER2_sl_NeuStatus'],
      ['HER2 IHC Score', '3+', 'HER2_sl_NeuStatus'],
      ['HER2 IHC Score', '3+', 'HER2_sl_NeuStatus'],
    ]);
    const forPatient = await client.getAttributesInstancesForPatient('HER2 IHC Score', 'p3');
    expect(forPatient.map((row) => row.value)).toEqual(['3+']);
  });

  test.each([
    ['index', undefined],
    ['SQL', { cache: false }],
  ])('filters on a derived value (%s path)', async (_name, options) => {
    const client = createClient(options);

    const three = await client.getFilteredPatientCount([
      { type: 'attributes', class: 'HER2 IHC Score', instances: ['3+'] },
    ]);
    const zero = await client.getFilteredPatientCount([
      { type: 'attributes', class: 'HER2 IHC Score', instances: ['0'] },
    ]);
    const two = await client.getFilteredPatientCount([
      { type: 'attributes', class: 'HER2 IHC Score', instances: ['2+'] },
    ]);

    expect(three.count).toBe(3);
    expect(zero.count).toBe(2);
    expect(two.count).toBe(0);
  });
});
