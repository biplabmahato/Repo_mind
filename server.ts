import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import crypto from 'crypto';
import {
  GoogleGenAI,
  Type,
  type Content,
  type FunctionDeclaration,
  type Part,
} from '@google/genai';
import {
  analyzeRepository,
  readFileLinesInRepo,
  searchCodeInRepo,
} from './src/shared/repoAnalyzer.ts';
import type {
  ChartSpec,
  CodeCitation,
  CommitRecord,
  QueryTrace,
  RepoAnalysis,
  RepoFileInput,
  TableSpec,
} from './src/shared/repoTypes.ts';
import { extractRepoFromZipBuffer } from './src/utils/zipParser.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface StoredRepo {
  id: string;
  analysis: RepoAnalysis;
  createdAt: number;
}

const repoStore = new Map<string, StoredRepo>();
const MAX_STORED_REPOS = 12;

function saveRepoInStore(analysis: RepoAnalysis): StoredRepo {
  if (repoStore.size >= MAX_STORED_REPOS) {
    const oldestKey = repoStore.keys().next().value;
    if (oldestKey) repoStore.delete(oldestKey);
  }
  const id = crypto.randomUUID();
  const entry: StoredRepo = {
    id,
    analysis,
    createdAt: Date.now(),
  };
  repoStore.set(id, entry);
  return entry;
}

function getGenAIClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('MISSING_API_KEY');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function parseGitHubRepoSlug(rawInput: string): { owner: string; repo: string; branch?: string } | null {
  const trimmed = rawInput.trim().replace(/\.git$/i, '');
  if (!trimmed) return null;

  // Handle owner/repo shorthand
  const shortMatch = trimmed.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/);
  if (shortMatch) {
    return { owner: shortMatch[1], repo: shortMatch[2] };
  }

  try {
    const url = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
    if (!url.hostname.toLowerCase().includes('github.com')) return null;
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts.length < 2) return null;
    const owner = parts[0];
    const repo = parts[1];
    let branch: string | undefined;
    if (parts[2] === 'tree' && parts[3]) {
      branch = parts.slice(3).join('/');
    }
    return { owner, repo, branch };
  } catch {
    return null;
  }
}

const repoToolDeclarations: FunctionDeclaration[] = [
  {
    name: 'search_code',
    description:
      'Search across all source files in the repository for keywords, symbol names, routes, imports, or regex patterns. Returns matching file paths, 1-indexed line numbers, and line snippets.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: { type: Type.STRING, description: 'Text or regex pattern to search for' },
        isRegex: { type: Type.BOOLEAN, description: 'Set true to treat query as a regular expression' },
        pathFilter: { type: Type.STRING, description: 'Optional substring filter for file paths' },
        limit: { type: Type.INTEGER, description: 'Maximum matches to return (default 35, max 80)' },
      },
      required: ['query'],
    },
  },
  {
    name: 'read_file_lines',
    description:
      'Read exact 1-indexed lines from a specific repository file. Always call this to verify exact line numbers and implementation details before citing any file.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        filePath: { type: Type.STRING, description: 'Exact repository file path' },
        startLine: { type: Type.INTEGER, description: '1-indexed start line (default 1)' },
        endLine: { type: Type.INTEGER, description: '1-indexed end line (default 120)' },
      },
      required: ['filePath'],
    },
  },
  {
    name: 'get_dependency_graph',
    description:
      'Inspect internal imports (fan-out), reverse dependents (fan-in / importedBy), external packages, and circular dependencies for a specific file or across the whole repository.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        filePath: {
          type: Type.STRING,
          description: 'Optional file path to inspect its direct callers and dependencies. Omit for repo-wide hub & cycle summary.',
        },
      },
    },
  },
  {
    name: 'get_complexity_hotspots',
    description:
      'Return files ranked by hotspot score, cyclomatic complexity, lines of code, fan-in coupling, or commit churn.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        sortBy: {
          type: Type.STRING,
          description: "One of: 'hotspotScore', 'cyclomaticComplexity', 'lines', 'fanIn', 'commitCount'",
        },
        limit: { type: Type.INTEGER, description: 'Number of top files to return (default 15)' },
      },
    },
  },
  {
    name: 'get_commit_history',
    description:
      'Inspect recent git commits, commit authors, messages, and most frequently modified files when git commit history is available.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        filePath: { type: Type.STRING, description: 'Optional file path filter' },
        limit: { type: Type.INTEGER, description: 'Max commits to return (default 15)' },
      },
    },
  },
  {
    name: 'attach_citation',
    description:
      'Attach a clickable exact code reference card linking directly to a verified file path and 1-indexed line range in the Code Viewer.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        filePath: { type: Type.STRING, description: 'Verified repository file path' },
        startLine: { type: Type.INTEGER, description: 'Verified 1-indexed start line' },
        endLine: { type: Type.INTEGER, description: 'Verified 1-indexed end line' },
        symbol: { type: Type.STRING, description: 'Optional function, class, or export name' },
        reason: { type: Type.STRING, description: 'Short 1-line note explaining what happens in these lines' },
      },
      required: ['filePath', 'startLine', 'endLine', 'reason'],
    },
  },
  {
    name: 'attach_chart',
    description:
      'Attach an interactive SVG chart (bar, line, or donut) using verified repository metrics.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        chartType: { type: Type.STRING, description: "One of: 'bar', 'line', 'donut'" },
        title: { type: Type.STRING },
        subtitle: { type: Type.STRING },
        valuePrefix: { type: Type.STRING },
        valueSuffix: { type: Type.STRING },
        data: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              label: { type: Type.STRING },
              value: { type: Type.NUMBER },
            },
            required: ['label', 'value'],
          },
        },
      },
      required: ['chartType', 'title', 'data'],
    },
  },
  {
    name: 'attach_table',
    description:
      'Attach a structured comparison or metrics table (e.g., top hotspots, dependency coupling summary).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.STRING },
        columns: { type: Type.ARRAY, items: { type: Type.STRING } },
        rows: {
          type: Type.ARRAY,
          items: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
        },
      },
      required: ['title', 'columns', 'rows'],
    },
  },
  {
    name: 'suggest_followups',
    description: 'Suggest 2 to 3 insightful architectural follow-up questions for this codebase.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        questions: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
      required: ['questions'],
    },
  },
];

function formatRepoContext(analysis: RepoAnalysis): string {
  const fileIndex = analysis.files
    .slice(0, 120)
    .map(
      (f) =>
        `- ${f.path} (${f.language}, ${f.lines} lines, CC=${f.cyclomaticComplexity}, fanIn=${f.importedBy.length}, fanOut=${f.imports.length}${
          analysis.hasCommitHistory ? `, commits=${f.commitCount}` : ''
        })`
    )
    .join('\n');

  const langs = analysis.languageBreakdown
    .map((l) => `${l.language}: ${l.files} files (${l.lines} lines)`)
    .join(', ');

  return [
    `Repository: ${analysis.name} (${analysis.sourceType})`,
    `Totals: ${analysis.totalFiles} files, ${analysis.totalLines} lines (${analysis.totalCodeLines} code lines), avg cyclomatic complexity ${analysis.avgComplexity}`,
    `Languages: ${langs}`,
    `Commit history available: ${analysis.hasCommitHistory ? `Yes (${analysis.commits.length} commits indexed)` : 'No (zip upload without git history)'}`,
    `Circular dependency cycles detected: ${analysis.circularDependencies.length}`,
    `Indexed Files:\n${fileIndex}`,
  ].join('\n\n');
}

function summarizeRepoTrace(name: string, args: Record<string, unknown>, result: unknown): string {
  if (name === 'search_code') {
    const res = result as { totalReturned?: number };
    return `Searched "${String(args.query ?? '')}" (${res.totalReturned ?? 0} line matches)`;
  }
  if (name === 'read_file_lines') {
    const res = result as { filePath?: string; startLine?: number; endLine?: number };
    return `Read ${res.filePath ?? args.filePath} lines ${res.startLine ?? 1}–${res.endLine ?? '?'}`;
  }
  if (name === 'get_dependency_graph') {
    return args.filePath
      ? `Inspected imports & callers for ${String(args.filePath)}`
      : 'Inspected repository dependency hubs & cycles';
  }
  if (name === 'get_complexity_hotspots') {
    return `Ranked top hotspots by ${String(args.sortBy ?? 'hotspotScore')}`;
  }
  if (name === 'get_commit_history') {
    return args.filePath
      ? `Checked commit history for ${String(args.filePath)}`
      : 'Checked recent commit history & churn';
  }
  return `Executed ${name}`;
}

async function createApp() {
  const app = express();
  app.use(express.json({ limit: '35mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, reposInMemory: repoStore.size });
  });

  app.post('/api/repos', (req, res) => {
    try {
      const { name, sourceType, sourceUrl, defaultBranch, rawFiles, commits } = req.body as {
        name?: string;
        sourceType?: 'github' | 'zip' | 'sample';
        sourceUrl?: string;
        defaultBranch?: string;
        rawFiles?: RepoFileInput[];
        commits?: CommitRecord[];
      };

      if (!name || !Array.isArray(rawFiles) || rawFiles.length === 0) {
        res.status(400).json({ error: 'Repository name and non-empty rawFiles are required.' });
        return;
      }

      const analysis = analyzeRepository({
        name,
        sourceType: sourceType ?? 'zip',
        sourceUrl,
        defaultBranch,
        rawFiles,
        commits,
      });

      if (analysis.totalFiles === 0) {
        res.status(400).json({ error: 'No supported source code files were found in this repository.' });
        return;
      }

      const stored = saveRepoInStore(analysis);
      res.json({ repoId: stored.id, analysis: stored.analysis });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to analyze repository.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/repos/github', async (req, res) => {
    try {
      const { url } = req.body as { url?: string };
      const parsed = parseGitHubRepoSlug(url ?? '');
      if (!parsed) {
        res.status(400).json({
          error: 'Enter a valid public GitHub URL (e.g. https://github.com/owner/repo) or owner/repo slug.',
        });
        return;
      }

      const ghHeaders: Record<string, string> = {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'CodeAtlas-Analyzer',
      };

      const metaResp = await fetch(
        `https://api.github.com/repos/${parsed.owner}/${parsed.repo}`,
        { headers: ghHeaders }
      );

      if (metaResp.status === 404) {
        res.status(404).json({
          error: `Repository "${parsed.owner}/${parsed.repo}" was not found or is private.`,
        });
        return;
      }
      if (metaResp.status === 403 || metaResp.status === 429) {
        res.status(429).json({
          error: 'GitHub API rate limit reached. Try uploading a .zip archive of the repository instead.',
        });
        return;
      }
      if (!metaResp.ok) {
        res.status(metaResp.status).json({ error: `GitHub API returned status ${metaResp.status}.` });
        return;
      }

      const meta = (await metaResp.json()) as {
        full_name: string;
        default_branch: string;
        html_url: string;
        size: number;
      };
      const targetBranch = parsed.branch || meta.default_branch || 'main';

      // Download zipball in one request (doesn't burn per-file API quota)
      const zipResp = await fetch(
        `https://api.github.com/repos/${parsed.owner}/${parsed.repo}/zipball/${encodeURIComponent(targetBranch)}`,
        { headers: ghHeaders, redirect: 'follow' }
      );

      if (!zipResp.ok) {
        res.status(zipResp.status).json({
          error: `Could not download repository archive for branch "${targetBranch}".`,
        });
        return;
      }

      const arrayBuf = await zipResp.arrayBuffer();
      const extracted = await extractRepoFromZipBuffer(arrayBuf, meta.full_name);

      // Fetch recent commits + per-commit file stats for hotspot detection
      const commits: CommitRecord[] = [];
      try {
        const commitsResp = await fetch(
          `https://api.github.com/repos/${parsed.owner}/${parsed.repo}/commits?sha=${encodeURIComponent(targetBranch)}&per_page=18`,
          { headers: ghHeaders }
        );

        if (commitsResp.ok) {
          const commitList = (await commitsResp.json()) as {
            sha: string;
            commit: {
              message: string;
              author?: { name?: string; date?: string };
            };
          }[];

          const detailResults = await Promise.allSettled(
            commitList.slice(0, 12).map(async (c) => {
              const dResp = await fetch(
                `https://api.github.com/repos/${parsed.owner}/${parsed.repo}/commits/${c.sha}`,
                { headers: ghHeaders }
              );
              if (!dResp.ok) return null;
              return (await dResp.json()) as {
                sha: string;
                commit: { message: string; author?: { name?: string; date?: string } };
                files?: { filename: string; additions?: number; deletions?: number }[];
              };
            })
          );

          for (const resItem of detailResults) {
            if (resItem.status === 'fulfilled' && resItem.value) {
              const d = resItem.value;
              commits.push({
                sha: d.sha.slice(0, 7),
                message: d.commit.message.split('\n')[0],
                author: d.commit.author?.name || 'Unknown',
                date: d.commit.author?.date || new Date().toISOString(),
                filesChanged: (d.files ?? []).map((f) => ({
                  path: f.filename,
                  additions: f.additions ?? 0,
                  deletions: f.deletions ?? 0,
                })),
              });
            }
          }
        }
      } catch {
        // Non-fatal: proceed with static analysis even if commit endpoint fails
      }

      const analysis = analyzeRepository({
        name: meta.full_name,
        sourceType: 'github',
        sourceUrl: meta.html_url,
        defaultBranch: targetBranch,
        rawFiles: extracted.rawFiles,
        commits,
      });

      const stored = saveRepoInStore(analysis);
      res.json({ repoId: stored.id, analysis: stored.analysis });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to fetch GitHub repository.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/repo-chat', async (req, res) => {
    try {
      const { repoId, question, history, repoFallback } = req.body as {
        repoId?: string;
        question?: string;
        history?: { role: 'user' | 'assistant'; content: string }[];
        repoFallback?: {
          name: string;
          sourceType: 'github' | 'zip' | 'sample';
          sourceUrl?: string;
          defaultBranch?: string;
          rawFiles: RepoFileInput[];
          commits?: CommitRecord[];
        };
      };

      if (!question || typeof question !== 'string' || !question.trim()) {
        res.status(400).json({ error: 'Please enter an architectural question about the repository.' });
        return;
      }

      let stored = repoId ? repoStore.get(repoId) : undefined;
      let activeRepoId = repoId;

      if (!stored && repoFallback && Array.isArray(repoFallback.rawFiles)) {
        const analysis = analyzeRepository({
          name: repoFallback.name || 'repository',
          sourceType: repoFallback.sourceType || 'sample',
          sourceUrl: repoFallback.sourceUrl,
          defaultBranch: repoFallback.defaultBranch,
          rawFiles: repoFallback.rawFiles,
          commits: repoFallback.commits,
        });
        stored = saveRepoInStore(analysis);
        activeRepoId = stored.id;
      }

      if (!stored) {
        res.status(404).json({
          error: 'Repository session was not found. Please reload the repository.',
          code: 'REPO_EXPIRED',
        });
        return;
      }

      let ai: GoogleGenAI;
      try {
        ai = getGenAIClient();
      } catch (e) {
        if (e instanceof Error && e.message === 'MISSING_API_KEY') {
          res.status(503).json({
            error:
              'Gemini API key is not configured. Please check your key in the Settings > Secrets panel.',
          });
          return;
        }
        throw e;
      }

      const analysis = stored.analysis;

      const systemInstruction = [
        'You are CodeAtlas, a senior software architect helping the user understand a codebase.',
        'RULES:',
        '1. ALWAYS inspect exact code using `search_code`, `read_file_lines`, `get_dependency_graph`, `get_complexity_hotspots`, and `get_commit_history` BEFORE stating file behavior, line numbers, metrics, or architectural claims.',
        '2. NEVER guess line numbers. Every file path and line range you mention MUST come from `read_file_lines` or `search_code` output.',
        '3. Whenever you reference important code locations, call `attach_citation` with the exact verified `filePath`, `startLine`, `endLine`, optional `symbol`, and a concise `reason` so the user can jump directly to those lines in the Code Viewer.',
        '4. Format inline code references in your prose as `path/to/file.ts:12-28` so they are unambiguous.',
        '5. When summarizing metrics, hotspots, language splits, or commit churn, call `attach_chart` or `attach_table` with the exact verified numbers.',
        '6. Call `suggest_followups` with 2–3 useful next architectural questions.',
        '',
        formatRepoContext(analysis),
      ].join('\n');

      const contents: Content[] = [];
      if (Array.isArray(history)) {
        for (const msg of history.slice(-8)) {
          contents.push({
            role: msg.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: msg.content }],
          });
        }
      }
      contents.push({
        role: 'user',
        parts: [{ text: question.trim() }],
      });

      const citations: CodeCitation[] = [];
      const charts: ChartSpec[] = [];
      const tables: TableSpec[] = [];
      const traces: QueryTrace[] = [];
      let followUps: string[] = [];
      let finalAnswer = '';

      const MAX_ROUNDS = 7;
      for (let round = 0; round < MAX_ROUNDS; round++) {
        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents,
          config: {
            systemInstruction,
            tools: [{ functionDeclarations: repoToolDeclarations }],
          },
        });

        const candidateContent = response.candidates?.[0]?.content;
        const functionCalls = response.functionCalls;

        if (!functionCalls || functionCalls.length === 0) {
          finalAnswer = (response.text ?? '').trim();
          break;
        }

        if (candidateContent) {
          contents.push(candidateContent);
        }

        const responseParts: Part[] = [];

        for (const call of functionCalls) {
          const name = call.name ?? '';
          const args = (call.args ?? {}) as Record<string, unknown>;
          let toolResult: unknown;

          if (name === 'search_code') {
            toolResult = searchCodeInRepo(analysis.files, String(args.query ?? ''), {
              isRegex: Boolean(args.isRegex),
              pathFilter: args.pathFilter ? String(args.pathFilter) : undefined,
              limit: typeof args.limit === 'number' ? args.limit : 35,
            });
            traces.push({
              tool: 'search_code',
              args,
              summary: summarizeRepoTrace('search_code', args, toolResult),
            });
          } else if (name === 'read_file_lines') {
            toolResult = readFileLinesInRepo(
              analysis.files,
              String(args.filePath ?? ''),
              typeof args.startLine === 'number' ? args.startLine : 1,
              typeof args.endLine === 'number' ? args.endLine : 120
            );
            traces.push({
              tool: 'read_file_lines',
              args,
              summary: summarizeRepoTrace('read_file_lines', args, toolResult),
            });
          } else if (name === 'get_dependency_graph') {
            const targetPath = args.filePath ? String(args.filePath) : undefined;
            if (targetPath) {
              const file =
                analysis.files.find((f) => f.path === targetPath) ??
                analysis.files.find((f) => f.path.toLowerCase().endsWith(targetPath.toLowerCase()));
              toolResult = file
                ? {
                    filePath: file.path,
                    exports: file.exports,
                    importsInternal: file.imports,
                    importedBy: file.importedBy,
                    externalDeps: file.externalDeps,
                  }
                : { error: `File "${targetPath}" not found.` };
            } else {
              const hubs = [...analysis.files]
                .sort((a, b) => b.importedBy.length - a.importedBy.length)
                .slice(0, 12)
                .map((f) => ({
                  path: f.path,
                  fanIn: f.importedBy.length,
                  fanOut: f.imports.length,
                  importedBy: f.importedBy,
                }));
              toolResult = {
                circularDependencies: analysis.circularDependencies,
                topHubs: hubs,
              };
            }
            traces.push({
              tool: 'get_dependency_graph',
              args,
              summary: summarizeRepoTrace('get_dependency_graph', args, toolResult),
            });
          } else if (name === 'get_complexity_hotspots') {
            const sortBy = String(args.sortBy ?? 'hotspotScore');
            const limit = Math.min(Math.max(typeof args.limit === 'number' ? args.limit : 15, 1), 30);
            const sorted = [...analysis.files].sort((a, b) => {
              if (sortBy === 'cyclomaticComplexity') return b.cyclomaticComplexity - a.cyclomaticComplexity;
              if (sortBy === 'lines') return b.lines - a.lines;
              if (sortBy === 'fanIn') return b.importedBy.length - a.importedBy.length;
              if (sortBy === 'commitCount') return b.commitCount - a.commitCount;
              return b.hotspotScore - a.hotspotScore;
            });
            toolResult = sorted.slice(0, limit).map((f) => ({
              path: f.path,
              language: f.language,
              lines: f.lines,
              codeLines: f.codeLines,
              cyclomaticComplexity: f.cyclomaticComplexity,
              functionCount: f.functionCount,
              fanIn: f.importedBy.length,
              fanOut: f.imports.length,
              commitCount: f.commitCount,
              churnLines: f.churnLines,
              hotspotScore: f.hotspotScore,
            }));
            traces.push({
              tool: 'get_complexity_hotspots',
              args,
              summary: summarizeRepoTrace('get_complexity_hotspots', args, toolResult),
            });
          } else if (name === 'get_commit_history') {
            if (!analysis.hasCommitHistory) {
              toolResult = {
                available: false,
                note: 'No git commit history is available for this uploaded archive.',
              };
            } else {
              const pathFilter = args.filePath ? String(args.filePath) : undefined;
              const limit = Math.min(Math.max(typeof args.limit === 'number' ? args.limit : 15, 1), 30);
              const matchingCommits = pathFilter
                ? analysis.commits.filter((c) =>
                    c.filesChanged.some((fc) => fc.path.includes(pathFilter))
                  )
                : analysis.commits;
              toolResult = {
                available: true,
                totalIndexedCommits: analysis.commits.length,
                commits: matchingCommits.slice(0, limit),
              };
            }
            traces.push({
              tool: 'get_commit_history',
              args,
              summary: summarizeRepoTrace('get_commit_history', args, toolResult),
            });
          } else if (name === 'attach_citation') {
            const rawPath = String(args.filePath ?? '');
            const matchedFile =
              analysis.files.find((f) => f.path === rawPath) ??
              analysis.files.find((f) => f.path.toLowerCase().endsWith(rawPath.toLowerCase()));
            if (matchedFile) {
              const startLine = Math.max(1, Number(args.startLine ?? 1));
              const endLine = Math.min(
                matchedFile.lines,
                Math.max(startLine, Number(args.endLine ?? startLine))
              );
              citations.push({
                id: crypto.randomUUID(),
                filePath: matchedFile.path,
                startLine,
                endLine,
                symbol: args.symbol ? String(args.symbol) : undefined,
                reason: String(args.reason ?? ''),
              });
              toolResult = { attached: true, filePath: matchedFile.path, startLine, endLine };
            } else {
              toolResult = { attached: false, error: `File "${rawPath}" not found.` };
            }
          } else if (name === 'attach_chart') {
            const rawData = Array.isArray(args.data) ? args.data : [];
            const cleanData = rawData
              .map((d: unknown) => {
                const item = d as { label?: unknown; value?: unknown };
                return { label: String(item.label ?? ''), value: Number(item.value ?? 0) };
              })
              .filter((d) => d.label.length > 0 && Number.isFinite(d.value));
            if (cleanData.length > 0) {
              const chartType =
                args.chartType === 'line' || args.chartType === 'donut' ? args.chartType : 'bar';
              charts.push({
                id: crypto.randomUUID(),
                chartType,
                title: String(args.title ?? 'Repository Chart'),
                subtitle: args.subtitle ? String(args.subtitle) : undefined,
                valuePrefix: args.valuePrefix ? String(args.valuePrefix) : undefined,
                valueSuffix: args.valueSuffix ? String(args.valueSuffix) : undefined,
                data: cleanData,
              });
            }
            toolResult = { attached: true, points: cleanData.length };
          } else if (name === 'attach_table') {
            const cols = Array.isArray(args.columns) ? args.columns.map(String) : [];
            const tRows = Array.isArray(args.rows)
              ? args.rows.map((r: unknown) =>
                  Array.isArray(r) ? r.map((v) => (v === null ? null : String(v))) : []
                )
              : [];
            if (cols.length > 0 && tRows.length > 0) {
              tables.push({
                id: crypto.randomUUID(),
                title: String(args.title ?? 'Repository Table'),
                columns: cols,
                rows: tRows,
              });
            }
            toolResult = { attached: true, rows: tRows.length };
          } else if (name === 'suggest_followups') {
            if (Array.isArray(args.questions)) {
              followUps = args.questions.map(String).filter(Boolean).slice(0, 3);
            }
            toolResult = { saved: followUps.length };
          } else {
            toolResult = { error: `Unknown tool: ${name}` };
          }

          responseParts.push({
            functionResponse: {
              id: call.id,
              name,
              response: { result: toolResult },
            },
          });
        }

        contents.push({
          role: 'user',
          parts: responseParts,
        });

        if (round === MAX_ROUNDS - 1 && !finalAnswer) {
          const finalResp = await ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents,
            config: {
              systemInstruction:
                systemInstruction +
                '\nProvide your final concise Markdown architectural answer now using only the verified tool outputs already retrieved.',
            },
          });
          finalAnswer = (finalResp.text ?? '').trim();
        }
      }

      if (!finalAnswer) {
        finalAnswer =
          citations.length > 0 || charts.length > 0 || tables.length > 0
            ? 'Here are the verified findings from the repository.'
            : 'I inspected the repository, but could not produce a summary. Try asking about a specific module or symbol.';
      }

      res.json({
        repoId: activeRepoId,
        answer: finalAnswer,
        citations,
        charts,
        tables,
        traces,
        followUps,
      });
    } catch (err: unknown) {
      console.error('Repo Chat API error:', err);
      const message =
        err instanceof Error ? err.message : 'An unexpected error occurred while analyzing the repository.';
      const status =
        message.includes('403') || message.includes('PERMISSION_DENIED')
          ? 403
          : message.includes('429') || message.includes('RESOURCE_EXHAUSTED')
            ? 429
            : 500;
      res.status(status).json({ error: message });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`CodeAtlas server running on http://0.0.0.0:${PORT}`);
  });
}

createApp();
