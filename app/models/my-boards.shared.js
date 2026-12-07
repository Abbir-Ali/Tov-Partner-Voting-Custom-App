/**
 * Pure helpers for the My Boards page (status chip and loved count).
 * No server imports, so scripts can unit test them.
 */

/**
 * Status key for a board card.
 * Order: ordered, expired, voted, partly, waiting.
 * Voted = every PERSONAL voter is done (same rule as the admin board status).
 * @param {{ expiresAt?: string|Date|null }} board
 * @param {Array<{ kind?: string, completedAt?: unknown }>} voters
 * @param {boolean} ordered
 * @param {number} [now]
 * @returns {"ordered"|"expired"|"voted"|"partly"|"waiting"}
 */
export function myBoardStatus(board, voters = [], ordered = false, now = Date.now()) {
  if (ordered) return "ordered";
  if (board.expiresAt && new Date(board.expiresAt).getTime() < now) return "expired";
  const personal = voters.filter((v) => v.kind === "PERSONAL");
  const donePersonal = personal.filter((v) => v.completedAt);
  if (personal.length > 0 && donePersonal.length === personal.length) return "voted";
  if (voters.some((v) => v.completedAt)) return "partly";
  return "waiting";
}

/**
 * Number of pieces with at least one Love vote.
 * @param {Array<{ votes?: Record<string, { verdict?: string }> }>} voters
 * @returns {number}
 */
export function lovedPieceCount(voters = []) {
  const loved = new Set();
  for (const v of voters) {
    for (const [itemId, vote] of Object.entries(v.votes || {})) {
      if (vote && vote.verdict === "LOVE") loved.add(itemId);
    }
  }
  return loved.size;
}
