import type {
  CommitRecord,
  HotspotSummary,
  LanguageStat,
  RepoAnalysis,
  RepoFile,
  RepoFileInput,
} from './repoTypes.ts';

const IGNORED_PATH_SEGMENTS = [
  'node_modules/',
  '.git/',
  'dist/',
  'build/',
  '.next/',
  'coverage/',
  '__pycache__/',
  '.venv/',
  'venv/',
  'target/',
  'vendor/',
];

const IGNORED_FILENAMES = new Set([
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'bun.lockb',
  'Cargo.lock',
  'poetry.lock',
]);

const ALLOWED_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.py',
  '.go',
  '.rs',
  '.java',
  '.kt',
  '.rb',
  '.php',
  '.cs',
  '.cpp',
  '.c',
  '.h',
  '.css',
  '.scss',
  '.html',
  '.sql',
  '.json',
  '.yaml',
  '.yml',
  '.toml',
  '.md',
]);

export function shouldIncludeRepoPath(rawPath: string): boolean {
  const normalized = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.endsWith('/')) return false;
  for (const seg of IGNORED_PATH_SEGMENTS) {
    if (normalized.includes(seg)) return false;
  }
  const baseName = normalized.split('/').pop() ?? '';
  if (IGNORED_FILENAMES.has(baseName)) return false;
  if (baseName.endsWith('.min.js') || baseName.endsWith('.min.css')) return false;

  const dotIdx = baseName.lastIndexOf('.');
  if (dotIdx === -1) {
    return ['Dockerfile', 'Makefile', 'Procfile'].includes(baseName);
  }
  const ext = baseName.slice(dotIdx).toLowerCase();
  return ALLOWED_EXTENSIONS.has(ext);
}

export function detectLanguage(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.tsx')) return 'TSX';
  if (lower.endsWith('.ts')) return 'TypeScript';
  if (lower.endsWith('.jsx')) return 'JSX';
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs')) return 'JavaScript';
  if (lower.endsWith('.py')) return 'Python';
  if (lower.endsWith('.go')) return 'Go';
  if (lower.endsWith('.rs')) return 'Rust';
  if (lower.endsWith('.java')) return 'Java';
  if (lower.endsWith('.kt')) return 'Kotlin';
  if (lower.endsWith('.css') || lower.endsWith('.scss')) return 'CSS';
  if (lower.endsWith('.html')) return 'HTML';
  if (lower.endsWith('.sql')) return 'SQL';
  if (lower.endsWith('.json')) return 'JSON';
  if (lower.endsWith('.yaml') || lower.endsWith('.yml')) return 'YAML';
  if (lower.endsWith('.md')) return 'Markdown';
  return 'Text';
}

function computeComplexityAndFunctions(content: string, language: string) {
  const rawLines = content.split(/\r?\n/);
  let codeLines = 0;
  for (const line of rawLines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('//') || trimmed.startsWith('#') || trimmed.startsWith('*') || trimmed.startsWith('/*')) {
      continue;
    }
    codeLines++;
  }

  if (['JSON', 'Markdown', 'YAML', 'CSS', 'HTML', 'Text'].includes(language)) {
    return {
      lines: rawLines.length,
      codeLines,
      cyclomaticComplexity: 1,
      functionCount: 0,
    };
  }

  // Deterministic branch counter across TS/JS/Python/Go/Rust/Java
  const branchMatches = content.match(
    /\b(if|else\s+if|elif|for|while|case|catch|except|switch)\b|\?\s*[^:\n]+\s*:|&&|\|\|/g
  );
  const cyclomaticComplexity = 1 + (branchMatches ? branchMatches.length : 0);

  const fnMatches = content.match(
    /\b(function\s+\w+|async\s+function\s+\w+|def\s+\w+|func\s+\w+|fn\s+\w+)\b|=>\s*\{/g
  );
  const functionCount = fnMatches ? fnMatches.length : 0;

  return {
    lines: rawLines.length,
    codeLines,
    cyclomaticComplexity,
    functionCount,
  };
}

function extractExports(content: string): string[] {
  const found = new Set<string>();
  const exportRegex =
    /export\s+(?:default\s+)?(?:async\s+)?(?:function|class|const|let|interface|type|enum)\s+([A-Za-z0-9_$]+)/g;
  let match: RegExpExecArray | null;
  while ((match = exportRegex.exec(content)) !== null) {
    found.add(match[1]);
  }
  const pyDefRegex = /^def\s+([A-Za-z0-9_]+)/gm;
  while ((match = pyDefRegex.exec(content)) !== null) {
    if (!match[1].startsWith('_')) found.add(match[1]);
  }
  return Array.from(found).slice(0, 20);
}

function resolveImportTarget(
  fromPath: string,
  specifier: string,
  allPathsSet: Set<string>
): string | null {
  if (!specifier.startsWith('.') && !specifier.startsWith('@/') && !specifier.startsWith('src/')) {
    return null;
  }

  let baseDirParts = fromPath.split('/').slice(0, -1);
  let targetSpec = specifier;

  if (specifier.startsWith('@/')) {
    baseDirParts = [];
    targetSpec = specifier.slice(2);
  } else if (specifier.startsWith('src/')) {
    baseDirParts = [];
    targetSpec = specifier;
  }

  const parts = [...baseDirParts];
  for (const seg of targetSpec.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      parts.pop();
    } else {
      parts.push(seg);
    }
  }

  const joined = parts.join('/');
  const candidates = [
    joined,
    `${joined}.ts`,
    `${joined}.tsx`,
    `${joined}.js`,
    `${joined}.jsx`,
    `${joined}.py`,
    `${joined}.go`,
    `${joined}/index.ts`,
    `${joined}/index.tsx`,
    `${joined}/index.js`,
  ];

  // Also try replacing .js extension with .ts/.tsx (ESM TS style)
  if (joined.endsWith('.js')) {
    const stem = joined.slice(0, -3);
    candidates.push(`${stem}.ts`, `${stem}.tsx`);
  }

  for (const c of candidates) {
    if (allPathsSet.has(c)) return c;
  }
  return null;
}

function extractImports(
  fromPath: string,
  content: string,
  allPathsSet: Set<string>
): { internal: string[]; external: string[] } {
  const internal = new Set<string>();
  const external = new Set<string>();

  const specifiers: string[] = [];
  const esmRegex = /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g;
  const reqRegex = /require\(\s*['"]([^'"]+)['"]\s*\)/g;
  const dynRegex = /import\(\s*['"]([^'"]+)['"]\s*\)/g;

  let m: RegExpExecArray | null;
  while ((m = esmRegex.exec(content)) !== null) specifiers.push(m[1]);
  while ((m = reqRegex.exec(content)) !== null) specifiers.push(m[1]);
  while ((m = dynRegex.exec(content)) !== null) specifiers.push(m[1]);

  // Python relative/local imports
  const pyFromRegex = /^\s*from\s+(\.[A-Za-z0-9_.]*|[A-Za-z0-9_.]+)\s+import\s+/gm;
  while ((m = pyFromRegex.exec(content)) !== null) {
    const mod = m[1];
    if (mod.startsWith('.')) {
      const dots = mod.match(/^\.+/)?.[0].length ?? 1;
      const rest = mod.slice(dots).replace(/\./g, '/');
      const prefix = '../'.repeat(Math.max(0, dots - 1)) || './';
      specifiers.push(`${prefix}${rest}`);
    } else {
      specifiers.push(mod.split('.')[0]);
    }
  }

  for (const spec of specifiers) {
    const resolved = resolveImportTarget(fromPath, spec, allPathsSet);
    if (resolved && resolved !== fromPath) {
      internal.add(resolved);
    } else if (!spec.startsWith('.') && !spec.startsWith('@/') && !spec.startsWith('src/')) {
      const pkg = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0];
      if (pkg) external.add(pkg);
    }
  }

  return {
    internal: Array.from(internal),
    external: Array.from(external),
  };
}

function findCircularDependencies(files: RepoFile[]): string[][] {
  const adj = new Map<string, string[]>();
  for (const f of files) adj.set(f.path, f.imports);

  const visited = new Set<string>();
  const stack = new Set<string>();
  const pathStack: string[] = [];
  const cycles: string[][] = [];
  const seenKeys = new Set<string>();

  function dfs(node: string) {
    visited.add(node);
    stack.add(node);
    pathStack.push(node);

    for (const next of adj.get(node) ?? []) {
      if (!visited.has(next)) {
        dfs(next);
      } else if (stack.has(next)) {
        const idx = pathStack.indexOf(next);
        if (idx !== -1) {
          const cycle = [...pathStack.slice(idx), next];
          const canonical = [...cycle.slice(0, -1)].sort().join('->');
          if (!seenKeys.has(canonical)) {
            seenKeys.add(canonical);
            cycles.push(cycle);
          }
        }
      }
    }

    pathStack.pop();
    stack.delete(node);
  }

  for (const f of files) {
    if (!visited.has(f.path)) dfs(f.path);
  }

  return cycles.slice(0, 12);
}

export function analyzeRepository(params: {
  name: string;
  sourceType: 'github' | 'zip' | 'sample';
  sourceUrl?: string;
  defaultBranch?: string;
  rawFiles: RepoFileInput[];
  commits?: CommitRecord[];
}): RepoAnalysis {
  const cleanedFiles = params.rawFiles
    .map((f) => ({
      path: f.path.replace(/\\/g, '/').replace(/^\/+/, ''),
      content: f.content,
    }))
    .filter((f) => shouldIncludeRepoPath(f.path));

  const allPathsSet = new Set(cleanedFiles.map((f) => f.path));
  const commits = params.commits ?? [];
  const hasCommitHistory = commits.length > 0;

  // Map commit touches and churn per file
  const commitCounts = new Map<string, number>();
  const churnMap = new Map<string, number>();

  for (const c of commits) {
    for (const ch of c.filesChanged) {
      const p = ch.path.replace(/\\/g, '/').replace(/^\/+/, '');
      commitCounts.set(p, (commitCounts.get(p) ?? 0) + 1);
      churnMap.set(p, (churnMap.get(p) ?? 0) + ch.additions + ch.deletions);
    }
  }

  const importedByMap = new Map<string, Set<string>>();
  for (const p of allPathsSet) importedByMap.set(p, new Set());

  const initialFiles: RepoFile[] = cleanedFiles.map((f) => {
    const language = detectLanguage(f.path);
    const metrics = computeComplexityAndFunctions(f.content, language);
    const exports = extractExports(f.content);
    const { internal, external } = extractImports(f.path, f.content, allPathsSet);

    for (const target of internal) {
      importedByMap.get(target)?.add(f.path);
    }

    return {
      path: f.path,
      content: f.content,
      language,
      lines: metrics.lines,
      codeLines: metrics.codeLines,
      cyclomaticComplexity: metrics.cyclomaticComplexity,
      functionCount: metrics.functionCount,
      exports,
      imports: internal,
      externalDeps: external,
      importedBy: [],
      commitCount: commitCounts.get(f.path) ?? 0,
      churnLines: churnMap.get(f.path) ?? 0,
      hotspotScore: 0,
    };
  });

  // Attach fan-in and compute hotspot score
  const files: RepoFile[] = initialFiles.map((f) => {
    const importedBy = Array.from(importedByMap.get(f.path) ?? []);
    const couplingWeight = importedBy.length * 4 + f.imports.length * 1.5;
    const churnWeight = hasCommitHistory ? f.commitCount * 6 + f.churnLines * 0.08 : 0;
    const complexityWeight = f.cyclomaticComplexity * 2.2 + f.codeLines * 0.05;
    const hotspotScore = Number((complexityWeight + couplingWeight + churnWeight).toFixed(1));

    return {
      ...f,
      importedBy,
      hotspotScore,
    };
  });

  files.sort((a, b) => a.path.localeCompare(b.path));

  const langMap = new Map<string, { files: number; lines: number }>();
  let totalLines = 0;
  let totalCodeLines = 0;
  let totalComplexity = 0;

  for (const f of files) {
    totalLines += f.lines;
    totalCodeLines += f.codeLines;
    totalComplexity += f.cyclomaticComplexity;
    const curr = langMap.get(f.language) ?? { files: 0, lines: 0 };
    curr.files += 1;
    curr.lines += f.lines;
    langMap.set(f.language, curr);
  }

  const languageBreakdown: LanguageStat[] = Array.from(langMap.entries())
    .map(([language, stats]) => ({ language, files: stats.files, lines: stats.lines }))
    .sort((a, b) => b.lines - a.lines);

  const topHotspots: HotspotSummary[] = [...files]
    .sort((a, b) => b.hotspotScore - a.hotspotScore)
    .slice(0, 25)
    .map((f) => ({
      path: f.path,
      language: f.language,
      lines: f.lines,
      cyclomaticComplexity: f.cyclomaticComplexity,
      fanIn: f.importedBy.length,
      fanOut: f.imports.length,
      commitCount: f.commitCount,
      churnLines: f.churnLines,
      hotspotScore: f.hotspotScore,
    }));

  const circularDependencies = findCircularDependencies(files);

  return {
    name: params.name,
    sourceType: params.sourceType,
    sourceUrl: params.sourceUrl,
    defaultBranch: params.defaultBranch,
    hasCommitHistory,
    totalFiles: files.length,
    totalLines,
    totalCodeLines,
    avgComplexity: files.length > 0 ? Number((totalComplexity / files.length).toFixed(1)) : 0,
    circularDependencies,
    languageBreakdown,
    files,
    commits,
    topHotspots,
  };
}

export function searchCodeInRepo(
  files: RepoFile[],
  query: string,
  options?: { isRegex?: boolean; pathFilter?: string; limit?: number }
) {
  const limit = Math.min(Math.max(options?.limit ?? 35, 1), 80);
  const pathFilter = options?.pathFilter?.trim().toLowerCase();

  let matcher: (line: string) => boolean;
  if (options?.isRegex) {
    const re = new RegExp(query, 'i');
    matcher = (line) => re.test(line);
  } else {
    const q = query.toLowerCase();
    matcher = (line) => line.toLowerCase().includes(q);
  }

  const matches: { filePath: string; lineNumber: number; text: string }[] = [];

  for (const f of files) {
    if (pathFilter && !f.path.toLowerCase().includes(pathFilter)) continue;
    const lines = f.content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (matcher(lines[i])) {
        matches.push({
          filePath: f.path,
          lineNumber: i + 1,
          text: lines[i].trim().slice(0, 180),
        });
        if (matches.length >= limit) {
          return { totalReturned: matches.length, truncated: true, matches };
        }
      }
    }
  }

  return { totalReturned: matches.length, truncated: false, matches };
}

export function readFileLinesInRepo(
  files: RepoFile[],
  filePath: string,
  startLine = 1,
  endLine = 120
) {
  const file =
    files.find((f) => f.path === filePath) ??
    files.find((f) => f.path.toLowerCase().endsWith(filePath.toLowerCase()));

  if (!file) {
    return { error: `File "${filePath}" was not found in the repository.` };
  }

  const allLines = file.content.split(/\r?\n/);
  const start = Math.max(1, startLine);
  const end = Math.min(allLines.length, Math.max(start, Math.min(endLine, start + 180)));

  const numberedLines = allLines.slice(start - 1, end).map((line, idx) => ({
    line: start + idx,
    text: line,
  }));

  return {
    filePath: file.path,
    language: file.language,
    totalLines: allLines.length,
    startLine: start,
    endLine: end,
    lines: numberedLines,
  };
}
