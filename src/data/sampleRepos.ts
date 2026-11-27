import type { CommitRecord, RepoAnalysis, RepoFileInput } from '../shared/repoTypes.ts';

export interface SampleRepoDef {
  id: string;
  title: string;
  name: string;
  description: string;
  techSummary: string;
  rawFiles: RepoFileInput[];
  commits: CommitRecord[];
}

const PAYMENTS_FILES: RepoFileInput[] = [
  {
    path: 'src/server.ts',
    content: `import express from 'express';
import { createRouter } from './routes/index.ts';
import { authMiddleware } from './middleware/auth.ts';
import { rateLimiter } from './middleware/rateLimit.ts';
import { loadConfig } from './config/env.ts';

export function bootstrapServer() {
  const config = loadConfig();
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use(rateLimiter(config.rateLimitWindowMs, config.rateLimitMax));
  app.use('/api', authMiddleware(config.jwtSecret), createRouter());
  return app;
}

if (process.env.NODE_ENV !== 'test') {
  const app = bootstrapServer();
  app.listen(3000, () => console.log('Payments API listening on :3000'));
}
`,
  },
  {
    path: 'src/config/env.ts',
    content: `export interface AppConfig {
  port: number;
  jwtSecret: string;
  stripeWebhookSecret: string;
  rateLimitWindowMs: number;
  rateLimitMax: number;
}

export function loadConfig(): AppConfig {
  const jwtSecret = process.env.JWT_SECRET || 'dev-insecure-secret';
  const stripeWebhookSecret = process.env.STRIPE_WEBHOOK_SECRET || '';
  if (process.env.NODE_ENV === 'production' && jwtSecret === 'dev-insecure-secret') {
    throw new Error('JWT_SECRET must be set in production');
  }
  return {
    port: Number(process.env.PORT || 3000),
    jwtSecret,
    stripeWebhookSecret,
    rateLimitWindowMs: 60_000,
    rateLimitMax: 120,
  };
}
`,
  },
  {
    path: 'src/middleware/auth.ts',
    content: `import type { Request, Response, NextFunction } from 'express';
import { verifyJwtToken } from '../services/tokenService.ts';
import { recordAuditEvent } from '../services/auditLogger.ts';

export interface AuthenticatedRequest extends Request {
  merchantId?: string;
  scopes?: string[];
}

export function authMiddleware(secret: string) {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Missing bearer token' });
      return;
    }

    const token = header.slice(7).trim();
    try {
      const payload = verifyJwtToken(token, secret);
      if (!payload.merchantId || payload.exp < Date.now() / 1000) {
        await recordAuditEvent('auth.rejected', { reason: 'expired_or_invalid' });
        res.status(401).json({ error: 'Token expired or invalid' });
        return;
      }
      req.merchantId = payload.merchantId;
      req.scopes = payload.scopes;
      next();
    } catch (err) {
      await recordAuditEvent('auth.error', { message: String(err) });
      res.status(403).json({ error: 'Forbidden' });
    }
  };
}
`,
  },
  {
    path: 'src/middleware/rateLimit.ts',
    content: `import type { Request, Response, NextFunction } from 'express';

const buckets = new Map<string, { count: number; resetAt: number }>();

export function rateLimiter(windowMs: number, maxRequests: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const key = req.ip || 'unknown';
    const now = Date.now();
    const existing = buckets.get(key);

    if (!existing || existing.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }

    if (existing.count >= maxRequests) {
      res.status(429).json({ error: 'Rate limit exceeded' });
      return;
    }

    existing.count += 1;
    next();
  };
}
`,
  },
  {
    path: 'src/routes/index.ts',
    content: `import { Router } from 'express';
import { handleCreateCharge, handleRefundCharge } from './charges.ts';
import { handleWebhookEvent } from './webhooks.ts';
import { getLedgerSummary } from '../services/ledgerService.ts';

export function createRouter(): Router {
  const router = Router();
  router.post('/charges', handleCreateCharge);
  router.post('/charges/:id/refund', handleRefundCharge);
  router.post('/webhooks/provider', handleWebhookEvent);
  router.get('/ledger/summary', async (req, res) => {
    const merchantId = (req as { merchantId?: string }).merchantId || 'default';
    const summary = await getLedgerSummary(merchantId);
    res.json(summary);
  });
  return router;
}
`,
  },
  {
    path: 'src/routes/charges.ts',
    content: `import type { Response } from 'express';
import type { AuthenticatedRequest } from '../middleware/auth.ts';
import { processCharge, refundLedgerEntry } from '../services/ledgerService.ts';
import { evaluateFraudRisk } from '../services/fraudEngine.ts';
import { recordAuditEvent } from '../services/auditLogger.ts';

export async function handleCreateCharge(req: AuthenticatedRequest, res: Response) {
  const { amountCents, currency, customerId, idempotencyKey } = req.body ?? {};
  if (typeof amountCents !== 'number' || amountCents <= 0 || !currency || !customerId) {
    res.status(400).json({ error: 'Invalid charge payload' });
    return;
  }

  const risk = await evaluateFraudRisk({
    merchantId: req.merchantId || 'unknown',
    customerId,
    amountCents,
    currency,
  });

  if (risk.decision === 'block') {
    await recordAuditEvent('charge.blocked', { customerId, score: risk.score });
    res.status(402).json({ error: 'Transaction declined by risk rules', score: risk.score });
    return;
  }

  const entry = await processCharge({
    merchantId: req.merchantId || 'unknown',
    amountCents,
    currency,
    customerId,
    idempotencyKey,
    flaggedForReview: risk.decision === 'review',
  });

  res.status(201).json(entry);
}

export async function handleRefundCharge(req: AuthenticatedRequest, res: Response) {
  const { id } = req.params;
  const { reason, amountCents } = req.body ?? {};
  if (!id) {
    res.status(400).json({ error: 'Missing charge id' });
    return;
  }
  const refund = await refundLedgerEntry(id, amountCents, reason || 'requested_by_customer');
  if (!refund) {
    res.status(404).json({ error: 'Charge not found' });
    return;
  }
  res.json(refund);
}
`,
  },
  {
    path: 'src/routes/webhooks.ts',
    content: `import type { Request, Response } from 'express';
import { reconcileSettlement } from '../services/ledgerService.ts';
import { recordAuditEvent } from '../services/auditLogger.ts';

export async function handleWebhookEvent(req: Request, res: Response) {
  const event = req.body as { type?: string; data?: { chargeId?: string; settledCents?: number } };
  if (!event || !event.type) {
    res.status(400).json({ error: 'Malformed webhook event' });
    return;
  }

  if (event.type === 'settlement.completed' && event.data?.chargeId) {
    await reconcileSettlement(event.data.chargeId, event.data.settledCents ?? 0);
  } else if (event.type === 'dispute.opened') {
    await recordAuditEvent('dispute.opened', event.data ?? {});
  }

  res.json({ received: true });
}
`,
  },
  {
    path: 'src/services/ledgerService.ts',
    content: `import { recordAuditEvent } from './auditLogger.ts';
import { calculateFeeCents } from '../utils/money.ts';

export interface LedgerEntry {
  id: string;
  merchantId: string;
  customerId: string;
  amountCents: number;
  feeCents: number;
  netCents: number;
  currency: string;
  status: 'authorized' | 'settled' | 'refunded';
  flaggedForReview: boolean;
  createdAt: number;
}

const entries = new Map<string, LedgerEntry>();
const idempotencyCache = new Map<string, string>();

export async function processCharge(input: {
  merchantId: string;
  customerId: string;
  amountCents: number;
  currency: string;
  idempotencyKey?: string;
  flaggedForReview: boolean;
}): Promise<LedgerEntry> {
  if (input.idempotencyKey && idempotencyCache.has(input.idempotencyKey)) {
    const existingId = idempotencyCache.get(input.idempotencyKey)!;
    const cached = entries.get(existingId);
    if (cached) return cached;
  }

  const feeCents = calculateFeeCents(input.amountCents, input.currency);
  const id = \`chg_\${entries.size + 1001}\`;
  const entry: LedgerEntry = {
    id,
    merchantId: input.merchantId,
    customerId: input.customerId,
    amountCents: input.amountCents,
    feeCents,
    netCents: input.amountCents - feeCents,
    currency: input.currency.toUpperCase(),
    status: 'authorized',
    flaggedForReview: input.flaggedForReview,
    createdAt: Date.now(),
  };

  entries.set(id, entry);
  if (input.idempotencyKey) idempotencyCache.set(input.idempotencyKey, id);
  await recordAuditEvent('charge.created', { id, amountCents: input.amountCents });
  return entry;
}

export async function reconcileSettlement(chargeId: string, settledCents: number) {
  const entry = entries.get(chargeId);
  if (!entry) return null;
  entry.status = 'settled';
  if (settledCents > 0) entry.netCents = settledCents;
  await recordAuditEvent('charge.settled', { chargeId, settledCents });
  return entry;
}

export async function refundLedgerEntry(chargeId: string, amountCents?: number, reason?: string) {
  const entry = entries.get(chargeId);
  if (!entry) return null;
  if (entry.status === 'refunded') return entry;
  const refundAmt = amountCents && amountCents > 0 ? Math.min(amountCents, entry.amountCents) : entry.amountCents;
  entry.status = 'refunded';
  entry.netCents = entry.netCents - refundAmt;
  await recordAuditEvent('charge.refunded', { chargeId, refundAmt, reason });
  return entry;
}

export async function getLedgerSummary(merchantId: string) {
  let grossCents = 0;
  let netCents = 0;
  let count = 0;
  for (const e of entries.values()) {
    if (e.merchantId === merchantId && e.status !== 'refunded') {
      grossCents += e.amountCents;
      netCents += e.netCents;
      count++;
    }
  }
  return { merchantId, count, grossCents, netCents };
}
`,
  },
  {
    path: 'src/services/fraudEngine.ts',
    content: `import { getLedgerSummary } from './ledgerService.ts';

export interface FraudEvaluation {
  score: number;
  decision: 'allow' | 'review' | 'block';
  reasons: string[];
}

export async function evaluateFraudRisk(params: {
  merchantId: string;
  customerId: string;
  amountCents: number;
  currency: string;
}): Promise<FraudEvaluation> {
  let score = 0;
  const reasons: string[] = [];

  if (params.amountCents > 500_000) {
    score += 45;
    reasons.push('high_ticket_amount');
  } else if (params.amountCents > 150_000) {
    score += 20;
    reasons.push('elevated_amount');
  }

  if (params.currency.toUpperCase() !== 'USD' && params.currency.toUpperCase() !== 'EUR') {
    score += 15;
    reasons.push('cross_border_currency');
  }

  const history = await getLedgerSummary(params.merchantId);
  if (history.count === 0 && params.amountCents > 200_000) {
    score += 30;
    reasons.push('cold_merchant_spike');
  }

  if (params.customerId.includes('test_blocked')) {
    score += 80;
    reasons.push('blocklisted_customer');
  }

  const decision = score >= 75 ? 'block' : score >= 40 ? 'review' : 'allow';
  return { score, decision, reasons };
}
`,
  },
  {
    path: 'src/services/tokenService.ts',
    content: `import crypto from 'crypto';

export interface TokenPayload {
  merchantId: string;
  scopes: string[];
  exp: number;
}

export function verifyJwtToken(token: string, secret: string): TokenPayload {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed JWT');
  }
  const [headerB64, payloadB64, sigB64] = parts;
  const expected = crypto
    .createHmac('sha256', secret)
    .update(\`\${headerB64}.\${payloadB64}\`)
    .digest('base64url');

  if (expected !== sigB64) {
    throw new Error('Invalid JWT signature');
  }
  return JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as TokenPayload;
}
`,
  },
  {
    path: 'src/services/auditLogger.ts',
    content: `export interface AuditRecord {
  event: string;
  timestamp: string;
  meta: Record<string, unknown>;
}

const auditBuffer: AuditRecord[] = [];

export async function recordAuditEvent(event: string, meta: Record<string, unknown>) {
  auditBuffer.push({
    event,
    timestamp: new Date().toISOString(),
    meta,
  });
  if (auditBuffer.length > 500) {
    auditBuffer.shift();
  }
}

export function getRecentAuditEvents(limit = 50): AuditRecord[] {
  return auditBuffer.slice(-limit);
}
`,
  },
  {
    path: 'src/utils/money.ts',
    content: `export function calculateFeeCents(amountCents: number, currency: string): number {
  const baseRate = currency.toUpperCase() === 'USD' ? 0.029 : 0.034;
  return Math.round(amountCents * baseRate) + 30;
}
`,
  },
];

const PAYMENTS_COMMITS: CommitRecord[] = [
  {
    sha: 'a81f4c2',
    message: 'feat(ledger): enforce idempotency cache and net fee reconciliation',
    author: 'Maya Lin',
    date: '2026-11-24T16:12:00Z',
    filesChanged: [
      { path: 'src/services/ledgerService.ts', additions: 42, deletions: 11 },
      { path: 'src/routes/charges.ts', additions: 14, deletions: 4 },
    ],
  },
  {
    sha: '7d3e91b',
    message: 'fix(auth): validate token expiry and log rejected bearer attempts',
    author: 'Devon Brooks',
    date: '2026-11-22T11:40:00Z',
    filesChanged: [
      { path: 'src/middleware/auth.ts', additions: 19, deletions: 6 },
      { path: 'src/services/auditLogger.ts', additions: 8, deletions: 2 },
    ],
  },
  {
    sha: '4c92a10',
    message: 'feat(fraud): add cold-merchant velocity check using ledger history',
    author: 'Maya Lin',
    date: '2026-11-20T09:15:00Z',
    filesChanged: [
      { path: 'src/services/fraudEngine.ts', additions: 28, deletions: 5 },
      { path: 'src/services/ledgerService.ts', additions: 12, deletions: 3 },
      { path: 'src/routes/charges.ts', additions: 9, deletions: 2 },
    ],
  },
  {
    sha: '2f18b77',
    message: 'refactor(webhooks): handle dispute.opened and settlement reconciliation',
    author: 'Soren Patel',
    date: '2026-11-18T14:50:00Z',
    filesChanged: [
      { path: 'src/routes/webhooks.ts', additions: 18, deletions: 9 },
      { path: 'src/services/ledgerService.ts', additions: 16, deletions: 4 },
    ],
  },
  {
    sha: '19ab03e',
    message: 'chore(config): add production guard for JWT_SECRET and rate limiting',
    author: 'Devon Brooks',
    date: '2026-11-15T08:30:00Z',
    filesChanged: [
      { path: 'src/config/env.ts', additions: 15, deletions: 3 },
      { path: 'src/middleware/rateLimit.ts', additions: 26, deletions: 0 },
      { path: 'src/server.ts', additions: 10, deletions: 4 },
    ],
  },
  {
    sha: '0c77d51',
    message: 'fix(ledger): prevent double refund on already-refunded charges',
    author: 'Maya Lin',
    date: '2026-11-12T17:05:00Z',
    filesChanged: [
      { path: 'src/services/ledgerService.ts', additions: 9, deletions: 3 },
      { path: 'src/routes/charges.ts', additions: 5, deletions: 1 },
    ],
  },
];

const SYNC_ENGINE_FILES: RepoFileInput[] = [
  {
    path: 'src/index.ts',
    content: `import { SyncSession } from './core/session.ts';
import { MemoryTransport } from './transport/memory.ts';

export function createClient(docId: string, clientId: string) {
  const transport = new MemoryTransport();
  return new SyncSession(docId, clientId, transport);
}
`,
  },
  {
    path: 'src/core/crdt.ts',
    content: `export interface Operation {
  id: string;
  clock: number;
  clientId: string;
  key: string;
  value: unknown;
  deleted?: boolean;
}

export class LWWMap {
  private state = new Map<string, Operation>();

  apply(op: Operation): boolean {
    const existing = this.state.get(op.key);
    if (!existing) {
      this.state.set(op.key, op);
      return true;
    }
    if (op.clock > existing.clock || (op.clock === existing.clock && op.clientId > existing.clientId)) {
      this.state.set(op.key, op);
      return true;
    }
    return false;
  }

  mergeBatch(ops: Operation[]): Operation[] {
    const applied: Operation[] = [];
    for (const op of ops) {
      if (this.apply(op)) applied.push(op);
    }
    return applied;
  }

  snapshot(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [key, op] of this.state.entries()) {
      if (!op.deleted) out[key] = op.value;
    }
    return out;
  }
}
`,
  },
  {
    path: 'src/core/session.ts',
    content: `import { LWWMap, type Operation } from './crdt.ts';
import type { SyncTransport } from '../transport/memory.ts';
import { compactHistory } from './compactor.ts';

export class SyncSession {
  private map = new LWWMap();
  private clock = 0;
  private log: Operation[] = [];

  constructor(
    public readonly docId: string,
    public readonly clientId: string,
    private readonly transport: SyncTransport
  ) {
    this.transport.subscribe(this.docId, (ops) => this.receive(ops));
  }

  set(key: string, value: unknown) {
    this.clock += 1;
    const op: Operation = {
      id: \`\${this.clientId}:\${this.clock}\`,
      clock: this.clock,
      clientId: this.clientId,
      key,
      value,
    };
    this.map.apply(op);
    this.log.push(op);
    if (this.log.length > 200) {
      this.log = compactHistory(this.log);
    }
    this.transport.broadcast(this.docId, [op]);
  }

  receive(ops: Operation[]) {
    for (const op of ops) {
      this.clock = Math.max(this.clock, op.clock);
    }
    this.map.mergeBatch(ops);
  }

  getState() {
    return this.map.snapshot();
  }
}
`,
  },
  {
    path: 'src/core/compactor.ts',
    content: `import type { Operation } from './crdt.ts';

export function compactHistory(ops: Operation[]): Operation[] {
  const latestByKey = new Map<string, Operation>();
  for (const op of ops) {
    const prev = latestByKey.get(op.key);
    if (!prev || op.clock >= prev.clock) {
      latestByKey.set(op.key, op);
    }
  }
  return Array.from(latestByKey.values()).sort((a, b) => a.clock - b.clock);
}
`,
  },
  {
    path: 'src/transport/memory.ts',
    content: `import type { Operation } from '../core/crdt.ts';

export interface SyncTransport {
  subscribe(docId: string, handler: (ops: Operation[]) => void): () => void;
  broadcast(docId: string, ops: Operation[]): void;
}

export class MemoryTransport implements SyncTransport {
  private listeners = new Map<string, Set<(ops: Operation[]) => void>>();

  subscribe(docId: string, handler: (ops: Operation[]) => void) {
    let set = this.listeners.get(docId);
    if (!set) {
      set = new Set();
      this.listeners.set(docId, set);
    }
    set.add(handler);
    return () => set?.delete(handler);
  }

  broadcast(docId: string, ops: Operation[]) {
    for (const handler of this.listeners.get(docId) ?? []) {
      handler(ops);
    }
  }
}
`,
  },
];

const SYNC_COMMITS: CommitRecord[] = [
  {
    sha: 'f31b890',
    message: 'feat(crdt): deterministic tie-breaker on equal Lamport clocks',
    author: 'Elena Vance',
    date: '2026-11-23T12:20:00Z',
    filesChanged: [
      { path: 'src/core/crdt.ts', additions: 14, deletions: 4 },
      { path: 'src/core/session.ts', additions: 6, deletions: 2 },
    ],
  },
  {
    sha: '9a02e44',
    message: 'perf(compactor): trim operation log above 200 entries',
    author: 'Elena Vance',
    date: '2026-11-19T15:10:00Z',
    filesChanged: [
      { path: 'src/core/compactor.ts', additions: 12, deletions: 0 },
      { path: 'src/core/session.ts', additions: 8, deletions: 1 },
    ],
  },
];

const ML_PIPELINE_FILES: RepoFileInput[] = [
  {
    path: 'pipeline/runner.py',
    content: `from .loader import load_partition
from .transforms import normalize_features, compute_rolling_zscore
from .validator import validate_schema

def run_feature_job(source_uri: str, window: int = 14):
    rows = load_partition(source_uri)
    errors = validate_schema(rows)
    if errors:
        raise ValueError(f"Schema validation failed: {errors}")

    cleaned = normalize_features(rows)
    enriched = compute_rolling_zscore(cleaned, window=window)
    return {
        "records": len(enriched),
        "features": enriched,
    }
`,
  },
  {
    path: 'pipeline/loader.py',
    content: `import json

def load_partition(uri: str):
    if uri.startswith("memory://"):
        return [{"timestamp": 1, "value": 10.0}, {"timestamp": 2, "value": 14.5}]
    with open(uri, "r", encoding="utf-8") as handle:
        return json.load(handle)
`,
  },
  {
    path: 'pipeline/transforms.py',
    content: `import math

def normalize_features(rows):
    if not rows:
        return []
    vals = [float(r["value"]) for r in rows if r.get("value") is not None]
    mean = sum(vals) / len(vals) if vals else 0.0
    variance = sum((v - mean) ** 2 for v in vals) / len(vals) if vals else 1.0
    std = math.sqrt(variance) or 1.0
    out = []
    for row in rows:
        val = float(row.get("value", 0.0))
        out.append({**row, "z_norm": round((val - mean) / std, 4)})
    return out

def compute_rolling_zscore(rows, window: int = 14):
    result = []
    for idx, row in enumerate(rows):
        slice_rows = rows[max(0, idx - window + 1) : idx + 1]
        vals = [float(r.get("value", 0.0)) for r in slice_rows]
        avg = sum(vals) / len(vals)
        result.append({**row, "rolling_mean": round(avg, 4)})
    return result
`,
  },
  {
    path: 'pipeline/validator.py',
    content: `REQUIRED_FIELDS = ("timestamp", "value")

def validate_schema(rows):
    errors = []
    if not isinstance(rows, list):
        return ["Payload must be a list of records"]
    for idx, row in enumerate(rows):
        for field in REQUIRED_FIELDS:
            if field not in row or row[field] is None:
                errors.append(f"Row {idx} missing {field}")
    return errors
`,
  },
];

const ML_COMMITS: CommitRecord[] = [
  {
    sha: 'c42e11a',
    message: 'feat(transforms): add rolling window mean alongside global z-norm',
    author: 'Arjun Mehta',
    date: '2026-11-21T10:00:00Z',
    filesChanged: [
      { path: 'pipeline/transforms.py', additions: 15, deletions: 2 },
      { path: 'pipeline/runner.py', additions: 4, deletions: 1 },
    ],
  },
];

export const SAMPLE_REPOS: SampleRepoDef[] = [
  {
    id: 'ledger-payments-api',
    title: 'Ledger Payments API',
    name: 'acme/ledger-payments-api',
    description:
      'Express + TypeScript payment processing API with JWT auth, fraud scoring, webhooks, and double-entry ledger reconciliation.',
    techSummary: '12 files · TypeScript · 6 commits',
    rawFiles: PAYMENTS_FILES,
    commits: PAYMENTS_COMMITS,
  },
  {
    id: 'realtime-sync-engine',
    title: 'Realtime CRDT Sync Engine',
    name: 'acme/realtime-sync-engine',
    description:
      'Conflict-free Last-Write-Wins replicated map with Lamport clocks, history compaction, and pub/sub transport.',
    techSummary: '5 files · TypeScript · 2 commits',
    rawFiles: SYNC_ENGINE_FILES,
    commits: SYNC_COMMITS,
  },
  {
    id: 'ml-feature-pipeline',
    title: 'ML Feature Pipeline',
    name: 'acme/ml-feature-pipeline',
    description:
      'Python data ingestion, strict schema validation, and rolling z-score feature transformation pipeline.',
    techSummary: '4 files · Python · 1 commit',
    rawFiles: ML_PIPELINE_FILES,
    commits: ML_COMMITS,
  },
];

export function generateRepoStarterQuestions(repo: RepoAnalysis): string[] {
  const topHotspot = repo.topHotspots[0]?.path;
  const hubFile = [...repo.files].sort((a, b) => b.importedBy.length - a.importedBy.length)[0]?.path;

  const prompts: string[] = [
    `Summarize the overall architecture of ${repo.name}, including entry points and core modules, citing exact file paths and line ranges.`,
  ];

  if (topHotspot) {
    prompts.push(
      `Inspect ${topHotspot} and explain why it is a top hotspot and how to simplify its control flow.`
    );
  }
  if (hubFile) {
    prompts.push(
      `Which modules depend on ${hubFile}, and what responsibilities does it expose?`
    );
  }
  if (repo.hasCommitHistory) {
    prompts.push(
      `Which files have the highest commit churn and complexity risk? Chart the top hotspots.`
    );
  } else {
    prompts.push(
      `Compare cyclomatic complexity and lines of code across the largest files with a chart.`
    );
  }

  return prompts.slice(0, 4);
}
