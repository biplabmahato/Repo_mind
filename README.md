# CodeAtlas — Chat with Your Codebase & Git History

CodeAtlas is a full-stack codebase intelligence and architectural Q&A workbench built with React, TypeScript, Tailwind CSS, Express, JSZip, and the Gemini API (`@google/genai`). Import any public GitHub repository or `.zip` project archive to inspect module dependency trees, detect circular imports, rank complexity and commit hotspots, browse source lines, and ask architectural questions grounded in exact file paths and line numbers.

## Features

- **Landing Overview & Live Hotspot Preview**: Centered editorial landing page with an interactive preview of commit hotspots, complexity rankings, and module coupling alongside quick GitHub URL and `.zip` upload inputs.
- **GitHub & `.zip` Repository Ingestion**: Fetches public GitHub repository archives and recent commit churn via the GitHub API, or extracts local `.zip` archives in the browser while automatically skipping `node_modules`, `dist`, `.git`, lockfiles, and binaries.
- **Interactive Dependency Tree & Hotspot Matrix**: Visualizes module imports (`fan-out`) and callers (`fan-in`), highlights circular import cycles, charts top complexity/churn hotspots and language composition, and lists indexed git commits.
- **Split Code Explorer & Line Citations**: Browse a directory-grouped file tree, jump across `Imports` and `Used by` links, and click any AI citation (`file.ts:14-38`) to scroll directly to and highlight those exact lines in the Code Viewer.
- **Tool-Verified Gemini Architectural Chat**: Uses Gemini (`gemini-4-hydrogen`) with server-side function calling (`search_code`, `read_file_lines`, `get_dependency_graph`, `get_complexity_hotspots`, `get_commit_history`) before answering, plus inline SVG charts, CSV-exportable tables, and inspectable tool traces.
- **Saved Insights & Dual Theme**: Bookmark architectural findings, charts, and line citations to browser `localStorage` and switch between light and dark modes.
- **Pre-Loaded Sample Repositories**: Includes *Ledger Payments API*, *Realtime CRDT Sync Engine*, and *ML Feature Pipeline*.

## Tech Stack

- **Frontend**: React 19, TypeScript, Tailwind CSS v4, Motion (`motion/react`), Lucide React, JSZip
- **Backend**: Node.js, Express, `@google/genai`
- **Build & Tooling**: Vite 8, `tsx`

## Getting Started

### Prerequisites

- Node.js 22+
- A Gemini API key

### Environment Variables

Copy `.env.example` to `.env` and set your API key:

```env
GEMINI_API_KEY="your_gemini_api_key"
APP_URL="http://localhost:3000"
```

### Installation & Development

```bash
npm install
npm run dev
```

The Express + Vite development server starts on `http://localhost:3000`.

### Production Build & Start

```bash
npm run build
NODE_ENV=production npm start
```

### Type Checking

```bash
npm run lint
```

## Project Structure

```text
├── server.ts                              # Express + Vite server, GitHub ingestion, and Gemini tool-calling API
├── src/
│   ├── App.tsx                            # Application shell, navigation, workspace layout, and state
│   ├── index.css                          # Tailwind CSS v4 config and typography tokens
│   ├── shared/
│   │   ├── repoTypes.ts                   # Shared TypeScript interfaces for repos, commits, and citations
│   │   └── repoAnalyzer.ts                # Static analyzer for complexity, imports, cycles, and line search
│   ├── data/
│   │   └── sampleRepos.ts                 # Built-in multi-file sample repositories and starter prompts
│   ├── utils/
│   │   ├── zipParser.ts                   # JSZip archive extractor with binary/vendor filtering
│   │   └── csvParser.ts                   # CSV table export helper
│   └── components/
│       ├── RepoLandingView.tsx            # Overview landing page and live hotspot preview
│       ├── CodeExplorerPane.tsx           # Directory file tree and line-highlighted Code Viewer
│       ├── DependencyGraphView.tsx        # SVG dependency graph, hotspot matrix, and commit feed
│       ├── RepoChatPanel.tsx              # Architectural chat, clickable citations, and tool traces
│       ├── RepoImportView.tsx             # GitHub URL, .zip upload, and sample repository picker
│       ├── SavedRepoInsightsView.tsx      # LocalStorage-backed bookmarked findings
│       ├── DataChart.tsx                  # Interactive SVG bar, line, and donut charts
│       └── MarkdownRenderer.tsx           # Safe JSX Markdown and table renderer
```

## API Endpoints

- `GET /api/health` — Returns server health and active in-memory repository count.
- `POST /api/repos` — Analyzes uploaded `.zip` or sample source files and returns `{ repoId, analysis }`.
- `POST /api/repos/github` — Fetches a public GitHub repository archive and recent commit history, runs static analysis, and returns `{ repoId, analysis }`.
- `POST /api/repo-chat` — Executes Gemini tool-calling inspection across repository files and returns `{ repoId, answer, citations, charts, tables, traces, followUps }`.
