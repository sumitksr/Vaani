/**
 * Bank policy for the voice channel. The control layer enforces this file;
 * the voice model never sees or decides any of it. Change rules here, not in prompts.
 *
 * Auth levels:
 *   0  unverified          public questions only
 *   1  caller ID + 1 check  personal data, temporary block, turning channels off
 *   2  level 1 + a different second check   permanent block
 */

export const KNOWLEDGE_FACTORS = ["debit_card_last4", "credit_card_last4", "account_last4"] as const;
export type KnowledgeFactor = (typeof KNOWLEDGE_FACTORS)[number];

export const CARD_ACTIONS = [
  "temp_block",
  "perm_block",
  "disable_ecom",
  "disable_pos",
  "disable_atm",
  "unblock",
  "enable_ecom",
  "enable_pos",
  "enable_atm",
] as const;
export type CardAction = (typeof CARD_ACTIONS)[number];

type ActionRule =
  | { onCall: true; authLevel: 1 | 2; confirmation: "yes" | "read_back"; debitOnly?: boolean }
  | { onCall: false };

export const POLICY = {
  /** Wrong answers before the session is locked and the caller must be transferred. */
  maxFailedChecks: 3,
  /** Auth level needed for any personal data. */
  dataAuthLevel: 1,
  /** How long a prepared action stays confirmable. */
  pendingActionTtlSeconds: 120,
  /** How long a request sent to the (simulated) mobile app waits for approval. */
  appApprovalTtlSeconds: 900,
  /** A confirm that arrives faster than this cannot have followed a spoken read-back. */
  minSecondsBeforeConfirm: 1,
  /** Most transactions a single answer may read out. */
  maxTransactions: 5,

  actions: {
    // Tier 2: fast protection
    temp_block: { onCall: true, authLevel: 1, confirmation: "yes" },
    disable_ecom: { onCall: true, authLevel: 1, confirmation: "yes", debitOnly: true },
    disable_pos: { onCall: true, authLevel: 1, confirmation: "yes", debitOnly: true },
    disable_atm: { onCall: true, authLevel: 1, confirmation: "yes", debitOnly: true },
    // Tier 3: permanent protection
    perm_block: { onCall: true, authLevel: 2, confirmation: "read_back" },
    // Tier 4: risk-raising, never on a call
    unblock: { onCall: false },
    enable_ecom: { onCall: false },
    enable_pos: { onCall: false },
    enable_atm: { onCall: false },
  } satisfies Record<CardAction, ActionRule> as Record<CardAction, ActionRule>,

  offCallAlternative:
    "This can't be done on a call for your safety. Please approve it in the AU mobile app (simulated) or visit any AU branch with your ID.",

  departments: ["cards", "loans", "deposits_investments", "fraud_disputes", "general"] as const,
  /** Why a call went to a person. Reported on the dashboard; it never blocks a transfer. */
  transferTriggers: ["caller_asked", "cannot_help", "not_understood", "fraud", "upset", "verification_failed"] as const,
} as const;

export type Department = (typeof POLICY.departments)[number];
export type TransferTrigger = (typeof POLICY.transferTriggers)[number];
