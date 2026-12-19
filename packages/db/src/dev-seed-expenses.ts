import type { TransactionSql } from "./client.js";
import { type DevSeedExpense, SEED_CONSTANTS } from "./dev-seed.js";

function expenseTimes(expense: DevSeedExpense) {
  switch (expense.status) {
    case "approved":
      return {
        submittedAt: "2026-01-17T09:00:00.000Z",
        objectionEndsAt: "2026-01-19T09:00:00.000Z",
        approvedAt: "2026-01-19T11:30:00.000Z",
        paidAt: null,
      };
    case "submitted":
      return {
        submittedAt: "2026-01-22T14:30:00.000Z",
        objectionEndsAt: "2026-01-24T14:30:00.000Z",
        approvedAt: null,
        paidAt: null,
      };
    case "paid":
      return {
        submittedAt: "2026-01-09T10:00:00.000Z",
        objectionEndsAt: "2026-01-11T10:00:00.000Z",
        approvedAt: "2026-01-11T14:00:00.000Z",
        paidAt: "2026-01-11T16:00:00.000Z",
      };
    default: {
      const exhaustive: never = expense.status;
      throw new Error(`Unsupported dev seed expense status: ${String(exhaustive)}`);
    }
  }
}

function expenseApprovals(approvedAt: string | null) {
  if (!approvedAt) return [];
  return [SEED_CONSTANTS.approver1PseudonymId, SEED_CONSTANTS.approver2PseudonymId].map((id) => ({
    approverId: `psn_${id}`,
    approvedAt,
    // Fixtures carry no device proof and must never claim a verified signature.
    passkeySignature: {
      credentialId: "",
      signatureHex: "",
      clientDataJson: "",
      authenticatorDataHex: "",
    },
    deviceSignaturePresent: false,
  }));
}

function expenseRecord(expense: DevSeedExpense) {
  const times = expenseTimes(expense);
  return {
    id: expense.id,
    fundId: expense.fundId,
    requesterId: expense.requesterId,
    amountPaise: expense.amountPaise,
    description: expense.description,
    recipientRef: expense.recipientRef,
    status: expense.status,
    holdId: expense.id,
    approvals: expenseApprovals(times.approvedAt),
    evidence:
      expense.evidenceId && expense.contentSha256
        ? [{ evidenceId: expense.evidenceId, contentSha256: expense.contentSha256 }]
        : [],
    payee: null,
    payeeFingerprint: null,
    lastPayeeChangedAt: null,
    fraudEvaluationId: null,
    fraudFlags: [],
    fraudAcknowledgements: [],
    supersedesId: null,
    createdAt: times.submittedAt,
    updatedAt: times.paidAt ?? times.approvedAt ?? times.submittedAt,
    ...times,
    rejectedAt: null,
    rejectionReason: null,
    expiredAt: null,
    reconciledAt: null,
    bankTransactionId: expense.bankTransactionId ?? null,
    // Fixed historical fixtures remain actionable until explicitly transitioned.
    expiresAt: null,
  };
}

export async function seedExpenses(sql: TransactionSql, expenses: readonly DevSeedExpense[]) {
  for (const expense of expenses) {
    const record = expenseRecord(expense);
    const inserted = await sql`
      INSERT INTO expenses (id, fund_id, status, hold_id, expense_data, created_at, updated_at)
      VALUES (${record.id}, ${record.fundId}, ${record.status}, ${record.holdId},
        ${sql.json(record)}, ${record.createdAt}, ${record.updatedAt})
      ON CONFLICT (id) DO NOTHING RETURNING id
    `;
    // A rerun must not rewind a fixture that has already been used in the demo.
    if (inserted.length === 0) continue;
    await sql`
      INSERT INTO konto_holds (id, account_id, recipient_id, amount, idempotency_key, status, created_at)
      VALUES (${record.holdId}, ${SEED_CONSTANTS.bankAccountId}, ${SEED_CONSTANTS.expensesAccountId},
        ${BigInt(record.amountPaise)}, ${`expense:${record.id}:hold`},
        ${record.status === "paid" ? "COMMITTED" : "PENDING"}, ${record.submittedAt})
      ON CONFLICT (id) DO NOTHING
    `;
    for (const approval of record.approvals) {
      await sql`
        INSERT INTO expense_approvals (expense_id, approver_id, approved_at, approval_data)
        VALUES (${record.id}, ${approval.approverId}, ${approval.approvedAt}, ${sql.json(approval)})
        ON CONFLICT (expense_id, approver_id) DO NOTHING
      `;
    }
    if (expense.bankTransactionId) {
      await seedPaidDebit(sql, expense, expense.bankTransactionId);
    }
  }
}

async function seedPaidDebit(
  sql: TransactionSql,
  expense: DevSeedExpense,
  bankTransactionId: string,
) {
  const { paidAt } = expenseTimes(expense);
  await sql`
    INSERT INTO bank_transactions (
      id, fund_id, bank_reference, utr, amount_paise, type, posted_at, counterparty_name,
      source, raw_payload, reconciliation_status, matched_expense_id, matched_at,
      match_confidence, match_method
    ) VALUES (
      ${bankTransactionId}, ${expense.fundId}, ${`seed-debit-${expense.utr}`},
      ${expense.utr ?? null}, ${BigInt(expense.amountPaise)}, 'debit',
      ${paidAt}, ${expense.recipientRef},
      'statement_upload', ${sql.json({ seed: true })}, 'matched', ${expense.id},
      ${paidAt}, 1.00, 'exact_utr'
    )
    ON CONFLICT (id) DO NOTHING
  `;
}
