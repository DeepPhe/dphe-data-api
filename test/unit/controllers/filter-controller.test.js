'use strict';

const mockDb = {
  open: jest.fn(),
  getFilteredPatientCount: jest.fn(),
  getPatientSummariesByPatientIds: jest.fn(),
};

jest.mock('../../../src/db/postgres-client', () => ({
  getInstance: jest.fn(() => mockDb),
}));

const filterController = require('../../../src/controllers/filter-controller');
const { invokeController } = require('../../helpers/invoke-controller');

const validFilter = {
  type: 'omop',
  class: 'RACE',
  instances: ['white'],
};

describe('filter controller', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockDb.open.mockResolvedValue(undefined);
  });

  describe('getFilteredPatientCount', () => {
    test.each([
      ['a missing body', undefined, 'Missing required body parameter'],
      ['empty filters', { filters: [] }, 'Missing required body parameter'],
      ['a non-object filter', { filters: [null] }, 'filters[0] must be an object'],
      [
        'an invalid type',
        { filters: [{ ...validFilter, type: 'invalid' }] },
        'filters[0].type must be one of',
      ],
      [
        'a missing class',
        { filters: [{ ...validFilter, class: '' }] },
        'filters[0].class must be a non-empty string',
      ],
      [
        'empty instances',
        { filters: [{ ...validFilter, instances: [] }] },
        'filters[0].instances must be a non-empty array',
      ],
      [
        'an unknown level',
        { filters: [{ type: 'attributes', class: 'Grade', instances: ['Grade3'], level: 'both' }] },
        'filters[0].level must be one of: cancer, tumor',
      ],
      [
        'a level on another type',
        { filters: [{ ...validFilter, level: 'cancer' }] },
        'filters[0].level is only allowed when type is attributes',
      ],
      [
        'an empty anyOf',
        { filters: [{ anyOf: [] }] },
        'filters[0].anyOf must be a non-empty array',
      ],
      [
        'an invalid item in an anyOf',
        { filters: [validFilter, { anyOf: [validFilter, { ...validFilter, class: '' }] }] },
        'filters[1].anyOf[1].class must be a non-empty string',
      ],
      [
        'an anyOf in an anyOf',
        { filters: [{ anyOf: [{ anyOf: [validFilter] }] }] },
        'filters[0].anyOf[0] must not have an anyOf of its own',
      ],
      [
        'an anyOf beside a class of its own',
        { filters: [{ ...validFilter, anyOf: [validFilter] }] },
        'filters[0] must have either anyOf or type, class and instances',
      ],
      [
        'an empty noneOf',
        { filters: [{ noneOf: [] }] },
        'filters[0].noneOf must be a non-empty array',
      ],
      [
        'a noneOf that is not a list',
        { filters: [{ noneOf: { type: 'omop', class: 'RACE' } }] },
        'filters[0].noneOf must be a non-empty array',
      ],
      [
        'a noneOf part that is not an object',
        { filters: [{ noneOf: [null] }] },
        'filters[0].noneOf[0] must be an object',
      ],
      [
        'a noneOf part of an invalid type',
        { filters: [{ noneOf: [{ type: 'bogus', class: 'RACE' }] }] },
        'filters[0].noneOf[0].type must be one of',
      ],
      [
        'a noneOf part without a class, in an anyOf',
        { filters: [validFilter, { anyOf: [validFilter, { noneOf: [{ type: 'omop' }] }] }] },
        'filters[1].anyOf[1].noneOf[0].class must be a non-empty string',
      ],
      [
        'a noneOf part with an unknown level',
        { filters: [{ noneOf: [{ type: 'attributes', class: 'Grade', level: 'both' }] }] },
        'filters[0].noneOf[0].level must be one of: cancer, tumor',
      ],
      [
        'a noneOf part with a level on another type',
        { filters: [{ noneOf: [{ type: 'omop', class: 'RACE', level: 'cancer' }] }] },
        'filters[0].noneOf[0].level is only allowed when type is attributes',
      ],
      [
        'a noneOf part with instances',
        { filters: [{ noneOf: [validFilter] }] },
        'filters[0].noneOf[0] must not have instances',
      ],
      [
        'a noneOf in a noneOf',
        { filters: [{ noneOf: [{ noneOf: [{ type: 'omop', class: 'RACE' }] }] }] },
        'filters[0].noneOf[0] must not have noneOf',
      ],
      [
        'a noneOf beside a class of its own',
        { filters: [{ type: 'omop', class: 'RACE', noneOf: [{ type: 'omop', class: 'RACE' }] }] },
        'filters[0] must have either noneOf or type, class and instances',
      ],
      [
        'a noneOf beside an anyOf',
        { filters: [{ anyOf: [validFilter], noneOf: [{ type: 'omop', class: 'RACE' }] }] },
        'filters[0] must not have both anyOf and noneOf',
      ],
    ])('returns 400 for %s', async (description, body, errorText) => {
      const result = await invokeController(filterController.getFilteredPatientCount, {
        body,
        query: {},
      });

      expect(result.status).toBe(400);
      expect(result.body.error).toContain(errorText);
      expect(mockDb.open).not.toHaveBeenCalled();
    });

    test('accepts an empty-string attribute instance, alone or in a batch', async () => {
      mockDb.getFilteredPatientCount.mockResolvedValue({ count: 1, patient_ids: [] });
      const filters = [{ type: 'attributes', class: 'Estrogen Receptor Status', instances: [''] }];

      const single = await invokeController(filterController.getFilteredPatientCount, {
        body: { filters },
        query: {},
      });
      const batch = await invokeController(filterController.getBatchFilteredPatientCount, {
        body: { queries: [{ filters }] },
        query: {},
      });

      expect(single.status).toBe(200);
      expect(batch.status).toBe(200);
      expect(mockDb.getFilteredPatientCount).toHaveBeenCalledTimes(2);
    });

    test('accepts a noneOf, alone, in an anyOf and in a batch', async () => {
      mockDb.getFilteredPatientCount.mockResolvedValue({ count: 1, patient_ids: [] });
      const noneOf = { noneOf: [{ type: 'attributes', class: 'Grade', level: 'tumor' }] };
      const filters = [noneOf, { anyOf: [validFilter, noneOf] }];

      const single = await invokeController(filterController.getFilteredPatientCount, {
        body: { filters },
        query: {},
      });
      const batch = await invokeController(filterController.getBatchFilteredPatientCount, {
        body: { queries: [{ filters }] },
        query: {},
      });

      expect(single.status).toBe(200);
      expect(batch.status).toBe(200);
      expect(mockDb.getFilteredPatientCount.mock.calls.map(([sent]) => sent)).toEqual([
        filters,
        filters,
      ]);
    });

    test('names the wrong part of a noneOf in a batch', async () => {
      const result = await invokeController(filterController.getBatchFilteredPatientCount, {
        body: {
          queries: [{ filters: [validFilter] }, { filters: [{ noneOf: [{ type: 'omop' }] }] }],
        },
        query: {},
      });

      expect(result.status).toBe(400);
      expect(result.body.error).toContain('queries[1]');
      expect(result.body.error).toContain('filters[0].noneOf[0].class must be a non-empty string');
      expect(mockDb.getFilteredPatientCount).not.toHaveBeenCalled();
    });

    test('passes the level to the database, and its refusal back as a 400', async () => {
      const filters = [
        { type: 'attributes', class: 'Grade', instances: ['Grade3'], level: 'tumor' },
      ];
      mockDb.getFilteredPatientCount.mockRejectedValue(
        Object.assign(new Error('no level here'), { statusCode: 400 }),
      );

      const result = await invokeController(filterController.getFilteredPatientCount, {
        body: { filters },
        query: {},
      });

      expect(mockDb.getFilteredPatientCount).toHaveBeenCalledWith(filters, false, 20);
      expect(result.status).toBe(400);
      expect(result.body).toEqual({ error: 'no level here' });
    });

    test('passes normalized query options to the database', async () => {
      const dbResult = {
        count: 1,
        patient_ids: ['patient-1'],
        timing: { totalMs: 1 },
      };
      mockDb.getFilteredPatientCount.mockResolvedValue(dbResult);

      const result = await invokeController(filterController.getFilteredPatientCount, {
        body: { filters: [validFilter] },
        query: {
          includePatientIds: 'TRUE',
          autoIncludeThreshold: '-4',
        },
      });

      expect(mockDb.open).toHaveBeenCalled();
      expect(mockDb.getFilteredPatientCount).toHaveBeenCalledWith([validFilter], true, 0);
      expect(result).toEqual({ status: 200, body: dbResult });
    });

    test('uses the default auto-include threshold', async () => {
      mockDb.getFilteredPatientCount.mockResolvedValue({
        count: 0,
        patient_ids: [],
      });

      await invokeController(filterController.getFilteredPatientCount, {
        body: { filters: [validFilter] },
        query: {},
      });

      expect(mockDb.getFilteredPatientCount).toHaveBeenCalledWith([validFilter], false, 20);
    });

    test('returns 500 when the database call fails', async () => {
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      mockDb.getFilteredPatientCount.mockRejectedValue(new Error('boom'));

      const result = await invokeController(filterController.getFilteredPatientCount, {
        body: { filters: [validFilter] },
        query: {},
      });

      expect(result).toEqual({
        status: 500,
        body: { error: 'Internal server error' },
      });
      errorSpy.mockRestore();
    });
  });

  describe('getBatchFilteredPatientCount', () => {
    test.each([
      ['a missing body', undefined, 'Missing required body parameter'],
      ['empty queries', { queries: [] }, 'Missing required body parameter'],
      ['a non-object query', { queries: [null] }, 'queries[0] must be an object'],
      [
        'empty query filters',
        { queries: [{ filters: [] }] },
        'queries[0].filters must be a non-empty array',
      ],
      [
        'an invalid nested filter',
        { queries: [{ filters: [{ ...validFilter, type: 'bad' }] }] },
        'queries[0]: filters[0].type must be one of',
      ],
    ])('returns 400 for %s', async (description, body, errorText) => {
      const result = await invokeController(filterController.getBatchFilteredPatientCount, {
        body,
      });

      expect(result.status).toBe(400);
      expect(result.body.error).toContain(errorText);
    });

    test('accepts a batch of 2000 queries and answers each one in order', async () => {
      mockDb.getFilteredPatientCount.mockImplementation(async () => ({
        count: 1,
        patient_ids: [],
      }));
      const queries = Array.from({ length: 2000 }, () => ({ filters: [validFilter] }));

      const result = await invokeController(filterController.getBatchFilteredPatientCount, {
        body: { queries },
      });

      expect(result.status).toBe(200);
      expect(result.body.results).toHaveLength(2000);
    });

    test('rejects batches over the maximum size', async () => {
      const queries = Array.from({ length: 5001 }, () => ({
        filters: [validFilter],
      }));

      const result = await invokeController(filterController.getBatchFilteredPatientCount, {
        body: { queries },
      });

      expect(result.status).toBe(400);
      expect(result.body.error).toContain('exceeds maximum of 5000');
    });

    test('returns successful and failed query results in order', async () => {
      const success = { count: 2, patient_ids: ['one', 'two'] };
      mockDb.getFilteredPatientCount
        .mockResolvedValueOnce(success)
        .mockRejectedValueOnce(new Error('bad query'));
      const queries = [
        {
          filters: [validFilter],
          includePatientIds: 'true',
          autoIncludeThreshold: 5,
        },
        {
          filters: [validFilter],
          autoIncludeThreshold: 'invalid',
        },
      ];

      const result = await invokeController(filterController.getBatchFilteredPatientCount, {
        body: { queries },
      });

      expect(mockDb.getFilteredPatientCount).toHaveBeenNthCalledWith(1, [validFilter], true, 5);
      expect(mockDb.getFilteredPatientCount).toHaveBeenNthCalledWith(2, [validFilter], false, 0);
      expect(result).toEqual({
        status: 200,
        body: {
          results: [success, { error: 'bad query', count: 0, patient_ids: [] }],
        },
      });
    });
  });

  describe('getPatientSummaries', () => {
    test.each([
      [undefined, 'Missing required body parameter'],
      [{ patient_ids: [] }, 'Missing required body parameter'],
      [{ patient_ids: [{}] }, 'patient_ids must contain only'],
      [{ patient_ids: ['  '] }, 'at least one non-empty ID'],
    ])('returns 400 for invalid input %#', async (body, errorText) => {
      const result = await invokeController(filterController.getPatientSummaries, { body });

      expect(result.status).toBe(400);
      expect(result.body.error).toContain(errorText);
    });

    test('normalizes IDs before fetching summaries', async () => {
      const summaries = [{ patient_id: '12', json_text: '{}' }];
      mockDb.getPatientSummariesByPatientIds.mockResolvedValue(summaries);

      const result = await invokeController(filterController.getPatientSummaries, {
        body: { patient_ids: [' 12 ', 34, ''] },
      });

      expect(mockDb.getPatientSummariesByPatientIds).toHaveBeenCalledWith(['12', '34']);
      expect(result).toEqual({ status: 200, body: summaries });
    });

    test('returns 500 when summary retrieval fails', async () => {
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      mockDb.getPatientSummariesByPatientIds.mockRejectedValue(new Error('boom'));

      const result = await invokeController(filterController.getPatientSummaries, {
        body: { patient_ids: ['12'] },
      });

      expect(result.status).toBe(500);
      expect(result.body).toEqual({ error: 'Internal server error' });
      errorSpy.mockRestore();
    });
  });
});
