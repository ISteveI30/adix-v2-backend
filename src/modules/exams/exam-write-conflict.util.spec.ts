import { isExamWriteConflict } from './exam-write-conflict.util';

describe('Exam write conflicts', () => {
  it.each([
    { code: 'P2034' },
    { code: '40001' },
    { code: 'P2010', meta: { code: '40P01' } },
    { code: 'P2010', meta: { driverAdapterError: { cause: { originalCode: '40001' } } } },
    { name: 'DriverAdapterError', cause: { kind: 'TransactionWriteConflict' } },
    new Error(
      'Raw query failed. Code: `40001`. Message: `could not serialize access due to concurrent update`',
    ),
    { code: 'P2010', message: 'Raw query failed. Code: `40P01`. Message: deadlock detected' },
  ])('recognizes a serialization conflict: %j', (error) => {
    expect(isExamWriteConflict(error)).toBe(true);
  });

  it.each([
    null,
    { code: 'P2002' },
    { code: 'P2010', meta: { code: '23514' } },
    new Error('Raw query failed. Code: `23514`. Message: check constraint'),
    new Error('Unexpected error'),
  ])('does not mask unrelated errors: %j', (error) => {
    expect(isExamWriteConflict(error)).toBe(false);
  });
});
