import { useMemo, useState } from 'react';
import { AlertTriangle, GitCommit, ExternalLink } from 'lucide-react';
import type { RepoAnalysis } from '../shared/repoTypes.ts';
import { DataChart } from './DataChart.tsx';

interface DependencyGraphViewProps {
  analysis: RepoAnalysis;
  onInspectFileInCode: (path: string) => void;
  onAskAboutHotspot: (question: string) => void;
}

type SortKey = 'hotspotScore' | 'cyclomaticComplexity' | 'lines' | 'fanIn' | 'commitCount';

export function DependencyGraphView({
  analysis,
  onInspectFileInCode,
  onAskAboutHotspot,
}: DependencyGraphViewProps) {
  const [selectedNode, setSelectedNode] = useState<string | null>(
    analysis.topHotspots[0]?.path ?? null
  );
  const [sortBy, setSortBy] = useState<SortKey>('hotspotScore');

  // Select up to 18 most connected/complex files for clear SVG dependency visualization
  const graphNodes = useMemo(() => {
    const ranked = [...analysis.files]
      .sort(
        (a, b) =>
          b.importedBy.length + b.imports.length + b.hotspotScore * 0.1 -
          (a.importedBy.length + a.imports.length + a.hotspotScore * 0.1)
      )
      .slice(0, 18);

    const col0: typeof ranked = []; // Entrypoints / high fan-out, low fan-in
    const col1: typeof ranked = []; // Mid-tier services
    const col2: typeof ranked = []; // Core utilities / high fan-in leaves

    for (const f of ranked) {
      if (f.importedBy.length === 0 && f.imports.length > 0) {
        col0.push(f);
      } else if (f.imports.length === 0 || f.importedBy.length >= 2) {
        col2.push(f);
      } else {
        col1.push(f);
      }
    }

    // Balance if any column is empty
    const columns = [col0, col1, col2];
    const width = 820;
    const colX = [120, 410, 700];
    const maxRows = Math.max(col0.length, col1.length, col2.length, 1);
    const height = Math.max(300, maxRows * 58 + 50);

    const positioned: {
      path: string;
      shortName: string;
      x: number;
      y: number;
      fanIn: number;
      fanOut: number;
      cc: number;
      imports: string[];
      importedBy: string[];
    }[] = [];

    columns.forEach((colFiles, cIdx) => {
      const stepY = height / (colFiles.length + 1);
      colFiles.forEach((f, rIdx) => {
        positioned.push({
          path: f.path,
          shortName: f.path.split('/').pop() ?? f.path,
          x: colX[cIdx],
          y: stepY * (rIdx + 1),
          fanIn: f.importedBy.length,
          fanOut: f.imports.length,
          cc: f.cyclomaticComplexity,
          imports: f.imports,
          importedBy: f.importedBy,
        });
      });
    });

    const nodeMap = new Map(positioned.map((n) => [n.path, n]));
    const edges: { from: string; to: string; x1: number; y1: number; x2: number; y2: number }[] = [];

    for (const node of positioned) {
      for (const target of node.imports) {
        const targetNode = nodeMap.get(target);
        if (targetNode) {
          edges.push({
            from: node.path,
            to: targetNode.path,
            x1: node.x,
            y1: node.y,
            x2: targetNode.x,
            y2: targetNode.y,
          });
        }
      }
    }

    return { width, height, nodes: positioned, edges, nodeMap };
  }, [analysis.files]);

  const sortedFiles = useMemo(() => {
    return [...analysis.files].sort((a, b) => {
      if (sortBy === 'cyclomaticComplexity') return b.cyclomaticComplexity - a.cyclomaticComplexity;
      if (sortBy === 'lines') return b.lines - a.lines;
      if (sortBy === 'fanIn') return b.importedBy.length - a.importedBy.length;
      if (sortBy === 'commitCount') return b.commitCount - a.commitCount;
      return b.hotspotScore - a.hotspotScore;
    });
  }, [analysis.files, sortBy]);

  const hotspotChartSpec = useMemo(
    () => ({
      id: 'hotspot-chart',
      chartType: 'bar' as const,
      title: analysis.hasCommitHistory
        ? 'Top 10 Code & Commit Hotspots'
        : 'Top 10 Complexity & Coupling Hotspots',
      subtitle: 'Weighted score combining cyclomatic complexity, coupling, and commit churn',
      data: analysis.topHotspots.slice(0, 10).map((h) => ({
        label: h.path.split('/').pop() ?? h.path,
        value: h.hotspotScore,
      })),
    }),
    [analysis]
  );

  const langChartSpec = useMemo(
    () => ({
      id: 'lang-chart',
      chartType: 'donut' as const,
      title: 'Codebase Language Composition',
      subtitle: 'Total lines per language',
      data: analysis.languageBreakdown.slice(0, 6).map((l) => ({
        label: l.language,
        value: l.lines,
      })),
    }),
    [analysis.languageBreakdown]
  );

  const selectedNodeObj = selectedNode ? graphNodes.nodeMap.get(selectedNode) : null;

  return (
    <div className="h-full overflow-y-auto bg-slate-50/50 p-6 dark:bg-slate-950">
      <div className="mx-auto max-w-6xl space-y-6">
        {/* Top Metrics Strip */}
        <div className="grid grid-cols-2 divide-x divide-slate-200 rounded-lg border border-slate-200 bg-white sm:grid-cols-4 dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
          <div className="p-4">
            <div className="text-xs text-slate-500 dark:text-slate-400">Indexed source files</div>
            <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
              {analysis.totalFiles.toLocaleString()}
            </div>
          </div>
          <div className="p-4">
            <div className="text-xs text-slate-500 dark:text-slate-400">Total code lines</div>
            <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
              {analysis.totalCodeLines.toLocaleString()}
            </div>
          </div>
          <div className="p-4">
            <div className="text-xs text-slate-500 dark:text-slate-400">Avg cyclomatic complexity</div>
            <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
              {analysis.avgComplexity}
            </div>
          </div>
          <div className="p-4">
            <div className="text-xs text-slate-500 dark:text-slate-400">Circular dependency cycles</div>
            <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
              {analysis.circularDependencies.length}
            </div>
          </div>
        </div>

        {/* Circular Dependency Warning if present */}
        {analysis.circularDependencies.length > 0 && (
          <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-4 dark:border-amber-900/50 dark:bg-amber-950/30">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-800 dark:text-amber-300">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              Circular import cycles detected ({analysis.circularDependencies.length})
            </div>
            <div className="mt-2 space-y-1 font-mono text-[11px] text-amber-900 dark:text-amber-200">
              {analysis.circularDependencies.map((cycle, idx) => (
                <div key={idx}>{cycle.join(' → ')}</div>
              ))}
            </div>
          </div>
        )}

        {/* Interactive SVG Dependency Graph */}
        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Module Dependency Tree
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Click any module node to highlight its direct imports (blue) and callers (emerald).
              </p>
            </div>
            {selectedNodeObj && (
              <div className="flex items-center gap-3 text-xs">
                <span className="font-mono font-medium text-slate-700 dark:text-slate-300">
                  {selectedNodeObj.path}
                </span>
                <button
                  type="button"
                  onClick={() => onInspectFileInCode(selectedNodeObj.path)}
                  className="inline-flex items-center gap-1 whitespace-nowrap rounded border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-blue-600 hover:bg-slate-50 dark:border-slate-700 dark:text-blue-400 dark:hover:bg-slate-800"
                >
                  Open in Code Viewer
                  <ExternalLink className="h-3 w-3" />
                </button>
              </div>
            )}
          </div>

          <div className="overflow-x-auto rounded-lg border border-slate-100 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-950">
            <svg
              viewBox={`0 0 ${graphNodes.width} ${graphNodes.height}`}
              className="h-auto w-full min-w-[680px] select-none"
            >
              <defs>
                <marker
                  id="arrow-muted"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="5"
                  markerHeight="5"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#94A3B8" />
                </marker>
                <marker
                  id="arrow-blue"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="5"
                  markerHeight="5"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#2563EB" />
                </marker>
                <marker
                  id="arrow-emerald"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="5"
                  markerHeight="5"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#059669" />
                </marker>
              </defs>

              {/* Edges */}
              {graphNodes.edges.map((e, idx) => {
                const isOutgoing = selectedNode === e.from;
                const isIncoming = selectedNode === e.to;
                const dimmed = selectedNode !== null && !isOutgoing && !isIncoming;

                const midX = (e.x1 + e.x2) / 2;
                const pathD = `M ${e.x1} ${e.y1} C ${midX} ${e.y1}, ${midX} ${e.y2}, ${e.x2} ${e.y2}`;

                return (
                  <path
                    key={idx}
                    d={pathD}
                    fill="none"
                    stroke={isOutgoing ? '#2563EB' : isIncoming ? '#059669' : '#94A3B8'}
                    strokeWidth={isOutgoing || isIncoming ? 2 : 1}
                    strokeOpacity={dimmed ? 0.14 : isOutgoing || isIncoming ? 0.95 : 0.45}
                    markerEnd={
                      isOutgoing
                        ? 'url(#arrow-blue)'
                        : isIncoming
                          ? 'url(#arrow-emerald)'
                          : 'url(#arrow-muted)'
                    }
                  />
                );
              })}

              {/* Nodes */}
              {graphNodes.nodes.map((node) => {
                const isSelected = selectedNode === node.path;
                const isRelated =
                  selectedNodeObj !== null &&
                  selectedNodeObj !== undefined &&
                  (selectedNodeObj.imports.includes(node.path) ||
                    selectedNodeObj.importedBy.includes(node.path));
                const dimmed = selectedNode !== null && !isSelected && !isRelated;

                return (
                  <g
                    key={node.path}
                    transform={`translate(${node.x}, ${node.y})`}
                    onClick={() => setSelectedNode(node.path)}
                    className="cursor-pointer"
                    opacity={dimmed ? 0.32 : 1}
                  >
                    <rect
                      x={-76}
                      y={-18}
                      width={152}
                      height={36}
                      rx={6}
                      fill={isSelected ? '#1E40AF' : '#FFFFFF'}
                      stroke={isSelected ? '#2563EB' : '#CBD5E1'}
                      strokeWidth={isSelected ? 2 : 1}
                      className={isSelected ? '' : 'dark:fill-slate-900 dark:stroke-slate-700'}
                    />
                    <text
                      x={0}
                      y={-2}
                      textAnchor="middle"
                      className={`font-mono text-[11px] font-semibold ${
                        isSelected ? 'fill-white' : 'fill-slate-800 dark:fill-slate-100'
                      }`}
                    >
                      {node.shortName.length > 20 ? `${node.shortName.slice(0, 18)}…` : node.shortName}
                    </text>
                    <text
                      x={0}
                      y={11}
                      textAnchor="middle"
                      className={`font-mono text-[9px] tabular-nums ${
                        isSelected ? 'fill-blue-100' : 'fill-slate-400 dark:fill-slate-500'
                      }`}
                    >
                      in:{node.fanIn} · out:{node.fanOut} · CC:{node.cc}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        </div>

        {/* Charts Row */}
        <div className="grid gap-6 lg:grid-cols-2">
          <DataChart chart={hotspotChartSpec} />
          <DataChart chart={langChartSpec} />
        </div>

        {/* File Complexity & Hotspot Matrix */}
        <div className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                File Complexity &amp; Coupling Matrix
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Ranked across all {analysis.totalFiles} indexed files
              </p>
            </div>
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
              {(
                [
                  { id: 'hotspotScore', label: 'Hotspot' },
                  { id: 'cyclomaticComplexity', label: 'Complexity' },
                  { id: 'lines', label: 'Lines' },
                  { id: 'fanIn', label: 'Fan-in' },
                  ...(analysis.hasCommitHistory ? [{ id: 'commitCount', label: 'Commits' }] : []),
                ] as { id: SortKey; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSortBy(tab.id)}
                  className={`whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    sortBy === tab.id
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="max-h-96 overflow-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="sticky top-0 bg-slate-50 text-slate-600 dark:bg-slate-950 dark:text-slate-400">
                <tr>
                  <th className="border-b border-slate-200 px-4 py-2.5 font-semibold dark:border-slate-800">
                    File path
                  </th>
                  <th className="border-b border-slate-200 px-3 py-2.5 font-semibold dark:border-slate-800">
                    Lang
                  </th>
                  <th className="border-b border-slate-200 px-3 py-2.5 text-right font-semibold dark:border-slate-800">
                    Lines
                  </th>
                  <th className="border-b border-slate-200 px-3 py-2.5 text-right font-semibold dark:border-slate-800">
                    CC
                  </th>
                  <th className="border-b border-slate-200 px-3 py-2.5 text-right font-semibold dark:border-slate-800">
                    Fan-in
                  </th>
                  {analysis.hasCommitHistory && (
                    <th className="border-b border-slate-200 px-3 py-2.5 text-right font-semibold dark:border-slate-800">
                      Commits
                    </th>
                  )}
                  <th className="border-b border-slate-200 px-3 py-2.5 text-right font-semibold dark:border-slate-800">
                    Hotspot
                  </th>
                  <th className="border-b border-slate-200 px-4 py-2.5 text-right font-semibold dark:border-slate-800">
                    Action
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {sortedFiles.slice(0, 40).map((f) => (
                  <tr key={f.path} className="h-9 hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-1.5 font-mono text-[12px] text-slate-900 dark:text-slate-100">
                      <button
                        type="button"
                        onClick={() => onInspectFileInCode(f.path)}
                        className="text-left hover:text-blue-600 hover:underline dark:hover:text-blue-400"
                      >
                        {f.path}
                      </button>
                    </td>
                    <td className="px-3 py-1.5 text-slate-500 dark:text-slate-400">{f.language}</td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {f.lines}
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {f.cyclomaticComplexity}
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {f.importedBy.length}
                    </td>
                    {analysis.hasCommitHistory && (
                      <td className="px-3 py-1.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {f.commitCount}
                      </td>
                    )}
                    <td className="px-3 py-1.5 text-right font-mono font-semibold tabular-nums text-blue-600 dark:text-blue-400">
                      {f.hotspotScore}
                    </td>
                    <td className="px-4 py-1.5 text-right">
                      <button
                        type="button"
                        onClick={() =>
                          onAskAboutHotspot(
                            `Audit ${f.path} (complexity ${f.cyclomaticComplexity}, ${f.importedBy.length} callers) and suggest how to reduce coupling.`
                          )
                        }
                        className="whitespace-nowrap rounded border border-slate-200 px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:border-blue-600 hover:text-blue-600 dark:border-slate-700 dark:text-slate-300"
                      >
                        Audit file
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Commit History Feed (when available) */}
        {analysis.hasCommitHistory && analysis.commits.length > 0 && (
          <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-3 flex items-center gap-2">
              <GitCommit className="h-4 w-4 text-slate-500" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Indexed Commit History ({analysis.commits.length})
              </h3>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {analysis.commits.slice(0, 12).map((c) => (
                <div key={c.sha} className="flex flex-wrap items-start justify-between gap-3 py-2.5 text-xs">
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-medium text-slate-900 dark:text-slate-100">{c.message}</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="font-mono">{c.sha}</span>
                      <span aria-hidden="true"> · </span>
                      <span>{c.author}</span>
                      <span aria-hidden="true"> · </span>
                      <span className="tabular-nums">
                        {new Date(c.date).toLocaleDateString(undefined, {
                          month: 'short',
                          day: 'numeric',
                          year: 'numeric',
                        })}
                      </span>
                    </div>
                  </div>
                  <div className="shrink-0 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                    {c.filesChanged.length} {c.filesChanged.length === 1 ? 'file' : 'files'}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
