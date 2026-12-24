---
title: Cohort Filtering
description: Count patients matching DeepPhe filter criteria.
---

# Cohort filtering

The filter API counts patients matching a set of independent criteria. Use it when a client needs to build cohorts without downloading all patient records.

## Count matching patients

```bash
curl -X POST "http://localhost:3333/v1/deepphe-api/deepphe/filter/count" \
  -H "Content-Type: application/json" \
  -d '{
    "filters": [
      {
        "type": "omop",
        "class": "RACE",
        "instances": ["White", "Black"]
      },
      {
        "type": "attributes",
        "class": "Behavior",
        "instances": ["Benign", "Invasive"]
      }
    ]
  }'
```

Within a single filter item, `instances` are combined with OR. Across filter items, results are combined with AND.

## Match any of several classes

An item can be `anyOf`, a list of items. A patient matches it by matching any one of them. Use it when one criterion covers values from more than one class or type:

```json
{
  "anyOf": [
    { "type": "attributes", "class": "Course", "instances": ["Relapse"] },
    { "type": "concepts", "class": "Clinical Course of Disease", "instances": ["Relapse"] }
  ]
}
```

The other items in `filters` still apply as well. An `anyOf` can't contain another `anyOf`, and it can't stand beside `type`, `class` or `instances` in the same item. An API without `anyOf` answers it with a 400 error.

## Cancer or tumor values

DeepPhe gives an attribute value to a cancer or to one of its tumors, and the two can differ. An `attributes` item matches both. Add `level` to match only one:

```json
{ "type": "attributes", "class": "Grade", "level": "tumor", "instances": ["Grade2"] }
```

`level` is `cancer` or `tumor`. A database built before `attributes_by_group` had a `level` column can't answer this. The API then returns a 400 error instead of counting both. Reload the database with a current `dphe-db-pipeline` to add the column.

## Include patient IDs

Set `includePatientIds=true` to include matching patient identifiers:

```bash
curl -X POST "http://localhost:3333/v1/deepphe-api/deepphe/filter/count?includePatientIds=true" \
  -H "Content-Type: application/json" \
  -d '{"filters":[{"type":"omop","class":"GENDER","instances":["Female"]}]}'
```

The API may also include patient IDs automatically when the match count is below `autoIncludeThreshold`.

## Batch independent counts

Use `/filter/count/batch` to collapse many independent count requests into one round trip:

```bash
curl -X POST "http://localhost:3333/v1/deepphe-api/deepphe/filter/count/batch" \
  -H "Content-Type: application/json" \
  -d '{
    "queries": [
      {"filters":[{"type":"omop","class":"RACE","instances":["White"]}]},
      {"filters":[{"type":"omop","class":"RACE","instances":["Black"]}]}
    ]
  }'
```
