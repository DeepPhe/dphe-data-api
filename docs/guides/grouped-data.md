---
title: Grouped Data
description: Discover DeepPhe attributes, cancers, concepts, and OMOP classes.
---

# Grouped data

Grouped endpoints let clients discover available classes, fetch instances for a class, and optionally include patient identifiers.

## Attributes

```bash
curl http://localhost:3333/v1/deepphe-api/deepphe/attributes/classes
curl "http://localhost:3333/v1/deepphe-api/deepphe/attributes/instances?groupname=Genes"
curl "http://localhost:3333/v1/deepphe-api/deepphe/attributes/summary?includePatientIds=false"
```

Each row's `level` says whether DeepPhe gave the value to a cancer (`cancer`) or to one of its tumors (`tumor`). A value given to both has a row for each. In the summary, `level_value_num_patients` counts the patients with the value at that level, and `value_num_patients` counts them at either. Databases without the `level` column return rows without these fields.

## Cancers

```bash
curl http://localhost:3333/v1/deepphe-api/deepphe/cancers/classes
curl "http://localhost:3333/v1/deepphe-api/deepphe/cancers/instances?classUri=Breast_Cancer"
curl "http://localhost:3333/v1/deepphe-api/deepphe/cancers/summary?includePatientIds=false"
```

## Concepts

```bash
curl http://localhost:3333/v1/deepphe-api/deepphe/concepts/classes
curl "http://localhost:3333/v1/deepphe-api/deepphe/concepts/instances?dpheGroup=Biomarkers"
curl "http://localhost:3333/v1/deepphe-api/deepphe/concepts/summary?includePatientIds=false"
```

## OMOP

```bash
curl http://localhost:3333/v1/deepphe-api/omop/classes
curl "http://localhost:3333/v1/deepphe-api/omop/instances?attribute=RACE"
curl "http://localhost:3333/v1/deepphe-api/omop/summary?includePatientIds=false"
```

Use the `/instances/patients` variants when a client needs patient identifier arrays with each instance row.
