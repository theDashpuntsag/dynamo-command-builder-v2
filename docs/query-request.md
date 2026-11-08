# Query request parsing

Use `convertDynamoReadQueryRequest` to convert raw query parameters directly. Use `getCustomQueryInputFromApiGatewayEvent` to read an API Gateway event and provide a fallback when query parameters are absent.

`convertDynamoReadQueryRequestToCustomQueryInput` remains available as a deprecated compatibility alias. New code should use `convertDynamoReadQueryRequest`.

Both functions validate and convert input; they do not execute a DynamoDB query. Pass their result to `buildValidatedQueryCommand` to build the AWS command input.

```ts
import {
  buildValidatedQueryCommand,
  convertDynamoReadQueryRequest,
  getCustomQueryInputFromApiGatewayEvent,
} from 'dynamo-craft';
```

The examples below assume those imports. Each example can be used independently.

## Parameter names and modes

| Raw query parameter                                     | Converted property      | Meaning                                      |
| ------------------------------------------------------- | ----------------------- | -------------------------------------------- |
| `table`                                                 | `tableName`             | Target table; required in the default mode   |
| `index`                                                 | `indexName`             | Optional target index                        |
| `pkAttr1Name`, `pkAttr1Value`                           | `partitionKeys`         | First partition attribute and equality value |
| `pkAttr2Name` through `pkAttr4Name` and matching values | `partitionKeys`         | Additional partition attributes              |
| `skAttr1Name` through `skAttr4Name` and matching values | `sortKeys`              | Ordered sort attributes                      |
| `skAttrNCondition`                                      | Sort-condition operator | Defaults to `EQUAL_TO`                       |
| `pkAttrNValueType`, `skAttrNValueType`                  | Native key value type   | Defaults to `S`; use `N` for numbers         |

`operation` defaults to `QUERY`. These functions reject `SCAN`.

| Option                                | Request table                      | Return type                                                                                |
| ------------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------ |
| Omitted or `{ omitTableName: false }` | Required as `table`                | `CustomQueryCmdInput`, including `tableName`                                               |
| `{ omitTableName: true }`             | Ignored, whether present or absent | `CustomQueryInputWithoutTableName`, equivalent to `Omit<CustomQueryCmdInput, 'tableName'>` |

Omitting the table does not omit the index. You can use `index` in either mode.

## 1. With a table, without an index: one partition key

This queries the base table. No `indexName` is included in the output.

```ts
const params = {
  table: 'Orders',
  pkAttr1Name: 'customerId',
  pkAttr1Value: 'customer-1',
};

// Convert parameters directly.
const directInput = convertDynamoReadQueryRequest(params);

// Or extract the same parameters from an API Gateway event.
const eventInput = getCustomQueryInputFromApiGatewayEvent(
  { queryStringParameters: params },
  {
    tableName: 'Orders',
    partitionKeys: { customerId: 'default-customer' },
  }
);

// Both results include:
// tableName: 'Orders'
// partitionKeys: { customerId: 'customer-1' }
// sortKeys: {}
// Neither result includes indexName.
const commandInput = buildValidatedQueryCommand(directInput);
// commandInput.TableName === 'Orders'
```

## 2. Without a table, without an index: caller owns the table

Pass `{ omitTableName: true }`. The fallback can also omit `tableName`. Add the fixed table after parsing.

```ts
const params = {
  pkAttr1Name: 'customerId',
  pkAttr1Value: 'customer-1',
};

const directInput = convertDynamoReadQueryRequest(params, {
  omitTableName: true,
});

const eventInput = getCustomQueryInputFromApiGatewayEvent(
  { queryStringParameters: params },
  { partitionKeys: { customerId: 'default-customer' } },
  { omitTableName: true }
);

// Both results omit tableName and indexName.
// partitionKeys: { customerId: 'customer-1' }
const commandInput = buildValidatedQueryCommand({
  ...eventInput,
  tableName: 'Orders',
});
```

If the request includes `table: 'AnotherTable'` in this mode, that value is ignored and the result still has no `tableName`.

## 3. With a table and index: one partition key

The index in this example has a single partition attribute, `status`.

```ts
const params = {
  table: 'Orders',
  index: 'byStatus',
  pkAttr1Name: 'status',
  pkAttr1Value: 'ACTIVE',
};

const directInput = convertDynamoReadQueryRequest(params);

const eventInput = getCustomQueryInputFromApiGatewayEvent(
  { queryStringParameters: params },
  {
    tableName: 'Orders',
    indexName: 'byStatus',
    partitionKeys: { status: 'PENDING' },
  }
);

// Both results include:
// tableName: 'Orders'
// indexName: 'byStatus'
// partitionKeys: { status: 'ACTIVE' }
const commandInput = buildValidatedQueryCommand(eventInput);
// commandInput.IndexName === 'byStatus'
```

## 4. Without a table, with an index: one partition key

The parser returns `indexName`; the caller supplies `tableName`.

```ts
const params = {
  index: 'byStatus',
  pkAttr1Name: 'status',
  pkAttr1Value: 'ACTIVE',
};

const directInput = convertDynamoReadQueryRequest(params, {
  omitTableName: true,
});

const eventInput = getCustomQueryInputFromApiGatewayEvent(
  { queryStringParameters: params },
  { indexName: 'byStatus', partitionKeys: { status: 'PENDING' } },
  { omitTableName: true }
);

// Both results omit tableName and include:
// indexName: 'byStatus'
// partitionKeys: { status: 'ACTIVE' }
const commandInput = buildValidatedQueryCommand({
  ...directInput,
  tableName: 'Orders',
});
```

## 5. Index with four partition attributes

This example assumes an existing multi-attribute GSI named `byTenantRegionStoreStatus`, whose partition attributes are `tenantId`, `region`, `storeId`, and `status`. All four conditions are equality conditions.

```ts
const params = {
  table: 'Orders',
  index: 'byTenantRegionStoreStatus',
  pkAttr1Name: 'tenantId',
  pkAttr1Value: 'tenant-1',
  pkAttr2Name: 'region',
  pkAttr2Value: 'MN',
  pkAttr3Name: 'storeId',
  pkAttr3Value: 'store-7',
  pkAttr4Name: 'status',
  pkAttr4Value: 'ACTIVE',
};

const directInput = convertDynamoReadQueryRequest(params);

const eventInput = getCustomQueryInputFromApiGatewayEvent(
  { queryStringParameters: params },
  {
    tableName: 'Orders',
    indexName: 'byTenantRegionStoreStatus',
    partitionKeys: {
      tenantId: 'tenant-1',
      region: 'MN',
      storeId: 'store-7',
      status: 'PENDING',
    },
  }
);

// Both results include:
// partitionKeys: {
//   tenantId: 'tenant-1', region: 'MN', storeId: 'store-7', status: 'ACTIVE'
// }
const commandInput = buildValidatedQueryCommand(directInput);
```

For caller-owned table selection, remove `table` from `params`, remove `tableName` from the event fallback, and pass `{ omitTableName: true }` to either function. The four partition attributes and `indexName` are preserved.

## 6. Index with one partition attribute and four sort attributes

This example assumes a multi-attribute GSI named `byTenantDateSequence`, with partition attribute `tenantId` and sort attributes `year`, `month`, `day`, and `sequence`, in that order. The first three sort conditions use equality; the final one uses a range.

```ts
const params = {
  index: 'byTenantDateSequence',
  pkAttr1Name: 'tenantId',
  pkAttr1Value: 'tenant-1',
  skAttr1Name: 'year',
  skAttr1Value: '2026',
  skAttr1ValueType: 'N',
  skAttr2Name: 'month',
  skAttr2Value: '11',
  skAttr2ValueType: 'N',
  skAttr3Name: 'day',
  skAttr3Value: '8',
  skAttr3ValueType: 'N',
  skAttr4Name: 'sequence',
  skAttr4Condition: 'BETWEEN',
  skAttr4Value: '100',
  skAttr4Value2: '200',
  skAttr4ValueType: 'N',
};

const directInput = convertDynamoReadQueryRequest(params, {
  omitTableName: true,
});

const eventInput = getCustomQueryInputFromApiGatewayEvent(
  { queryStringParameters: params },
  {
    indexName: 'byTenantDateSequence',
    partitionKeys: { tenantId: 'tenant-1' },
    sortKeys: {
      year: 2026,
      month: 11,
      day: 8,
      sequence: { between: [100, 200] },
    },
  },
  { omitTableName: true }
);

// Both results omit tableName and include:
// indexName: 'byTenantDateSequence'
// partitionKeys: { tenantId: 'tenant-1' }
// sortKeys: {
//   year: 2026,
//   month: 11,
//   day: 8,
//   sequence: { between: [100, 200] }
// }
const commandInput = buildValidatedQueryCommand({
  ...eventInput,
  tableName: 'Orders',
});
```

To include the table during parsing, add `table: 'Orders'` to `params`, add `tableName: 'Orders'` to the fallback, and omit the options argument.

## 7. Missing parameters and fallback behavior

The event helper uses the fallback only when parameters are missing, `null`, empty, or contain only `undefined` values.

```ts
const input = getCustomQueryInputFromApiGatewayEvent(
  { queryStringParameters: null },
  {
    indexName: 'byStatus',
    partitionKeys: { status: 'ACTIVE' },
    limit: 25,
  },
  { omitTableName: true }
);

// input has no tableName, and includes:
// indexName: 'byStatus'
// partitionKeys: { status: 'ACTIVE' }
// limit: 25
```

The fallback is validated. It is not merged into supplied query parameters. For example, if the event supplies key parameters without `index`, an `indexName` in the fallback will not be carried over. In default mode, a request missing `table` fails even if the fallback has `tableName`.

Invalid supplied parameters throw instead of selecting the fallback. The direct converter has no fallback argument.

## Key rules and normalized defaults

- Supply `pkAttr1Name` and `pkAttr1Value`. Up to four partition attributes and four sort attributes are supported by the parser and builder.
- Match the actual table or index key schema. Parsing does not inspect DynamoDB metadata or create an index. Multi-attribute examples require a matching multi-attribute GSI; see [Query Command](query-command.md).
- Use distinct attribute names across partition and sort keys.
- Supply sort attributes in index order. A range or prefix condition must be the final sort condition; earlier sort conditions must use equality.
- `BETWEEN` requires both `skAttrNValue` and `skAttrNValue2`. Other sort operators accept one value.
- Raw API values are strings. `ValueType: 'N'` converts numeric key strings to native numbers; omitted value types default to strings.
- With no sort conditions, the result includes `sortKeys: {}`.
- Both functions apply defaults including `filterJoin: 'AND'`, `consistentRead: false`, `scanIndexForward: true`, and `returnConsumedCapacity: 'NONE'`.

If the caller also owns index selection, omit `index` from raw parameters and add the fixed `indexName` after spreading the parsed result, just as with `tableName`.
