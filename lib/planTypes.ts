export interface ColumnDef {
  name: string;
  type: string;
  description?: string;
}

export interface Task {
  id: string; // local id within the plan
  name: string;
  phase?: string;
  section?: string; // e.g. service / category
  rawStatus?: string;
  normalizedStatus?: string;
  rawPriority?: string;
  normalizedPriority?: string;
  service?: string;
  tags?: string[];
  dependenciesRaw?: string;
  inferredDependencies?: string[]; // names of other tasks
}

export interface Phase {
  name: string;
  tasks: Task[];
}

export interface ParsedPlanMeta {
  project?: string;
  status?: string;
  lastUpdated?: string;
  targetStack?: string;
  [key: string]: string | undefined;
}

export interface ParsedPlan {
  title?: string;
  meta: ParsedPlanMeta;
  columns: ColumnDef[];
  phases: Phase[];
  allTasks: Task[];
}
