export class AccountingError extends Error {
  code: string;
  retryable: boolean;
  status?: number;
  providerCode?: string;

  constructor(
    message: string,
    options: {
      code?: string;
      retryable?: boolean;
      status?: number;
      providerCode?: string;
    } = {},
  ) {
    super(message);
    this.name = "AccountingError";
    this.code = options.code || "accounting_error";
    this.retryable = options.retryable ?? false;
    this.status = options.status;
    this.providerCode = options.providerCode;
  }
}

export function isAccountingError(error: unknown): error is AccountingError {
  return error instanceof AccountingError;
}

export function normalizeProviderError(error: unknown, fallback = "Accounting provider error"): AccountingError {
  if (error instanceof AccountingError) return error;
  if (error instanceof Error) {
    return new AccountingError(error.message || fallback, { code: "provider_error", retryable: false });
  }
  return new AccountingError(fallback, { code: "provider_error", retryable: false });
}
