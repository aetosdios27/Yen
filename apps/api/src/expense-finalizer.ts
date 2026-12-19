import type { Sql } from "@yen/db";
import { type ExpenseRequest, SYSTEM_ACTOR } from "@yen/ledger";
import { finalizeLockedExpense } from "./expense-objections.js";
import { parseFundPolicy } from "./fund-store.js";

export async function finalizeDueExpenses(sql: Sql, now: number, limit: number): Promise<number> {
  const nowUtc = new Date(now).toISOString();
  // Filter blocked and under-quorum requests before LIMIT so they cannot starve later rows.
  const candidates = await sql<{ id: string }[]>`
    SELECT e.id FROM expenses e
    JOIN funds f ON f.id = e.fund_id
    JOIN konto_holds h ON h.id = e.hold_id::uuid
    WHERE e.status = 'submitted'
      AND (e.expense_data->>'objectionEndsAt')::timestamptz <= ${nowUtc}
      AND h.status = 'PENDING' AND (h.expires_at IS NULL OR h.expires_at > ${nowUtc})
      AND jsonb_array_length(e.expense_data->'approvals') >=
        COALESCE(f.policy_json->>'approvalQuorum', f.policy_json->>'approval_quorum', '2')::bigint
      AND NOT EXISTS (
        SELECT 1 FROM expense_objections o
        LEFT JOIN expense_objection_resolutions r ON r.objection_id = o.id
        WHERE o.expense_id = e.id AND r.objection_id IS NULL
      )
    ORDER BY e.expense_data->>'objectionEndsAt', e.id LIMIT ${limit}
  `;
  let finalized = 0;
  const failures: unknown[] = [];
  for (const candidate of candidates) {
    try {
      const approved = await sql.begin(async (tx) => {
        const [row] = await tx<
          {
            expense_data: ExpenseRequest;
            policy_json: Record<string, unknown> | string;
          }[]
        >`
          SELECT e.expense_data, f.policy_json FROM expenses e
          JOIN funds f ON f.id = e.fund_id
          JOIN konto_holds h ON h.id = e.hold_id::uuid
          WHERE e.id = ${candidate.id} AND e.status = 'submitted'
            AND h.status = 'PENDING' AND (h.expires_at IS NULL OR h.expires_at > ${nowUtc})
          FOR UPDATE OF e SKIP LOCKED FOR SHARE OF f, h SKIP LOCKED
        `;
        if (!row) return false;
        const result = await finalizeLockedExpense(tx, row.expense_data, {
          policy: parseFundPolicy(row.policy_json),
          nowUtc,
          actorId: SYSTEM_ACTOR,
        });
        return result.status === "approved";
      });
      if (approved) finalized++;
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1) throw new AggregateError(failures, "Expense finalization failed");
  return finalized;
}
