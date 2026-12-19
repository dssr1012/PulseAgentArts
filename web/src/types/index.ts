// PulseExpends - Core Type Definitions

// ============ Enums ============

export type Currency = 'ARS' | 'USD' | 'EUR';

export type AuthProvider = 'traditional' | 'google_sso' | 'hybrid';

export type TransactionType = 'expense' | 'income';

export type TransactionSource = 'manual' | 'statement' | 'notification_capture' | 'mcp' | 'whatsapp' | 'recurring';

export type ConfirmationStatus = 'confirmed' | 'pending_confirmation';

export type CardType = 'Visa' | 'Mastercard' | 'AmericanExpress';
export type CardMode = 'debit' | 'credit';

export type PaymentMethod = 'cash' | 'card';

export type CircleRole = 'admin' | 'member';

export type InvitationStatus = 'pending' | 'sent' | 'accepted' | 'expired' | 'delivery_failed';

export type AnomalySeverity = 'alert' | 'critical';

export type AnomalyType = 'amount_discrepancy' | 'orphaned_duplicate' | 'possible_duplicate';

export type AnomalyResolution = 'associated' | 'edited' | 'discarded' | 'duplicate_kept' | 'not_duplicate';

export type AnomalyAction =
  | 'associate'
  | 'edit'
  | 'discard'
  | 'keep_primary'
  | 'keep_duplicate'
  | 'not_duplicate';

export type AnomalyStatus = 'open' | 'resolved';

// ============ Auth Types ============

export interface User {
  id: string;
  email: string;
  given_name: string;
  picture_url: string | null;
  auth_provider: AuthProvider;
  circle_id: string | null;
  circle_role: CircleRole | null;
  circles: { id: string; name: string; role: string }[];
  created_at: string;
  must_change_password: boolean;
}

export interface AuthTokens {
  access_token: string;
  refresh_token: string;
}

export interface AuthResponse {
  access_token: string;
  refresh_token: string;
  user: User;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface RegisterRequest {
  email: string;
  password: string;
  given_name: string;
}

// ============ Circle Types ============

export interface FamilyCircle {
  id: string;
  name: string;
  admin_user_id: string;
  base_currency: Currency;
  created_at: string;
}

export interface CircleMember {
  user_id: string;
  given_name: string;
  email: string;
  picture_url: string | null;
  role: CircleRole;
  joined_at: string;
}

export interface CircleDetail {
  circle: FamilyCircle;
  members: CircleMember[];
}

export interface CreateCircleRequest {
  name: string;
  base_currency: Currency;
}

// ============ Invitation Types ============

export interface Invitation {
  id: string;
  group_id: string;
  email: string;
  status: InvitationStatus;
  expires_at: string;
  accepted_at: string | null;
  created_at: string;
}

export interface CreateInvitationRequest {
  email: string;
}

export interface InvitationValidation {
  valid: boolean;
  circle_name: string;
  inviter_name: string;
  expires_at: string;
}

// ============ Category Types ============

export interface Category {
  id: string;
  group_id: string;
  name: string;
  icon: string | null;
  is_default: boolean;
  created_at: string;
}

export interface CreateCategoryRequest {
  name: string;
  icon?: string;
}

// ============ Budget Types ============

export interface Budget {
  id: string;
  group_id: string;
  category_id: string;
  year: number;
  month: number;
  planned_amount: number;
  estimated_amount: number | null;
  due_day: number | null;
  funding_source_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface BudgetMonthReport {
  month: number;
  planned: number;
  estimated: number | null;
  due_day: number | null;
  real: number;
  variance: number;
}

export interface BudgetCategoryReport {
  category_id: string;
  name: string;
  icon: string | null;
  funding_source_id: string | null;
  funding_source_name: string | null;
  months: BudgetMonthReport[];
  annual_planned: number;
  annual_real: number;
  annual_variance: number;
}

export interface BudgetTotalsMonth {
  month: number;
  planned: number;
  real: number;
  income: number;
  cumulative_variance: number;
}

export interface BudgetReport {
  year: number;
  categories: BudgetCategoryReport[];
  totals: {
    months: BudgetTotalsMonth[];
    annual_planned: number;
    annual_real: number;
    annual_income: number;
  };
}

// ============ Card Cycle Types ============

export interface CardCycleMonth {
  month: number;
  consumption: number;
  interest: number | null;
  manual_interest: number | null;
  auto_interest: number | null;
  interest_source: 'manual' | 'auto' | null;
  min_payment: number | null;
  statement_close_date: string | null;
  statement_due_date: string | null;
  planned_payment: number | null;
  real_payment: number;
  balance: number;
  projected_balance: number;
  is_actual: boolean;
}

export interface CardCycleCardEntry {
  card: {
    id: string;
    bank_name: string;
    card_type: string;
    last_four_digits: string;
    tag: string | null;
    credit_limit: number | null;
    financing_rate: number | null;
    closing_day: number | null;
    due_day: number | null;
  };
  opening_balance: number;
  months: CardCycleMonth[];
  totals: {
    consumption: number;
    interest: number;
    planned_payment: number;
    real_payment: number;
    end_balance: number;
    end_projected_balance: number;
  };
}

export interface CardCycleResponse {
  year: number;
  cards: CardCycleCardEntry[];
}

// ============ Debt Types ============

export interface Debt {
  id: string;
  title: string | null;
  installment_amount: number;
  installment_interest: number | null;
  total_installments: number;
  current_installment: number;
  remaining: number;
  remaining_debt: number;
  remaining_interest: number | null;
  can_prepay: boolean | null;
  is_active: boolean;
  next_execution_date: string | null;
  card: { id: string; bank_name: string; last_four_digits: string } | null;
}

export interface DebtsResponse {
  debts: Debt[];
  totals: {
    active_count: number;
    monthly_commitment: number;
    remaining_debt: number;
    remaining_interest: number;
  };
}

// ============ Savings Goal Types ============

export interface SavingsGoal {
  id: string;
  name: string;
  target_amount: number | null;
  target_date: string | null;
  is_archived: boolean;
  balance: number;
  movement_count: number;
  last_movement_date: string | null;
  created_at: string;
}

export interface SavingsGoalsResponse {
  goals: SavingsGoal[];
}

export interface SavingsGoalMovement {
  id: string;
  goal_id: string;
  date: string;
  amount: number;
  description: string | null;
  created_at: string;
}

export interface SavingsGoalMovementsResponse {
  movements: SavingsGoalMovement[];
}

// ============ Trip Types ============

export type TripStatus = 'wishlist' | 'planned' | 'done';

export interface Trip {
  id: string;
  destination: string;
  target_year: number | null;
  estimated_cost: number | null;
  status: TripStatus;
  notes: string | null;
  sort_order: number | null;
  created_at: string;
}

export interface TripsResponse {
  trips: Trip[];
}

// ============ Funding Source Types ============

export type FundingSourceKind = 'person' | 'account' | 'other';

export interface FundingSource {
  id: string;
  name: string;
  kind: FundingSourceKind;
  is_archived: boolean;
  planned_income: number;
  budget_count: number;
  payroll_paid: number;
  payment_count: number;
  created_at: string;
}

export interface FundingSourcesResponse {
  year: number;
  sources: FundingSource[];
}

// ============ Domestic Payroll Types ============

export interface DomesticEmployee {
  id: string;
  name: string;
  hourly_rate: number;
  is_active: boolean;
  notes: string | null;
  cbu: string | null;
  alias: string | null;
  created_at: string;
}

export interface DomesticEmployeesResponse {
  employees: DomesticEmployee[];
}

export interface DomesticWorkLog {
  id: string;
  employee_id: string;
  date: string;
  hours: number;
  note: string | null;
  created_at: string;
}

export interface DomesticWorkLogsResponse {
  work_logs: DomesticWorkLog[];
}

export interface DomesticPayment {
  id: string;
  employee_id: string;
  date: string;
  amount: number;
  funding_source_id: string | null;
  funding_source_name: string | null;
  note: string | null;
  created_at: string;
}

export interface DomesticPaymentsResponse {
  payments: DomesticPayment[];
}

export interface PayrollMonthReport {
  month: number;
  hours: number;
  gross: number;
  seniority: number;
  paid: number;
}

export interface PayrollEmployeeReport {
  id: string;
  name: string;
  hourly_rate: number;
  is_active: boolean;
  months: PayrollMonthReport[];
  totals: {
    hours: number;
    gross: number;
    seniority: number;
    paid: number;
    balance: number;
  };
}

export interface PayrollReport {
  year: number;
  employees: PayrollEmployeeReport[];
}

// ============ Transaction Types ============

export interface Transaction {
  id: string;
  group_id: string;
  user_id: string;
  user_name: string;
  type: TransactionType;
  amount: number;
  currency: Currency;
  category_id: string;
  category_name: string;
  description: string | null;
  merchant_name: string | null;
  is_private: boolean;
  hidden_until: string | null;
  source: TransactionSource;
  confirmation_status: ConfirmationStatus;
  transaction_date: string;
  payment_method: PaymentMethod;
  card_id: string | null;
  card: { id: string; bank_name: string; last_four_digits: string; tag: string | null; card_mode: CardMode } | null;
  recurring_transaction_id: string | null;
  installment_number: number | null;
  created_at: string;
}

export interface CreateExpenseRequest {
  amount: number;
  currency: Currency;
  category_id: string;
  description?: string;
  merchant_name?: string;
  transaction_date: string;
  is_private?: boolean;
  hidden_until?: string;
  source?: TransactionSource;
  confirmation_status?: ConfirmationStatus;
}

export interface CreateIncomeRequest {
  amount: number;
  currency: Currency;
  category_id?: string;
  description?: string;
  income_date: string;
}

export interface TransactionQuery {
  page?: number;
  limit?: number;
  currency?: Currency;
  category_id?: string;
  from_date?: string;
  to_date?: string;
  search?: string;
  type?: TransactionType;
}

export interface PaginatedResponse<T> {
  data: T[];
  total: number;
  page: number;
  limit: number;
  total_pages: number;
}

// ============ Balance Types ============

export interface BalanceResponse {
  total_income: number;
  total_expenses: number;
  net_balance: number;
  base_currency: Currency;
  breakdown_by_currency: Record<string, { income: number; expenses: number }>;
  breakdown_by_category: Record<string, number>;
  consolidated_total?: number;
  rates_stale?: boolean;
  last_rate_fetch?: string;
  total_card_payments?: number;
  cash_flow?: {
    cash_expenses: number;
    card_payments: number;
    total_outflow: number;
  };
}

// ============ Card Types ============

export interface CreditCard {
  id: string;
  group_id: string;
  bank_name: string;
  card_type: CardType;
  card_mode: CardMode;
  last_four_digits: string;
  tag: string | null;
  created_at: string;
  credit_limit: number | null;
  financing_rate: number | null;
  closing_day: number | null;
  due_day: number | null;
}

export interface ParsedComprobante {
  amount: number;
  currency: string;
  category?: string;
  description?: string;
  merchant_name?: string;
  payment_method?: string;
  card_identifier?: string;
  transaction_date?: string;
  confidence: number;
}

export interface CardPayment {
  id: string;
  group_id: string;
  user_id: string;
  card_id: string;
  amount: number;
  currency: Currency;
  payment_date: string;
  statement_id: string | null;
  source: string;
  description: string | null;
  created_at: string;
  card?: CreditCard;
}

export interface CardBalance {
  card: CreditCard;
  total_expenses: number;
  total_payments: number;
  balance: number;
}

export interface CreateCardRequest {
  bank_name: string;
  card_type: CardType;
  card_mode: CardMode;
  last_4_digits: string;
  tag?: string;
}

export interface UpdateCardRequest {
  bank_name?: string;
  card_type?: CardType;
  card_mode?: CardMode;
  last_4_digits?: string;
  tag?: string;
}

// ============ Recurring Transaction Types ============

export type RecurringFrequency = 'weekly' | 'monthly' | 'yearly';

export interface RecurringTransaction {
  id: string;
  group_id: string;
  user_id: string;
  type: TransactionType;
  description: string | null;
  merchant_name: string | null;
  amount: number;
  currency: Currency;
  category_id: string;
  payment_method: PaymentMethod;
  card_id: string | null;
  frequency: RecurringFrequency;
  interval: number;
  day_of_month: number | null;
  start_date: string;
  end_date: string | null;
  next_execution_date: string;
  last_execution_date: string | null;
  is_active: boolean;
  total_installments: number | null;
  current_installment: number | null;
  original_amount: number | null;
  created_at: string;
  updated_at: string;
  category?: Category;
  card?: CreditCard | null;
}

export interface CreateRecurringTransactionRequest {
  description: string;
  merchant_name?: string;
  amount: number;
  currency: Currency;
  category_id: string;
  type?: TransactionType;
  payment_method?: PaymentMethod;
  card_id?: string;
  frequency: RecurringFrequency;
  interval?: number;
  day_of_month?: number;
  start_date: string;
  end_date?: string;
  total_installments?: number;
  original_amount?: number;
}

export interface UpdateRecurringTransactionRequest {
  description?: string;
  merchant_name?: string;
  amount?: number;
  currency?: Currency;
  category_id?: string;
  payment_method?: PaymentMethod;
  card_id?: string;
  frequency?: RecurringFrequency;
  interval?: number;
  day_of_month?: number;
  end_date?: string;
  is_active?: boolean;
}

// ============ Statement Types ============

export interface StatementItem {
  date: string;
  description: string;
  amount: number;
  currency: Currency;
}

export interface AdditionalStatementInfo {
  preview_id: string;
  card_id: string;
  card_last_four: string;
  holder_name?: string;
  item_count: number;
  total_amount: number;
}

export interface StatementPreview {
  preview_id: string;
  closing_date: string;
  due_date: string;
  total_amount: number;
  min_payment: number;
  currency: Currency;
  items: StatementItem[];
  // Statements created for other cards bundled in the same resumen
  // (e.g. the additional card of a Santander "Resumen Visa").
  additional_statements?: AdditionalStatementInfo[];
}

export interface ConfirmStatementRequest {
  items?: StatementItem[];
}

export interface ReconciledItem {
  id: string;
  date: string;
  description: string;
  amount: number;
  currency: Currency;
  matched: boolean;
  suggested_category_id: string | null;
  matched_expense: {
    id: string;
    description: string | null;
    amount: number;
    transaction_date: string;
    payment_method: string;
    source: string;
  } | null;
}

export interface ReconciliationResult {
  preview_id: string;
  card_id: string;
  card_last_four: string;
  card_bank: string;
  financing_rate: number | null;
  closing_date: string;
  due_date: string;
  total_amount: number;
  min_payment: number;
  currency: Currency;
  is_confirmed: boolean;
  items: ReconciledItem[];
  summary: {
    total: number;
    matched: number;
    unmatched: number;
  };
}

export interface AcceptItemsRequest {
  items: { statementItemId: string; categoryId?: string }[];
}

export interface ReportFraudRequest {
  statementItemIds: string[];
}

// ============ Anomaly Types ============

export interface AnomalyAlert {
  id: string;
  expense_id: string;
  expense: Transaction;
  duplicate_expense_id: string | null;
  duplicate_expense: Transaction | null;
  severity: AnomalySeverity;
  reason: AnomalyType;
  matched_statement_item_id: string | null;
  available_actions: AnomalyAction[];
  created_at: string;
}

export interface ResolveDuplicateRequest {
  action: 'keep_primary' | 'keep_duplicate' | 'not_duplicate';
}

export interface AssociateRequest {
  statement_item_id: string;
}

// ============ Exchange Rate Types ============

export interface ExchangeRateResponse {
  rates: Record<string, Record<string, number>>;
  fetched_at: string;
  is_stale: boolean;
}

// ============ API Error Types ============

export type ErrorCode =
  | 'AUTH_INVALID_CREDENTIALS'
  | 'AUTH_ACCOUNT_LOCKED'
  | 'AUTH_SSO_TOKEN_INVALID'
  | 'AUTH_EMAIL_EXISTS'
  | 'AUTH_INVALID_INPUT'
  | 'AUTH_REFRESH_INVALID'
  | 'CIRCLE_ALREADY_MEMBER'
  | 'CIRCLE_NOT_FOUND'
  | 'CIRCLE_PERMISSION_DENIED'
  | 'INVITE_EXPIRED'
  | 'INVITE_CONSUMED'
  | 'INVITE_ALREADY_MEMBER'
  | 'TX_CURRENCY_REQUIRED'
  | 'TX_INVALID_CURRENCY'
  | 'TX_NOT_FOUND'
  | 'TX_PERMISSION_DENIED'
  | 'TX_VALIDATION_FAILED'
  | 'CATEGORY_DUPLICATE'
  | 'CATEGORY_IS_DEFAULT'
  | 'CATEGORY_IN_USE'
  | 'CARD_SENSITIVE_DATA_REJECTED'
  | 'STMT_UNSUPPORTED_FORMAT'
  | 'STMT_FILE_TOO_LARGE'
  | 'STMT_PARSE_FAILED'
  | 'STMT_PREVIEW_NOT_FOUND'
  | 'STMT_ALREADY_CONFIRMED'
  | 'STMT_PASSWORD_REQUIRED'
  | 'STMT_ALREADY_UPLOADED'
  | 'PRIVACY_INVALID_DATE';

export interface ApiError {
  code: ErrorCode;
  message: string;
  trace_id: string;
  status: number;
}

// ============ UI State Types ============

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'warning' | 'info';
  message: string;
  duration?: number;
}

export interface ModalState {
  isOpen: boolean;
  type: 'add-expense' | 'add-income' | 'add-card' | 'add-category' | 'edit-transaction' | 'confirm-statement' | null;
  data?: unknown;
}