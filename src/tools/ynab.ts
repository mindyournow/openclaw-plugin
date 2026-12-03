/**
 * myn_ynab tool - YNAB budget reads
 *
 * Read-only (MIN-1169): the MYN backend refuses every YNAB write to an API key, so changes to YNAB are
 * made in the Mind Your Now app. Covers the MYN backend's YNAB read endpoints:
 * - Budget: overview, categories, accounts, months, payees, goal progress
 * - Transactions: list
 * - Scheduled: list, subscriptions, upcoming bills
 * - Analytics: spending, payees, trends, net worth, debt
 * - Connection: status check
 */

import { Type } from '@sinclair/typebox';
import type { MynApiClient } from '../client.js';
import { jsonResult, errorResult } from '../client.js';

export const YnabInputSchema = Type.Object({
  action: Type.Union([
    // Budget & accounts
    Type.Literal('budget_overview'),
    Type.Literal('category_balance'),
    Type.Literal('list_categories'),
    Type.Literal('account_balances'),
    Type.Literal('goal_progress'),
    Type.Literal('budget_months'),
    Type.Literal('search_payees'),
    // Transactions
    Type.Literal('list_transactions'),
    // Scheduled transactions & subscriptions
    Type.Literal('scheduled_transactions'),
    Type.Literal('subscriptions'),
    Type.Literal('upcoming_bills'),
    // Analytics
    Type.Literal('spending_insights'),
    Type.Literal('payee_analysis'),
    Type.Literal('spending_trends'),
    Type.Literal('net_worth'),
    Type.Literal('debt_tracking'),
    // Connection
    Type.Literal('connection_status')
  ]),

  categoryName: Type.Optional(Type.String({ description: 'Category name, fuzzy-matched. Used by category_balance and as a filter for spending_insights.' })),
  payeeName: Type.Optional(Type.String({ description: 'Payee name to search for. Used by search_payees; without it, all payees are listed.' })),
  date: Type.Optional(Type.String({ description: 'Date in YYYY-MM-DD format. Used as the sinceDate filter for list_transactions.' })),
  months: Type.Optional(Type.Number({ description: 'Number of months for analytics (default: 3 for spending and payees, 6 for trends).' })),
  days: Type.Optional(Type.Number({ description: 'Number of days to look ahead for upcoming_bills (default: 7).' }))
});

export type YnabInput = typeof YnabInputSchema.static;

/**
 * Convert YNAB milliunits to formatted dollar string.
 * YNAB API returns all monetary amounts in milliunits (÷1000 for dollars).
 */
function formatDollars(milliunits: number): string {
  const dollars = milliunits / 1000;
  const abs = Math.abs(dollars);
  const formatted = abs.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return dollars < 0 ? `-$${formatted}` : `$${formatted}`;
}

/** Known milliunit field names in YNAB API responses */
const MILLIUNIT_FIELDS = new Set([
  'readyToAssign', 'totalIncome', 'totalBudgeted', 'totalActivity',
  'balance', 'budgeted', 'activity', 'clearedBalance', 'unclearedBalance',
  'goalTarget', 'goalUnderFunded', 'goalOverFunded', 'goalOverallFunded', 'goalOverallLeft',
  'amount', 'total', 'totalSpending', 'monthlyTotal', 'annualTotal',
  'amountMilliunits', 'totalSpent', 'monthlyAverage'
]);

/**
 * Recursively convert milliunit fields to dollar strings in API responses.
 */
function convertMilliunits(obj: unknown): unknown {
  if (obj === null || obj === undefined) return obj;
  if (Array.isArray(obj)) return obj.map(convertMilliunits);
  if (typeof obj === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
      if (MILLIUNIT_FIELDS.has(key) && typeof value === 'number') {
        result[key] = formatDollars(value);
      } else {
        result[key] = convertMilliunits(value);
      }
    }
    return result;
  }
  return obj;
}

export async function executeYnab(
  client: MynApiClient,
  input: YnabInput
): Promise<{ success: true; data: unknown } | { success: false; error: string; details?: unknown }> {
  try {
    switch (input.action) {
      // Budget & accounts
      case 'budget_overview':
        return jsonResult(convertMilliunits(await client.get('/api/v1/ynab/budget/overview')));
      case 'category_balance':
        return await getCategoryBalance(client, input);
      case 'list_categories':
        return jsonResult(convertMilliunits(await client.get('/api/v1/ynab/budget/categories')));
      case 'account_balances':
        return jsonResult(convertMilliunits(await client.get('/api/v1/ynab/budget/accounts')));
      case 'goal_progress':
        return jsonResult(convertMilliunits(await client.get('/api/v1/ynab/budget/categories')));
      case 'budget_months':
        return jsonResult(convertMilliunits(await client.get('/api/v1/ynab/budget/months')));
      case 'search_payees':
        return await searchPayees(client, input);

      // Transactions
      case 'list_transactions':
        return await listTransactions(client, input);

      // Scheduled transactions & subscriptions
      case 'scheduled_transactions':
        return jsonResult(convertMilliunits(await client.get('/api/v1/ynab/scheduled-transactions')));
      case 'subscriptions':
        return jsonResult(convertMilliunits(await client.get('/api/v1/ynab/subscriptions')));
      case 'upcoming_bills': {
        const days = input.days || 7;
        return jsonResult(convertMilliunits(await client.get(`/api/v1/ynab/scheduled?days=${days}`)));
      }

      // Analytics
      case 'spending_insights': {
        const months = input.months || 3;
        const catFilter = input.categoryName ? `&category=${encodeURIComponent(input.categoryName)}` : '';
        return jsonResult(convertMilliunits(await client.get(`/api/v1/ynab/analytics/spending?months=${months}${catFilter}`)));
      }
      case 'payee_analysis': {
        const months = input.months || 3;
        return jsonResult(convertMilliunits(await client.get(`/api/v1/ynab/analytics/payees?months=${months}`)));
      }
      case 'spending_trends': {
        const months = input.months || 6;
        return jsonResult(convertMilliunits(await client.get(`/api/v1/ynab/analytics/trends?months=${months}`)));
      }
      case 'net_worth':
        return jsonResult(convertMilliunits(await client.get('/api/v1/ynab/analytics/net-worth')));
      case 'debt_tracking':
        return jsonResult(convertMilliunits(await client.get('/api/v1/ynab/analytics/debt')));

      // Connection
      case 'connection_status':
        return jsonResult(await client.get('/api/v1/ynab/status'));

      default:
        return errorResult(`Unknown action: ${(input as { action: string }).action}`);
    }
  } catch (error) {
    if (error instanceof Error) {
      return errorResult(error.message);
    }
    return errorResult('Unknown error occurred');
  }
}

// ==================== Action implementations ====================

async function getCategoryBalance(client: MynApiClient, input: YnabInput) {
  if (!input.categoryName) {
    return errorResult('categoryName is required for category_balance action');
  }
  const data = await client.get<unknown>(
    `/api/v1/ynab/budget/categories/search?query=${encodeURIComponent(input.categoryName)}`
  );
  return jsonResult(convertMilliunits(data));
}

async function searchPayees(client: MynApiClient, input: YnabInput) {
  if (input.payeeName) {
    const data = await client.get<unknown>(
      `/api/v1/ynab/budget/payees/search?query=${encodeURIComponent(input.payeeName)}`
    );
    return jsonResult(data);
  }
  // No search query — return all payees
  const data = await client.get<unknown>('/api/v1/ynab/budget/payees');
  return jsonResult(data);
}

async function listTransactions(client: MynApiClient, input: YnabInput) {
  const params = input.date ? `?sinceDate=${encodeURIComponent(input.date)}` : '';
  const data = await client.get<unknown>(`/api/v1/ynab/transactions${params}`);
  return jsonResult(convertMilliunits(data));
}

// ==================== OpenClaw plugin registration ====================

interface OpenClawPluginApi {
  registerTool(tool: {
    id: string;
    name: string;
    description: string;
    inputSchema: unknown;
    execute: (input: unknown) => Promise<unknown>;
  }): void;
}

export function registerYnabTool(api: OpenClawPluginApi, client: MynApiClient): void {
  api.registerTool({
    id: 'myn_ynab',
    name: 'MYN YNAB',
    description: [
      'YNAB budget reads (read-only).',
      'Budget: budget_overview, category_balance, list_categories, account_balances, goal_progress, budget_months, search_payees.',
      'Transactions: list_transactions.',
      'Scheduled: scheduled_transactions, subscriptions, upcoming_bills.',
      'Analytics: spending_insights, payee_analysis, spending_trends, net_worth, debt_tracking.',
      'Connection: connection_status.',
      'Amounts are shown in dollars (negative = expense). Categories are matched by name (fuzzy match).',
      'This tool cannot change YNAB: budgeting, transactions, scheduled transactions, goals and categories are changed by the user in the Mind Your Now app.'
    ].join(' '),
    inputSchema: YnabInputSchema,
    async execute(input: unknown) {
      return executeYnab(client, input as YnabInput);
    }
  });
}
