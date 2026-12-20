/** Subset of the Enable Banking API types we use. Field names match the API. */

export type PsuType = 'personal' | 'business';

export interface Aspsp {
  name: string;
  country: string;
  logo?: string;
  psu_types?: PsuType[];
  bic?: string;
  beta?: boolean;
  /** Seconds. */
  maximum_consent_validity?: number;
  required_psu_headers?: string[];
}

export interface AspspRef {
  name: string;
  country: string;
}

export interface StartAuthRequest {
  access: {
    valid_until: string;
    balances?: boolean;
    transactions?: boolean;
    transactions_extended_history?: boolean;
  };
  aspsp: AspspRef;
  state: string;
  redirect_url: string;
  psu_type?: PsuType;
  language?: string;
}

export interface StartAuthResponse {
  url: string;
  authorization_id: string;
  psu_id_hash?: string;
}

export interface AccountIdentification {
  iban?: string | null;
  other?: { identification?: string; scheme_name?: string } | null;
}

export interface AccountResource {
  uid: string;
  identification_hash?: string;
  identification_hashes?: string[];
  account_id?: AccountIdentification | null;
  all_account_ids?: { identification?: string; scheme_name?: string }[] | null;
  name?: string | null;
  details?: string | null;
  usage?: string | null;
  cash_account_type?: string | null;
  product?: string | null;
  currency?: string | null;
}

export interface CreateSessionResponse {
  session_id: string;
  accounts: AccountResource[];
  aspsp: AspspRef;
  psu_type: PsuType;
  access: { valid_until: string };
}

export type SessionStatus =
  | 'AUTHORIZED'
  | 'CANCELLED'
  | 'CLOSED'
  | 'EXPIRED'
  | 'INVALID'
  | 'PENDING_AUTHORIZATION'
  | 'RETURNED_FROM_BANK'
  | 'REVOKED';

export interface GetSessionResponse {
  status: SessionStatus;
  accounts?: string[];
  aspsp: AspspRef;
  access: { valid_until: string };
}

export interface Amount {
  currency: string;
  amount: string;
}

export interface BalanceResource {
  name?: string;
  balance_amount: Amount;
  balance_type: string;
  last_change_date_time?: string | null;
  reference_date?: string | null;
}

export interface Party {
  name?: string | null;
}

export type TransactionStatus = 'BOOK' | 'PDNG' | 'HOLD' | 'SCHD' | 'CNCL' | 'RJCT' | 'OTHR';

export interface EbTransaction {
  entry_reference?: string | null;
  transaction_id?: string | null;
  merchant_category_code?: string | null;
  transaction_amount: Amount;
  creditor?: Party | null;
  creditor_account?: AccountIdentification | null;
  debtor?: Party | null;
  debtor_account?: AccountIdentification | null;
  bank_transaction_code?: { description?: string | null; code?: string | null; sub_code?: string | null } | null;
  credit_debit_indicator: 'CRDT' | 'DBIT';
  status: TransactionStatus;
  booking_date?: string | null;
  value_date?: string | null;
  transaction_date?: string | null;
  balance_after_transaction?: Amount | null;
  reference_number?: string | null;
  remittance_information?: string[] | null;
  note?: string | null;
}

export interface TransactionsPage {
  transactions: EbTransaction[];
  continuation_key?: string | null;
}

export type FetchStrategy = 'default' | 'longest';

export interface TransactionsQuery {
  date_from?: string;
  date_to?: string;
  strategy?: FetchStrategy;
  transaction_status?: TransactionStatus;
}

/** PSU headers mark a request as "user present", lifting the ~4/day background limit. */
export type PsuHeaders = Record<string, string>;
