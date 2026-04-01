/**
 * commit_scorer.ts — Beta-Bernoulli Commit Scorer (Sprint 6 / ADR-006 extension)
 *
 * M47 corrections applied:
 *  - Named "Beta-Bernoulli Commit Scorer", NOT "BOA" — avoids confusion with
 *    Gaussian Process Bayesian Optimization (EI/UCB acquisition).
 *  - beta increments ONLY when retrieved_and_cited=true (never for non-retrieved).
 *  - Temporal decay: posterior_effective = posterior_mean × (1-λ)^days_inactive.
 *  - Edge weight = linear combination (not multiplication) to preserve
 *    trans-domain cognitive edges.
 *  - Gate: cosine >= 0.65 before ranking by posterior — two-stage retrieval.
 */

// ─── Types ────────────────────────────────────────────────────────────────────

export interface CommitBelief {
  commitId: string;
  /** Successful cycles where this commit was retrieved_and_cited (diffScore >= threshold). */
  alpha: number;
  /** Failed cycles where this commit was retrieved_and_cited (diffScore < threshold). */
  beta: number;
  /** ms timestamp of last citation — used for temporal decay. 0 = never cited. */
  lastCitedAt: number;
}

// ─── Constants ────────────────────────────────────────────────────────────────

/** Decay rate per day — posterior regresses toward prior for inactive commits. */
export const DECAY_RATE = 0.02;

/** Cosine similarity gate — commits below this threshold are excluded before ranking. */
export const COSINE_GATE_THRESHOLD = 0.65;

/** diffScore threshold for a cycle to be considered "successful". */
export const DIFF_SCORE_SUCCESS_THRESHOLD = 0.85;

/** Linear combination weights for edge weight: w1=posterior, w2=cosine. */
export const EDGE_WEIGHT_W1 = 0.6;
export const EDGE_WEIGHT_W2 = 0.4;

const MS_PER_DAY = 86_400_000;

// ─── Core math ────────────────────────────────────────────────────────────────

/**
 * Returns the Beta distribution mean: alpha / (alpha + beta).
 */
export function posteriorMean(belief: CommitBelief): number {
  return belief.alpha / (belief.alpha + belief.beta);
}

/**
 * Returns the effective posterior after applying temporal decay.
 *
 * posterior_effective = posterior_mean × (1 - λ)^days_inactive
 *
 * Commits not cited recently regress toward the prior — prevents zombie commits
 * accumulating a frozen posterior indefinitely.
 */
export function posteriorEffective(
  belief: CommitBelief,
  now = Date.now(),
): number {
  const mean = posteriorMean(belief);
  if (belief.lastCitedAt === 0) {
    return mean; // never cited — no decay yet
  }
  const daysInactive = (now - belief.lastCitedAt) / MS_PER_DAY;
  return mean * Math.pow(1 - DECAY_RATE, daysInactive);
}

/**
 * Returns the edge weight between two commits.
 *
 * Uses linear combination — NOT multiplication — to avoid:
 *   (a) negative weights when cosine < 0
 *   (b) depression of cognitively relevant but semantically distant commits
 *
 * Formula: w1 × posterior + w2 × max(0, cosine)
 */
export function edgeWeight(
  posteriorEff: number,
  cosine: number,
  w1 = EDGE_WEIGHT_W1,
  w2 = EDGE_WEIGHT_W2,
): number {
  return w1 * posteriorEff + w2 * Math.max(0, cosine);
}

/**
 * Returns true when a commit passes the cosine gate (minimum semantic relevance).
 * Only commits passing the gate are ranked by posterior — two-stage retrieval.
 */
export function passesGate(cosine: number): boolean {
  return cosine >= COSINE_GATE_THRESHOLD;
}

// ─── Belief updates ───────────────────────────────────────────────────────────

/**
 * Creates a neutral prior for a new commit.
 *
 * Jeffreys prior (alpha=1, beta=1) — uniform distribution, no initial bias.
 */
export function neutralBelief(commitId: string): CommitBelief {
  return { commitId, alpha: 1, beta: 1, lastCitedAt: 0 };
}

/**
 * Updates a belief after a commit was retrieved_and_cited in an OODA cycle.
 *
 * M47 rule: beta only increments when retrieved_and_cited=true.
 * Non-retrieved commits are NOT penalised — they stay frozen at current belief.
 */
export function recordCited(
  belief: CommitBelief,
  diffScore: number,
  threshold = DIFF_SCORE_SUCCESS_THRESHOLD,
): CommitBelief {
  const now = Date.now();
  if (diffScore >= threshold) {
    return { ...belief, alpha: belief.alpha + 1, lastCitedAt: now };
  }
  return { ...belief, beta: belief.beta + 1, lastCitedAt: now };
}

/**
 * Ranks candidates by posteriorEffective (descending).
 * Candidates not passing the cosine gate are excluded first.
 */
export function rankCandidates(
  candidates: Array<{ belief: CommitBelief; cosine: number }>,
  now = Date.now(),
): Array<{ belief: CommitBelief; cosine: number; score: number }> {
  return candidates
    .filter((c) => passesGate(c.cosine))
    .map((c) => ({
      ...c,
      score: posteriorEffective(c.belief, now),
    }))
    .sort((a, b) => b.score - a.score);
}
