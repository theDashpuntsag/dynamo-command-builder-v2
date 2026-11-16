import { describe, expect, expectTypeOf, it } from 'vite-plus/test';

import type { CustomBriefQueryCmdInput, CustomQueryCmdInput } from '../../types';

import { buildValidatedQueryCommand } from '../../command/query-command';
import {
  convertDynamoReadQueryRequest,
  convertDynamoReadQueryRequestToCustomQueryInput,
  getCustomQueryInputFromApiGatewayEvent,
} from '../query-request';

describe('convertDynamoReadQueryRequest', () => {
  it('preserves the previous name as an alias', () => {
    expect(convertDynamoReadQueryRequestToCustomQueryInput).toBe(convertDynamoReadQueryRequest);
  });
  it('converts typed composite keys and filters', () => {
    const input = convertDynamoReadQueryRequest({
      operation: 'QUERY',
      table: 'Orders',
      index: 'byTenantRegionAndDate',
      pkAttr1Name: 'tenantId',
      pkAttr1Value: 'tenant-1',
      pkAttr2Name: 'region',
      pkAttr2Value: 'MN',
      skAttr1Name: 'year',
      skAttr1Value: '2026',
      skAttr1ValueType: 'N',
      skAttr2Name: 'createdAt',
      skAttr2Condition: 'BETWEEN',
      skAttr2Value: '100',
      skAttr2Value2: '200',
      skAttr2ValueType: 'N',
      filterJoin: 'OR',
      filterAttr1Name: 'status',
      filterAttr1Condition: 'EQUAL_TO',
      filterAttr1Value: 'ACTIVE',
      filterAttr2Name: 'archivedAt',
      filterAttr2Condition: 'NOT_EXISTS',
      sorting: 'DESC',
      limit: '25',
    });

    expect(input).toStrictEqual({
      tableName: 'Orders',
      indexName: 'byTenantRegionAndDate',
      partitionKeys: { tenantId: 'tenant-1', region: 'MN' },
      sortKeys: {
        year: 2026,
        createdAt: { between: [100, 200] },
      },
      filterExpression: '#filter0 = :filter0 OR attribute_not_exists(#filter1)',
      filterJoin: 'OR',
      expressionAttributeNames: {
        '#filter0': 'status',
        '#filter1': 'archivedAt',
      },
      expressionAttributeValues: { ':filter0': 'ACTIVE' },
      limit: 25,
      consistentRead: false,
      scanIndexForward: false,
      returnConsumedCapacity: 'NONE',
    });
  });

  it('preserves projection aliases and avoids filter-token collisions', () => {
    const input = convertDynamoReadQueryRequest({
      operation: 'QUERY',
      table: 'Orders',
      pkAttr1Name: 'customerId',
      pkAttr1Value: 'cust-1',
      projectionExpression: '#filter0, createdAt',
      expressionAttributeNames: { '#filter0': 'projectedStatus' },
      filterAttr1Name: 'status',
      filterAttr1Condition: 'EQUAL_TO',
      filterAttr1Value: 'ACTIVE',
    });

    expect(input.expressionAttributeNames).toStrictEqual({
      '#filter0': 'projectedStatus',
      '#filter0_1': 'status',
    });
    expect(input.filterExpression).toBe('#filter0_1 = :filter0');
  });

  it('creates input accepted by the query command builder', () => {
    const customInput = convertDynamoReadQueryRequest({
      operation: 'QUERY',
      table: 'Orders',
      pkAttr1Name: 'customerId',
      pkAttr1Value: 'cust-1',
      skAttr1Name: 'createdAt',
      skAttr1Condition: 'GREATER_THAN_OR_EQUAL_TO',
      skAttr1Value: '100',
      skAttr1ValueType: 'N',
    });

    expect(buildValidatedQueryCommand(customInput)).toMatchObject({
      TableName: 'Orders',
      KeyConditionExpression: '#pk0 = :pk0 AND #sk0 >= :sk0',
      ExpressionAttributeValues: { ':pk0': 'cust-1', ':sk0': 100 },
    });
  });

  it('rejects scan requests', () => {
    expect(() => convertDynamoReadQueryRequest({ operation: 'SCAN', table: 'Orders' })).toThrow('Only QUERY requests');
  });

  it('rejects duplicate key attribute names', () => {
    expect(() =>
      convertDynamoReadQueryRequest({
        operation: 'QUERY',
        table: 'Orders',
        pkAttr1Name: 'id',
        pkAttr1Value: 'tenant-1',
        skAttr1Name: 'id',
        skAttr1Value: 'order-1',
      })
    ).toThrow('Duplicate query key attribute: "id"');
  });

  it('rejects pkAttr2 when pkAttr1 is missing', () => {
    expect(() =>
      convertDynamoReadQueryRequest({
        operation: 'QUERY',
        table: 'Orders',
        pkAttr2Name: 'region',
        pkAttr2Value: 'MN',
      })
    ).toThrow();
  });
});

describe('getCustomQueryInputFromApiGatewayEvent', () => {
  const defaultInput = {
    tableName: 'Orders',
    partitionKeys: { status: 'ACTIVE' },
  } as const;

  it('extracts and converts API Gateway query-string parameters', () => {
    expect(
      getCustomQueryInputFromApiGatewayEvent(
        {
          queryStringParameters: {
            operation: 'QUERY',
            table: 'Orders',
            pkAttr1Name: 'customerId',
            pkAttr1Value: 'customer-1',
            skAttr1Name: 'createdAt',
            skAttr1Condition: 'GREATER_THAN',
            skAttr1Value: '100',
            skAttr1ValueType: 'N',
            limit: '25',
          },
        },
        defaultInput
      )
    ).toStrictEqual({
      tableName: 'Orders',
      partitionKeys: { customerId: 'customer-1' },
      sortKeys: { createdAt: { gt: 100 } },
      filterJoin: 'AND',
      limit: 25,
      consistentRead: false,
      scanIndexForward: true,
      returnConsumedCapacity: 'NONE',
    });
  });

  it.each([
    {},
    { queryStringParameters: null },
    { queryStringParameters: {} },
    { queryStringParameters: { operation: undefined } },
  ])('returns the validated default when parameters are absent: %j', (event) => {
    expect(getCustomQueryInputFromApiGatewayEvent(event, defaultInput)).toStrictEqual({
      tableName: 'Orders',
      partitionKeys: { status: 'ACTIVE' },
      sortKeys: {},
      filterJoin: 'AND',
      consistentRead: false,
      scanIndexForward: true,
      returnConsumedCapacity: 'NONE',
    });
  });

  it('does not hide invalid provided parameters behind the default', () => {
    expect(() =>
      getCustomQueryInputFromApiGatewayEvent(
        {
          queryStringParameters: {
            operation: 'QUERY',
            table: 'Orders',
            pkAttr2Name: 'region',
            pkAttr2Value: 'MN',
          },
        },
        defaultInput
      )
    ).toThrow();
  });

  it('validates the default before returning it', () => {
    expect(() =>
      getCustomQueryInputFromApiGatewayEvent(
        { queryStringParameters: null },
        { tableName: 'Orders', partitionKeys: {} }
      )
    ).toThrow();
  });
});

describe('caller-owned table selection', () => {
  const params = { pkAttr1Name: 'id', pkAttr1Value: 'order-1', limit: '25' };

  it('omits the table when the request has no table', () => {
    const input = convertDynamoReadQueryRequest(params);
    expect(input).not.toHaveProperty('tableName');
    expect(input).toMatchObject({ partitionKeys: { id: 'order-1' }, limit: 25 });
    expect(buildValidatedQueryCommand({ ...input, tableName: 'Orders' })).toMatchObject({ TableName: 'Orders' });
  });

  it('supports event parameters without a table', () => {
    const input = getCustomQueryInputFromApiGatewayEvent(
      { queryStringParameters: params },
      { partitionKeys: { id: 'default' } }
    );
    expect(input).not.toHaveProperty('tableName');
    expect(input.partitionKeys).toEqual({ id: 'order-1' });
  });

  it.each([{}, { queryStringParameters: null }, { queryStringParameters: {} }])(
    'validates table-free defaults: %j',
    (event) => {
      const input = getCustomQueryInputFromApiGatewayEvent(event, { partitionKeys: { id: 'default' } });
      expect(input).not.toHaveProperty('tableName');
      expect(input.partitionKeys).toEqual({ id: 'default' });
      expect(input.consistentRead).toBe(false);
      expect(() => getCustomQueryInputFromApiGatewayEvent(event, { partitionKeys: {} })).toThrow();
    }
  );

  it('rejects an invalid supplied table', () => {
    expect(() => convertDynamoReadQueryRequest({ ...params, table: '' })).toThrow();
  });

  it('retains key and projection validation without a table', () => {
    expect(() => convertDynamoReadQueryRequest({ limit: '25' })).toThrow();
    expect(() => convertDynamoReadQueryRequest({ ...params, select: 'SPECIFIC_ATTRIBUTES' })).toThrow();
    expect(() =>
      getCustomQueryInputFromApiGatewayEvent({}, { partitionKeys: { id: '1' }, select: 'SPECIFIC_ATTRIBUTES' })
    ).toThrow();
  });
});

describe('brief query input inference', () => {
  const briefDefault: CustomBriefQueryCmdInput = { partitionKeys: { id: 'default' } };
  const fullDefault: CustomQueryCmdInput = { ...briefDefault, tableName: 'Orders' };

  it('preserves full and brief return types', () => {
    expectTypeOf(
      convertDynamoReadQueryRequest({ table: 'Orders', pkAttr1Name: 'id', pkAttr1Value: '1' })
    ).toEqualTypeOf<CustomQueryCmdInput>();
    expectTypeOf(getCustomQueryInputFromApiGatewayEvent({}, fullDefault)).toEqualTypeOf<CustomQueryCmdInput>();
    expectTypeOf(getCustomQueryInputFromApiGatewayEvent({}, briefDefault)).toEqualTypeOf<CustomBriefQueryCmdInput>();
    expectTypeOf(
      convertDynamoReadQueryRequest({ pkAttr1Name: 'id', pkAttr1Value: '1' })
    ).toEqualTypeOf<CustomBriefQueryCmdInput>();
  });

  it.each([{}, { queryStringParameters: null }, { queryStringParameters: {} }])(
    'infers brief mode for missing parameters: %j',
    (event) => {
      const result = getCustomQueryInputFromApiGatewayEvent(event, briefDefault);
      expect(result).not.toHaveProperty('tableName');
      expect(result.partitionKeys).toEqual({ id: 'default' });
    }
  );

  it('infers brief mode for supplied parameters and ignores the request table', () => {
    const result = getCustomQueryInputFromApiGatewayEvent(
      { queryStringParameters: { table: 'UntrustedTable', pkAttr1Name: 'id', pkAttr1Value: '1' } },
      briefDefault
    );
    expect(result).not.toHaveProperty('tableName');
    expect(result.partitionKeys).toEqual({ id: '1' });
  });

  it('requires a request table when the default selects full input', () => {
    expect(() =>
      getCustomQueryInputFromApiGatewayEvent(
        { queryStringParameters: { pkAttr1Name: 'id', pkAttr1Value: '1' } },
        fullDefault
      )
    ).toThrow();
  });

  it('retains validation for inferred brief defaults', () => {
    expect(() => getCustomQueryInputFromApiGatewayEvent({}, { partitionKeys: {} })).toThrow();
  });
});
