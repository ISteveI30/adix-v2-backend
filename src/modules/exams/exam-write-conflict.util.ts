function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  return value as Record<string, unknown>;
}

function isSqlConflict(code: unknown): boolean {
  return code === '40001' || code === '40P01';
}

export function isExamWriteConflict(error: unknown): boolean {
  const failure = asRecord(error);
  if (!failure) {
    return false;
  }
  if (failure.code === 'P2034' || isSqlConflict(failure.code)) {
    return true;
  }
  const meta = asRecord(failure.meta);
  const adapter = asRecord(meta?.driverAdapterError);
  const causes = [asRecord(adapter?.cause), asRecord(failure.cause)];

  if (failure.code === 'P2010' || failure.name === 'DriverAdapterError') {
    if (
      isSqlConflict(meta?.code) ||
      causes.some(
        (cause) =>
          isSqlConflict(cause?.originalCode) ||
          isSqlConflict(cause?.code) ||
          cause?.kind === 'TransactionWriteConflict',
      )
    ) {
      return true;
    }
  }

  // Some adapter/runtime combinations expose SQLSTATE only in the raw error message.
  return [failure.message, meta?.message].some(
    (message) =>
      typeof message === 'string' &&
      /Raw query failed\.\s*Code:\s*[`'"]?(?:40001|40P01)[`'"]?\s*\./i.test(message),
  );
}
