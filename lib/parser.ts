import { ParsedPlan, ColumnDef, Phase, Task } from "./planTypes";

/**
 * Very heuristic Markdown parser tailored for structured project plans like the DealAde example.
 * It:
 * - Detects title (H1)
 * - Detects phases (H2 / H3 starting with "Phase")
 * - Detects service/section headings (H3)
 * - Parses tables for:
 *   - Column definitions (header contains "Column Name")
 *   - Tasks (header contains "Task")
 */
export function parseMarkdownToPlan(md: string): ParsedPlan {
  const lines = md.split(/\r?\n/);

  let title: string | undefined;
  const meta: { [key: string]: string | undefined } = {};
  const columns: ColumnDef[] = [];
  const phasesMap: Map<string, Phase> = new Map();
  const allTasks: Task[] = [];

  let currentPhaseName: string | undefined;
  let currentSectionName: string | undefined;

  // Simple helper to get or create a phase
  const getPhase = (name: string): Phase => {
    let ph = phasesMap.get(name);
    if (!ph) {
      ph = { name, tasks: [] };
      phasesMap.set(name, ph);
    }
    return ph;
  };

  // Pass 1: basic structure, tables
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    // H1 title
    if (line.startsWith("# ") && !title) {
      title = line.replace(/^#\s+/, "").trim();
      i++;
      continue;
    }

    // H2
    if (line.startsWith("## ")) {
      const h2 = line.replace(/^##\s+/, "").trim();
      if (/^Phase\s+/i.test(h2)) {
        currentPhaseName = h2;
        getPhase(h2);
      } else {
        // Might be meta-ish section like "Project Structure" or "RBAC Implementation Tasks"
        currentSectionName = h2;
      }
      i++;
      continue;
    }

    // H3
    if (line.startsWith("### ")) {
      const h3 = line.replace(/^###\s+/, "").trim();
      if (/^Phase\s+/i.test(h3)) {
        currentPhaseName = h3;
        getPhase(h3);
      } else {
        currentSectionName = h3;
      }
      i++;
      continue;
    }

    // Meta-like bold lines near top: **Project:** Foo
    if (/^\*\*.+?:\*\*/.test(line.trim())) {
      const m = line.trim().match(/^\*\*(.+?):\*\*\s*(.+)$/);
      if (m) {
        const key = m[1].trim();
        const value = m[2].trim();
        if (/project/i.test(key)) meta.project = value;
        else if (/status/i.test(key)) meta.status = value;
        else if (/last updated/i.test(key)) meta.lastUpdated = value;
        else if (/target stack/i.test(key)) meta.targetStack = value;
        else meta[key] = value;
      }
      i++;
      continue;
    }

    // Tables: header line starts with '|' and next line has --- style
    if (line.trim().startsWith("|") && i + 1 < lines.length && /^\s*\|\s*-/.test(lines[i + 1])) {
      const tableStart = i;
      let j = i + 2;
      while (j < lines.length && lines[j].trim().startsWith("|")) {
        j++;
      }
      const tableLines = lines.slice(tableStart, j);
      processTable(tableLines, currentPhaseName, currentSectionName, columns, phasesMap, allTasks);
      i = j;
      continue;
    }

    i++;
  }

  // After collecting tasks, perform fuzzy dependency inference
  inferDependencies(allTasks);

  // Build phases array preserving insertion order
  const phases: Phase[] = Array.from(phasesMap.values());

  return {
    title,
    meta,
    columns,
    phases,
    allTasks
  };
}

type RawTable = string[][];

function parseTableLines(tableLines: string[]): RawTable {
  // Remove leading/trailing '|' and split on '|'
  const rows: RawTable = [];
  for (const raw of tableLines) {
    const trimmed = raw.trim();
    if (!trimmed.startsWith("|")) continue;
    const inner = trimmed.replace(/^\|/, "").replace(/\|$/, "");
    const cells = inner.split("|").map((c) => c.trim());
    rows.push(cells);
  }
  return rows;
}

function processTable(
  tableLines: string[],
  currentPhaseName: string | undefined,
  currentSectionName: string | undefined,
  columns: ColumnDef[],
  phasesMap: Map<string, Phase>,
  allTasks: Task[]
) {
  const rows = parseTableLines(tableLines);
  if (rows.length < 2) return;
  const header = rows[0].map((h) => h.toLowerCase());

  const isColumnsTable = header.includes("column name") && header.includes("type");
  const isTasksTable = header.includes("task") && header.includes("status");

  if (isColumnsTable) {
    for (let idx = 1; idx < rows.length; idx++) {
      const row = rows[idx];
      if (row.length < 2) continue;
      columns.push({
        name: row[0],
        type: row[1],
        description: row[2] || ""
      });
    }
    return;
  }

  if (isTasksTable) {
    // Identify column indices we care about
    const idxTask = header.findIndex((h) => h === "task" || h === "task name");
    const idxStatus = header.findIndex((h) => h === "status");
    const idxPriority = header.findIndex((h) => h === "priority");
    const idxService = header.findIndex((h) => h === "service");
    const idxTags = header.findIndex((h) => h === "tags");
    const idxDeps = header.findIndex((h) => h.startsWith("dependencies"));

    for (let r = 1; r < rows.length; r++) {
      const row = rows[r];
      const name = idxTask >= 0 ? (row[idxTask] || "").trim() : "";
      if (!name) continue;

      const rawStatus = idxStatus >= 0 ? (row[idxStatus] || "").trim() : undefined;
      const rawPriority = idxPriority >= 0 ? (row[idxPriority] || "").trim() : undefined;
      const service = idxService >= 0 ? (row[idxService] || "").trim() : undefined;
      const tagsStr = idxTags >= 0 ? (row[idxTags] || "").trim() : undefined;
      const depsStr = idxDeps >= 0 ? (row[idxDeps] || "").trim() : undefined;

      const normalizedStatus = normalizeStatus(rawStatus);
      const normalizedPriority = normalizePriority(rawPriority);
      const tags = tagsStr ? tagsStr.split(/[,;]/).map((t) => t.trim()).filter(Boolean) : [];

      const phaseName = currentPhaseName || inferPhaseFromSection(currentSectionName) || "Unassigned";

      // Ensure phase exists
      let phase = phasesMap.get(phaseName);
      if (!phase) {
        phase = { name: phaseName, tasks: [] };
        phasesMap.set(phaseName, phase);
      }

      const taskId = `${phaseName}::${name}`;

      const task: Task = {
        id: taskId,
        name,
        phase: phaseName,
        section: currentSectionName,
        rawStatus,
        normalizedStatus,
        rawPriority,
        normalizedPriority,
        service,
        tags,
        dependenciesRaw: depsStr,
        inferredDependencies: []
      };

      phase.tasks.push(task);
      allTasks.push(task);
    }
  }
}

function normalizeStatus(raw?: string): string | undefined {
  if (!raw) return undefined;
  const s = raw.trim();

  if (s.includes("\ud83d\udd34") || s.includes("🔴")) return "Not Started";
  if (s.includes("\ud83d\udfe1") || s.includes("🟡")) return "In Progress";
  if (s.includes("\ud83d\udfe2") || s.includes("🟢")) return "Complete";
  if (s.includes("\u26a0") || s.includes("⚠")) return "Blocked";

  const lower = s.toLowerCase();
  if (lower.includes("not started")) return "Not Started";
  if (lower.includes("in progress")) return "In Progress";
  if (lower.includes("complete") || lower.includes("done")) return "Complete";
  if (lower.includes("block")) return "Blocked";

  return s;
}

function normalizePriority(raw?: string): string | undefined {
  if (!raw) return undefined;
  const s = raw.trim().toUpperCase();
  if (/^P0/.test(s)) return "P0";
  if (/^P1/.test(s)) return "P1";
  if (/^P2/.test(s)) return "P2";
  if (/^P3/.test(s)) return "P3";
  return raw;
}

function inferPhaseFromSection(section?: string): string | undefined {
  if (!section) return undefined;
  if (/phase\s+\d+/i.test(section)) return section;
  return undefined;
}

/**
 * Fuzzy dependency inference (D2):
 * - For each task.dependenciesRaw, split into tokens by comma or '/'.
 * - For each token, look for other tasks whose name contains that token (case-insensitive).
 */
function inferDependencies(allTasks: Task[]) {
  const byId = new Map<string, Task>();
  allTasks.forEach((t) => byId.set(t.id, t));

  for (const task of allTasks) {
    const raw = task.dependenciesRaw;
    task.inferredDependencies = [];
    if (!raw) continue;
    const tokens = raw
      .split(/[,&/]/)
      .map((t) => t.trim())
      .filter((t) => t && t !== "-" && t.toLowerCase() !== "none");

    const matches: Set<string> = new Set();

    for (const token of tokens) {
      const tokenLower = token.toLowerCase();
      for (const other of allTasks) {
        if (other.id === task.id) continue;
        const nameLower = other.name.toLowerCase();
        if (nameLower.includes(tokenLower)) {
          matches.add(other.name);
        }
      }
    }

    task.inferredDependencies = Array.from(matches);
  }
}
