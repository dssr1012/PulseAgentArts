import axios, { AxiosError, AxiosInstance, InternalAxiosRequestConfig } from 'axios';
import type {
  AuthTokens,
  ApiError,
  CardCycleResponse,
  DebtsResponse,
  SavingsGoalsResponse,
  SavingsGoalMovementsResponse,
  TripsResponse,
  FundingSourcesResponse,
  DomesticEmployeesResponse,
  DomesticWorkLogsResponse,
  DomesticPaymentsResponse,
  PayrollReport,
  ParsedComprobante,
} from '@/types';

// Relative by default so the browser calls same-origin /api/v1 through the
// nginx reverse proxy (works for every visitor without CORS or localhost issues).
// Override with NEXT_PUBLIC_API_URL (must be set at BUILD time for Next.js).
const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || '/api/v1';

// In-memory access token storage (XSS-safe, not accessible from localStorage)
let _accessToken: string | null = null;
let _activeCircleId: string | null = null;

class ApiClient {
  private client: AxiosInstance;
  private refreshPromise: Promise<{ accessToken: string; user: Record<string, unknown> | null }> | null = null;

  constructor() {
    this.client = axios.create({
      baseURL: API_BASE_URL,
      headers: {
        'Content-Type': 'application/json',
      },
      withCredentials: true, // Send HttpOnly cookies (refresh_token) with requests
      timeout: 30000,
    });

    this.setupInterceptors();
  }

  private setupInterceptors() {
    // Request interceptor: inject JWT Bearer token + convert body to camelCase
    this.client.interceptors.request.use(
      (config: InternalAxiosRequestConfig) => {
        const token = this.getAccessToken();
        if (token) {
          config.headers.Authorization = `Bearer ${token}`;
        }
        // Add correlation ID
        config.headers['X-Correlation-ID'] = this.generateCorrelationId();
        // Add active circle ID header for multi-circle support
        if (_activeCircleId) {
          config.headers['X-Circle-Id'] = _activeCircleId;
        }
        // Frontend uses snake_case; backend expects camelCase — convert JSON bodies
        if (config.data && typeof config.data === 'object' && !(config.data instanceof FormData)) {
          config.data = this.snakeToCamel(config.data);
        }
        return config;
      },
      (error) => Promise.reject(error)
    );

    // Response interceptor: unwrap backend envelope + handle 401 with token refresh
    this.client.interceptors.response.use(
      (response) => {
        // Backend wraps all responses in { success, data, timestamp } — unwrap
        // so callers get the inner data directly via response.data.
        const body = response.data;
        if (body && typeof body === 'object' && 'success' in body && 'data' in body) {
          // Backend uses camelCase; frontend types use snake_case — convert
          response.data = this.camelToSnake(body.data);
        }
        return response;
      },
      async (error: AxiosError<ApiError>) => {
        const originalRequest = error.config as InternalAxiosRequestConfig & {
          _retry?: boolean;
          _retry429?: number;
        };

        // Retry on 429 (Too Many Requests) with exponential backoff.
        // The SPA fires 3-6 requests per page load; without retry, a single
        // 429 breaks the page. Retry up to 3 times with 500ms, 1s, 2s delays.
        if (error.response?.status === 429) {
          const attempt = originalRequest._retry429 ?? 0;
          if (attempt < 3) {
            originalRequest._retry429 = attempt + 1;
            const delayMs = 500 * Math.pow(2, attempt);
            await new Promise((resolve) => setTimeout(resolve, delayMs));
            return this.client(originalRequest);
          }
        }

        // Don't attempt token refresh for auth endpoints — a 401 here means
        // invalid credentials, not an expired token. Let it fall through to
        // normalizeError so the UI can display the message.
        const isAuthEndpoint =
          originalRequest.url?.startsWith('/auth/login') ||
          originalRequest.url?.startsWith('/auth/register') ||
          originalRequest.url?.startsWith('/auth/refresh');

        if (error.response?.status === 401 && !originalRequest._retry && !isAuthEndpoint) {
          originalRequest._retry = true;

          try {
            const result = await this.refreshTokens();
            originalRequest.headers.Authorization = `Bearer ${result.accessToken}`;
            return this.client(originalRequest);
          } catch (refreshError) {
            this.clearTokens();
            if (typeof window !== 'undefined') {
              window.location.href = '/login';
            }
            return Promise.reject(refreshError);
          }
        }

        return Promise.reject(this.normalizeError(error));
      }
    );
  }

  getAccessToken(): string | null {
    return _accessToken;
  }

  setAccessToken(token: string): void {
    _accessToken = token;
  }

  clearTokens(): void {
    _accessToken = null;
  }

  setActiveCircleId(circleId: string | null): void {
    _activeCircleId = circleId;
  }

  getActiveCircleId(): string | null {
    return _activeCircleId;
  }

  private async refreshTokens(): Promise<{ accessToken: string; user: Record<string, unknown> | null }> {
    if (this.refreshPromise) return this.refreshPromise;

    this.refreshPromise = (async () => {
      try {
        const response = await axios.post<{ accessToken: string; user?: unknown }>(
          `${API_BASE_URL}/auth/refresh`,
          {},
          { withCredentials: true },
        );
        const body = response.data as unknown as { success?: boolean; data?: { accessToken: string; user?: unknown }; accessToken?: string; user?: unknown };
        const accessToken = body.data?.accessToken ?? body.accessToken ?? '';
        const rawUser = body.data?.user ?? body.user ?? null;
        this.setAccessToken(accessToken);
        const user = rawUser ? this.camelToSnake(rawUser) as Record<string, unknown> : null;
        return { accessToken, user };
      } finally {
        this.refreshPromise = null;
      }
    })();

    return this.refreshPromise;
  }

  async restoreSession(): Promise<{ accessToken: string; user: Record<string, unknown> } | null> {
    try {
      const result = await this.refreshTokens();
      if (result.accessToken && result.user) {
        return { accessToken: result.accessToken, user: result.user };
      }
      return null;
    } catch {
      return null;
    }
  }

  async refreshSession(): Promise<void> {
    try {
      await this.refreshTokens();
    } catch {
      this.clearTokens();
    }
  }

  private camelToSnake(obj: unknown): unknown {
    if (obj === null || obj === undefined) return obj;
    if (Array.isArray(obj)) return obj.map((item) => this.camelToSnake(item));
    if (typeof obj === 'object') {
      const result: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
        const snakeKey = /^[A-Z]+$/.test(key)
          ? key
          : key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
        result[snakeKey] = this.camelToSnake(value);
      }
      return result;
    }
    return obj;
  }

  private snakeToCamel(obj: unknown): unknown {
    if (obj === null || obj === undefined) return obj;
    if (Array.isArray(obj)) return obj.map((item) => this.snakeToCamel(item));
    if (typeof obj === 'object') {
      const result: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
        const camelKey = key.replace(/_([a-z0-9])/g, (_, char) => char.toUpperCase());
        result[camelKey] = this.snakeToCamel(value);
      }
      return result;
    }
    return obj;
  }

  private normalizeError(error: AxiosError<ApiError>): ApiError {
    if (error.response?.data) {
      const data = error.response.data as unknown as Record<string, unknown>;
      // NestJS can return message as string[] (validation) or string;
      // flatten to a single string so the UI can render it directly.
      const rawMessage = data.message;
      const message = Array.isArray(rawMessage)
        ? rawMessage.join(', ')
        : (rawMessage as string) || 'An unexpected error occurred';
      return {
        code: ((data.errorCode as string) || (data.code as string) || 'AUTH_INVALID_CREDENTIALS') as ApiError['code'],
        message,
        trace_id: (data.traceId as string) || (data.trace_id as string) || '',
        status: error.response.status,
      };
    }
    return {
      code: 'AUTH_INVALID_CREDENTIALS' as const,
      message: error.message || 'An unexpected error occurred',
      trace_id: '',
      status: error.response?.status || 500,
    };
  }

  private generateCorrelationId(): string {
    return `${Date.now()}-${Math.random().toString(36).substring(2, 11)}`;
  }

  // ============ Auth API ============

  async login(email: string, password: string) {
    const response = await this.client.post('/auth/login', { email, password });
    return response.data;
  }

  async register(email: string, password: string, given_name: string) {
    const response = await this.client.post('/auth/register', { email, password, given_name });
    return response.data;
  }

  async forgotPassword(email: string) {
    const response = await this.client.post('/auth/forgot-password', { email });
    return response.data;
  }

  async changePassword(currentPassword: string, newPassword: string) {
    const response = await this.client.post('/auth/change-password', {
      current_password: currentPassword,
      new_password: newPassword,
    });
    return response.data;
  }

  async exchangeAuthCode(code: string) {
    const response = await this.client.post('/auth/exchange', { code });
    return response.data;
  }

  async logout() {
    try {
      await this.client.post('/auth/logout');
    } finally {
      this.clearTokens();
    }
  }

  // ============ Circle API ============

  async getUserCircles() {
    const response = await this.client.get('/circles');
    return response.data as { id: string; name: string; role: string; base_currency?: string }[];
  }

  async getCircle(circleId: string) {
    const response = await this.client.get(`/circles/${circleId}`);
    // Backend returns flat { id, name, members, ... } but frontend expects
    // { circle: { id, name, ... }, members: [...] }
    const data = response.data as Record<string, unknown>;
    if (data && !data.circle && data.id) {
      const { members, ...circle } = data;
      return { circle, members: members || [] } as any;
    }
    return data;
  }

  async createCircle(data: { name: string; base_currency: string }) {
    const response = await this.client.post('/circles', data);
    return response.data;
  }

  async updateCircleCurrency(circleId: string, base_currency: string) {
    const response = await this.client.patch(`/circles/${circleId}`, { base_currency });
    return response.data;
  }

  async sendInvitation(circleId: string, email: string) {
    const response = await this.client.post(`/circles/${circleId}/invitations`, { email });
    return response.data;
  }

  async getInvitations(circleId: string) {
    const response = await this.client.get(`/circles/${circleId}/invitations`);
    return response.data;
  }

  async validateInvitation(token: string) {
    const response = await this.client.get(`/invitations/${token}`);
    return response.data;
  }

  async acceptInvitation(token: string) {
    const response = await this.client.post(`/invitations/${token}/accept`);
    return response.data;
  }

  async removeMember(circleId: string, userId: string) {
    const response = await this.client.delete(`/circles/${circleId}/members/${userId}`);
    return response.data;
  }

  async deleteCircle(circleId: string) {
    const response = await this.client.delete(`/circles/${circleId}`);
    return response.data;
  }

  // ============ Transaction API ============

  private flattenTransaction(item: Record<string, unknown>): Record<string, unknown> {
    const flat = { ...item };
    if (item.user && typeof item.user === 'object') {
      const u = item.user as Record<string, unknown>;
      if (u.id && !flat.user_id) flat.user_id = u.id;
      if (u.given_name && !flat.user_name) flat.user_name = u.given_name;
    }
    if (item.category && typeof item.category === 'object') {
      const c = item.category as Record<string, unknown>;
      if (c.id && !flat.category_id) flat.category_id = c.id;
      if (c.name && !flat.category_name) flat.category_name = c.name;
      if (c.group_id && !flat.group_id) flat.group_id = c.group_id;
    }
    if (item.payment_method !== undefined && !flat.payment_method) {
      flat.payment_method = item.payment_method;
    }
    if (item.card_id !== undefined && !flat.card_id) {
      flat.card_id = item.card_id;
    }
    if (item.card && typeof item.card === 'object') {
      const c = item.card as Record<string, unknown>;
      flat.card = {
        id: c.id,
        bank_name: c.bank_name,
        last_four_digits: c.last_four_digits,
        tag: c.tag ?? null,
        card_mode: c.card_mode ?? 'debit',
      };
    }
    return flat;
  }

  async getExpenses(params?: Record<string, unknown>) {
    const query = this.convertQueryParams(params);
    const response = await this.client.get('/expenses', { params: query });
    const data = response.data as { data?: unknown[]; total?: number; total_pages?: number; page?: number; limit?: number };
    if (data && Array.isArray(data.data)) {
      data.data = data.data.map((item) => this.flattenTransaction(item as Record<string, unknown>));
    }
    return data as any;
  }

  async getIncomes(params?: Record<string, unknown>) {
    const query = this.convertQueryParams(params);
    const response = await this.client.get('/incomes', { params: query });
    const data = response.data as { data?: unknown[]; total?: number; total_pages?: number; page?: number; limit?: number };
    if (data && Array.isArray(data.data)) {
      data.data = data.data.map((item) => this.flattenTransaction(item as Record<string, unknown>));
    }
    return data as any;
  }

  private convertQueryParams(params?: Record<string, unknown>): Record<string, unknown> {
    if (!params) return {};
    const mapped: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined || value === null || value === '') continue;
      const camelKey = key.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
      if (camelKey === 'type' || camelKey === 'search') continue;
      mapped[camelKey] = value;
    }
    return mapped;
  }

  async createExpense(data: Record<string, unknown>) {
    const response = await this.client.post('/expenses', data);
    return response.data;
  }

  async parseComprobante(file: File): Promise<ParsedComprobante> {
    const formData = new FormData();
    formData.append('file', file);
    const response = await this.client.post('/comprobante/parse', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return response.data;
  }

  async updateExpense(expenseId: string, data: Record<string, unknown>) {
    const response = await this.client.patch(`/expenses/${expenseId}`, data);
    return response.data;
  }

  async deleteExpense(expenseId: string) {
    const response = await this.client.delete(`/expenses/${expenseId}`);
    return response.data;
  }

  async createIncome(data: Record<string, unknown>) {
    const response = await this.client.post('/incomes', data);
    return response.data;
  }

  async getBalance(circleId: string, consolidated = false, period = 'month') {
    const response = await this.client.get(`/circles/${circleId}/balance`, {
      params: { consolidated, period },
    });
    return response.data;
  }

  // ============ Category API ============
  // Backend gets circleId from JWT, not from URL

  async getCategories(_circleId?: string) {
    const response = await this.client.get('/categories');
    return response.data;
  }

  async getCategorySuggestion(params: { description?: string; merchantName?: string }): Promise<{
    category_id: string | null;
    source: 'rule' | 'history' | null;
  }> {
    const response = await this.client.get('/categories/suggest', { params });
    return response.data;
  }

  async createCategory(_circleId: string, data: { name: string; icon?: string }) {
    const response = await this.client.post('/categories', data);
    return response.data;
  }

  async deleteCategory(categoryId: string) {
    const response = await this.client.delete(`/categories/${categoryId}`);
    return response.data;
  }

  // ============ Card API ============

  async getCards() {
    const response = await this.client.get('/cards');
    return response.data ?? [];
  }

  async createCard(data: { bank_name: string; card_type: string; card_mode: string; last_4_digits: string; tag?: string }) {
    const response = await this.client.post('/cards', data);
    return response.data;
  }

  async updateCard(cardId: string, data: { bank_name?: string; card_type?: string; card_mode?: string; last_4_digits?: string; tag?: string; credit_limit?: number | null; financing_rate?: number | null; closing_day?: number | null; due_day?: number | null }) {
    const response = await this.client.patch(`/cards/${cardId}`, data);
    return response.data;
  }

  async deleteCard(cardId: string) {
    const response = await this.client.delete(`/cards/${cardId}`);
    return response.data;
  }

  // ============ Card Payment API ============

  async getCardPayments(cardId: string) {
    const response = await this.client.get(`/cards/${cardId}/payments`);
    return response.data ?? [];
  }

  async createCardPayment(cardId: string, data: { amount: number; currency: string; payment_date: string; description?: string; statement_id?: string }) {
    const response = await this.client.post(`/cards/${cardId}/payments`, data);
    return response.data;
  }

  async getCardBalance(cardId: string) {
    const response = await this.client.get(`/cards/${cardId}/balance`);
    return response.data;
  }

  async deleteCardPayment(cardId: string, paymentId: string) {
    const response = await this.client.delete(`/cards/${cardId}/payments/${paymentId}`);
    return response.data;
  }

  // ============ Recurring Transaction API ============
  async getRecurringTransactions() {
    const response = await this.client.get('/recurring-transactions');
    return response.data ?? [];
  }

  async createRecurringTransaction(data: {
    description: string;
    merchant_name?: string;
    amount: number;
    currency: string;
    category_id: string;
    type?: string;
    payment_method?: string;
    card_id?: string;
    frequency: string;
    interval?: number;
    day_of_month?: number;
    start_date: string;
    end_date?: string;
    total_installments?: number;
    original_amount?: number;
  }) {
    const response = await this.client.post('/recurring-transactions', data);
    return response.data;
  }

  async updateRecurringTransaction(id: string, data: Record<string, unknown>) {
    const response = await this.client.patch(`/recurring-transactions/${id}`, data);
    return response.data;
  }

  async deleteRecurringTransaction(id: string) {
    const response = await this.client.delete(`/recurring-transactions/${id}`);
    return response.data;
  }

  async pauseRecurringTransaction(id: string) {
    const response = await this.client.post(`/recurring-transactions/${id}/pause`);
    return response.data;
  }

  async resumeRecurringTransaction(id: string) {
    const response = await this.client.post(`/recurring-transactions/${id}/resume`);
    return response.data;
  }

  // ============ Budget API ============
  async getBudgets(year: number) {
    const response = await this.client.get('/budgets', { params: { year } });
    return response.data ?? [];
  }

  async upsertBudget(data: {
    category_id: string;
    year: number;
    month: number;
    planned_amount: number;
    estimated_amount?: number;
    due_day?: number;
  }) {
    const response = await this.client.post('/budgets', data);
    return response.data;
  }

  async deleteBudget(id: string) {
    const response = await this.client.delete(`/budgets/${id}`);
    return response.data;
  }

  async setBudgetFundingSource(data: {
    category_id: string;
    year: number;
    funding_source_id?: string | null;
  }) {
    const response = await this.client.patch('/budgets/funding-source', data);
    return response.data;
  }

  async getBudgetReport(year: number) {
    const response = await this.client.get('/budgets/report', { params: { year } });
    return response.data;
  }

  // ============ Card Cycle API ============

  async getCardCycle(year: number) {
    const response = await this.client.get('/card-cycle', { params: { year } });
    return response.data as CardCycleResponse;
  }

  async upsertCardCyclePlan(data: {
    card_id: string;
    year: number;
    month: number;
    planned_payment?: number | null;
    interest?: number | null;
  }) {
    const response = await this.client.post('/card-cycle', data);
    return response.data;
  }

  async deleteCardCyclePlan(id: string) {
    const response = await this.client.delete(`/card-cycle/${id}`);
    return response.data;
  }

  // ============ Debts API ============

  async getDebts() {
    const response = await this.client.get('/debts');
    return response.data as DebtsResponse;
  }

  async updateDebt(id: string, data: { installment_interest?: number | null; can_prepay?: boolean | null }) {
    const response = await this.client.patch(`/debts/${id}`, data);
    return response.data;
  }

  // ============ Savings Goals API ============

  async getSavingsGoals() {
    const response = await this.client.get('/savings-goals');
    return response.data as SavingsGoalsResponse;
  }

  async createSavingsGoal(data: { name: string; target_amount?: number | null; target_date?: string | null }) {
    const response = await this.client.post('/savings-goals', data);
    return response.data;
  }

  async updateSavingsGoal(
    id: string,
    data: { name?: string; target_amount?: number | null; target_date?: string | null; is_archived?: boolean },
  ) {
    const response = await this.client.patch(`/savings-goals/${id}`, data);
    return response.data;
  }

  async deleteSavingsGoal(id: string) {
    const response = await this.client.delete(`/savings-goals/${id}`);
    return response.data;
  }

  async getSavingsGoalMovements(goalId: string) {
    const response = await this.client.get(`/savings-goals/${goalId}/movements`);
    return response.data as SavingsGoalMovementsResponse;
  }

  async addSavingsGoalMovement(goalId: string, data: { date: string; amount: number; description?: string }) {
    const response = await this.client.post(`/savings-goals/${goalId}/movements`, data);
    return response.data;
  }

  async deleteSavingsGoalMovement(goalId: string, movementId: string) {
    const response = await this.client.delete(`/savings-goals/${goalId}/movements/${movementId}`);
    return response.data;
  }

  // ============ Trips API ============

  async getTrips() {
    const response = await this.client.get('/trips');
    return response.data as TripsResponse;
  }

  async createTrip(data: {
    destination: string;
    target_year?: number | null;
    estimated_cost?: number | null;
    status?: string;
    notes?: string | null;
  }) {
    const response = await this.client.post('/trips', data);
    return response.data;
  }

  async updateTrip(
    id: string,
    data: {
      destination?: string;
      target_year?: number | null;
      estimated_cost?: number | null;
      status?: string;
      notes?: string | null;
    },
  ) {
    const response = await this.client.patch(`/trips/${id}`, data);
    return response.data;
  }

  async deleteTrip(id: string) {
    const response = await this.client.delete(`/trips/${id}`);
    return response.data;
  }

  // ============ Funding Sources API ============

  async getFundingSources(year: number) {
    const response = await this.client.get('/funding-sources', { params: { year } });
    return response.data as FundingSourcesResponse;
  }

  async createFundingSource(data: { name: string; kind?: string }) {
    const response = await this.client.post('/funding-sources', data);
    return response.data;
  }

  async updateFundingSource(
    id: string,
    data: { name?: string; kind?: string; is_archived?: boolean },
  ) {
    const response = await this.client.patch(`/funding-sources/${id}`, data);
    return response.data;
  }

  async deleteFundingSource(id: string) {
    const response = await this.client.delete(`/funding-sources/${id}`);
    return response.data;
  }

  // ============ Payroll API ============

  async getPayrollEmployees() {
    const response = await this.client.get('/payroll/employees');
    return response.data as DomesticEmployeesResponse;
  }

  async createPayrollEmployee(data: { name: string; hourly_rate: number; notes?: string | null; cbu?: string | null; alias?: string | null }) {
    const response = await this.client.post('/payroll/employees', data);
    return response.data;
  }

  async updatePayrollEmployee(
    id: string,
    data: { name?: string; hourly_rate?: number; is_active?: boolean; notes?: string | null; cbu?: string | null; alias?: string | null },
  ) {
    const response = await this.client.patch(`/payroll/employees/${id}`, data);
    return response.data;
  }

  async deletePayrollEmployee(id: string) {
    const response = await this.client.delete(`/payroll/employees/${id}`);
    return response.data;
  }

  async getPayrollWorkLogs(year: number, employeeId?: string) {
    const response = await this.client.get('/payroll/work-logs', {
      params: { year, ...(employeeId ? { employeeId } : {}) },
    });
    return response.data as DomesticWorkLogsResponse;
  }

  async upsertPayrollWorkLog(data: {
    employee_id: string;
    date: string;
    hours: number;
    note?: string | null;
  }) {
    const response = await this.client.post('/payroll/work-logs', data);
    return response.data;
  }

  async updatePayrollWorkLog(
    id: string,
    data: { date?: string; hours?: number; note?: string | null },
  ) {
    const response = await this.client.patch(`/payroll/work-logs/${id}`, data);
    return response.data;
  }

  async deletePayrollWorkLog(id: string) {
    const response = await this.client.delete(`/payroll/work-logs/${id}`);
    return response.data;
  }

  async getPayrollPayments(year: number, employeeId?: string) {
    const response = await this.client.get('/payroll/payments', {
      params: { year, ...(employeeId ? { employeeId } : {}) },
    });
    return response.data as DomesticPaymentsResponse;
  }

  async createPayrollPayment(data: {
    employee_id: string;
    date: string;
    amount: number;
    funding_source_id?: string | null;
    note?: string | null;
  }) {
    const response = await this.client.post('/payroll/payments', data);
    return response.data;
  }

  async updatePayrollPayment(
    id: string,
    data: {
      date?: string;
      amount?: number;
      funding_source_id?: string | null;
      note?: string | null;
    },
  ) {
    const response = await this.client.patch(`/payroll/payments/${id}`, data);
    return response.data;
  }

  async deletePayrollPayment(id: string) {
    const response = await this.client.delete(`/payroll/payments/${id}`);
    return response.data;
  }

  async getPayrollReport(year: number) {
    const response = await this.client.get('/payroll/report', { params: { year } });
    return response.data as PayrollReport;
  }

  // ============ Statement API ============

  async uploadStatement(cardId: string, file: File, password?: string) {
    const formData = new FormData();
    formData.append('file', file);
    if (password) {
      formData.append('password', password);
    }
    const response = await this.client.post(`/cards/${cardId}/statements`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return response.data;
  }

  async reconcileStatement(previewId: string) {
    const response = await this.client.get(`/statements/${previewId}/reconcile`);
    return response.data;
  }

  async acceptStatementItems(previewId: string, items: { statementItemId: string; categoryId?: string }[]) {
    const response = await this.client.post(`/statements/${previewId}/accept`, { items });
    return response.data;
  }

  async reportStatementFraud(previewId: string, statementItemIds: string[]) {
    const response = await this.client.post(`/statements/${previewId}/fraud`, { statementItemIds });
    return response.data;
  }

  async listStatements(cardId: string) {
    const response = await this.client.get(`/cards/${cardId}/statements`);
    return response.data;
  }

  async deleteStatement(cardId: string, statementId: string) {
    const response = await this.client.delete(`/cards/${cardId}/statements/${statementId}`);
    return response.data;
  }

  // ============ WhatsApp API ============

  async getWhatsappStatus() {
    const response = await this.client.get('/whatsapp/status');
    return response.data;
  }

  async connectWhatsapp() {
    const response = await this.client.post('/whatsapp/connect');
    return response.data;
  }

  async disconnectWhatsapp() {
    const response = await this.client.delete('/whatsapp/disconnect');
    return response.data;
  }

  async setWhatsappDefaultCategory(categoryId: string) {
    const response = await this.client.post('/whatsapp/default-category', { categoryId });
    return response.data;
  }

  async listWhatsappGroups() {
    const response = await this.client.get('/whatsapp/groups');
    return response.data as { id: string; name: string; isExpenseGroup: boolean }[];
  }

  async getWhatsappExpenseGroups() {
    const response = await this.client.get('/whatsapp/expense-groups');
    return response.data as { id: string; groupJid: string; groupName: string | null }[];
  }

  async addWhatsappExpenseGroup(groupJid: string, groupName?: string) {
    const response = await this.client.post('/whatsapp/expense-groups', { groupJid, groupName });
    return response.data;
  }

  async removeWhatsappExpenseGroup(groupJid: string) {
    const response = await this.client.delete(`/whatsapp/expense-groups/${encodeURIComponent(groupJid)}`);
    return response.data;
  }

  // ============ Anomaly API ============

  async getIrregularExpenses(params?: Record<string, unknown>) {
    const response = await this.client.get('/expenses/irregular', { params });
    const data = response.data as { data?: unknown[]; total?: number; total_pages?: number };
    if (data && Array.isArray(data.data)) {
      data.data = data.data.map((item) => {
        const flat = this.flattenTransaction(item as Record<string, unknown>);
        if (flat.expense && typeof flat.expense === 'object') {
          flat.expense = this.flattenTransaction(flat.expense as Record<string, unknown>);
        }
        if (flat.duplicate_expense && typeof flat.duplicate_expense === 'object') {
          flat.duplicate_expense = this.flattenTransaction(
            flat.duplicate_expense as Record<string, unknown>,
          );
        }
        if (!flat.available_actions) flat.available_actions = [];
        return flat;
      });
    }
    return data as any;
  }

  async associateExpense(expenseId: string, statementItemId: string) {
    const response = await this.client.post(`/expenses/irregular/${expenseId}/associate`, {
      statement_item_id: statementItemId,
    });
    return response.data;
  }

  async discardExpense(expenseId: string) {
    const response = await this.client.post(`/expenses/irregular/${expenseId}/discard`);
    return response.data;
  }

  async resolveDuplicateExpense(
    alertId: string,
    action: 'keep_primary' | 'keep_duplicate' | 'not_duplicate',
  ) {
    const response = await this.client.post(`/expenses/irregular/duplicates/${alertId}/resolve`, {
      action,
    });
    return response.data;
  }

  // ============ Exchange Rate API ============

  async getExchangeRates() {
    const response = await this.client.get('/exchange-rates');
    return response.data;
  }

  // ============ Payment Plan API ============

  async generatePaymentPlan(circleId: string, availableCash: number, scenario?: string, saveProjection = true) {
    const response = await this.client.post(`/circles/${circleId}/payment-plans/generate`, {
      available_cash: availableCash,
      scenario,
      save_projection: saveProjection,
    });
    return response.data;
  }

  async getCurrentPaymentPlan(circleId: string) {
    const response = await this.client.get(`/circles/${circleId}/payment-plans/current`);
    return response.data;
  }

  async listPaymentPlans(circleId: string) {
    const response = await this.client.get(`/circles/${circleId}/payment-plans`);
    return response.data;
  }

  async getPaymentPlan(circleId: string, planId: string) {
    const response = await this.client.get(`/circles/${circleId}/payment-plans/${planId}`);
    return response.data;
  }

  async updatePaymentPlanItem(circleId: string, planId: string, itemId: string, data: { actual_amount?: number; is_paid?: boolean; notes?: string }) {
    const response = await this.client.patch(`/circles/${circleId}/payment-plans/${planId}/items/${itemId}`, data);
    return response.data;
  }

  async markPaymentPlanItemPaid(circleId: string, planId: string, itemId: string, actualAmount: number, notes?: string) {
    const response = await this.client.post(`/circles/${circleId}/payment-plans/${planId}/items/${itemId}/mark-paid`, {
      actual_amount: actualAmount,
      notes,
    });
    return response.data;
  }

  async archivePaymentPlan(circleId: string, planId: string) {
    const response = await this.client.post(`/circles/${circleId}/payment-plans/${planId}/archive`);
    return response.data;
  }

  async getProjectionSnapshot(circleId: string, month: string) {
    const response = await this.client.get(`/circles/${circleId}/projection-snapshot/${month}`);
    return response.data;
  }

  async getAiDashboard(circleId: string, refresh = false) {
    const response = await this.client.get(`/circles/${circleId}/ai-dashboard`, {
      params: refresh ? { refresh: 'true' } : undefined,
    });
    return response.data;
  }

  async getAvailableCashSuggestion(circleId: string) {
    const response = await this.client.get(`/circles/${circleId}/available-cash-suggestion`);
    return response.data;
  }

  async getPaymentRecommendation(circleId: string, availableCash: number) {
    const response = await this.client.get(`/circles/${circleId}/payment-recommendation`, {
      params: { cash: availableCash },
    });
    return response.data;
  }

  async getPaymentStrategy(circleId: string, availableCash: number) {
    const response = await this.client.get(`/circles/${circleId}/payment-strategy`, {
      params: { availableCash },
    });
    return response.data;
  }

  async analyzeDeviation(circleId: string, planId: string) {
    const response = await this.client.post(`/circles/${circleId}/payment-plans/${planId}/analyze-deviation`);
    return response.data;
  }

  async askCopilot(circleId: string, question: string) {
    const response = await this.client.post(`/circles/${circleId}/copilot`, { question });
    return response.data;
  }

  async getCopilotResult(circleId: string, jobId: string) {
    const response = await this.client.get(`/circles/${circleId}/copilot/result/${jobId}`);
    return response.data;
  }
}

export const apiClient = new ApiClient();