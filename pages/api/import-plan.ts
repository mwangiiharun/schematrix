import type { NextApiRequest, NextApiResponse } from "next";
import type { ParsedPlan, Task, ColumnDef } from "../../lib/planTypes";

type ColumnMapping = {
  statusColumnId?: string;
  priorityColumnId?: string;
  serviceColumnId?: string;
  tagsColumnId?: string;
  dependenciesColumnId?: string;
};

type ImportRequestBody = {
  apiKey: string;
  boardId?: string;
  plan: ParsedPlan;
  columnMapping: ColumnMapping;
  autoCreateBoard?: boolean;
  dryRun?: boolean;
};

type DryRunPayload = {
  operations: Array<{
    type: string;
    description: string;
    query?: string;
    variables?: Record<string, unknown>;
  }>;
  summary: {
    willCreateBoard: boolean;
    boardName?: string;
    willCreateColumns: number;
    willCreateGroups: number;
    willCreateItems: number;
    willUpdateColumnValues: number;
  };
};

type ImportResponse =
  | { success: true; createdGroups: number; createdItems: number; boardId?: number; createdBoard?: boolean; createdColumns?: number }
  | { success: true; dryRun: true; payload: DryRunPayload }
  | { success: false; error: string; details?: unknown };

async function callMonday(
  apiKey: string,
  query: string,
  variables?: Record<string, unknown>
) {
  const res = await fetch("https://api.monday.com/v2", {
    method: "POST",
    headers: {
      Authorization: apiKey,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ query, variables })
  });

  const json = await res.json();
  if (!res.ok || json.errors) {
    throw new Error(JSON.stringify(json.errors || json));
  }
  return json;
}

/**
 * Maps column type from plan to Monday.com column type
 * Returns the GraphQL enum value (uppercase)
 */
function mapColumnType(columnType: string): string {
  const lower = columnType.toLowerCase();
  
  // Status columns
  if (lower.includes("status") || lower.includes("state")) {
    return "STATUS";
  }
  
  // Priority columns
  if (lower.includes("priority")) {
    return "STATUS"; // Monday.com uses status for priority too
  }
  
  // Tags columns
  if (lower.includes("tag")) {
    return "TAGS";
  }
  
  // Date columns
  if (lower.includes("date") || lower.includes("time")) {
    return "DATE";
  }
  
  // Number columns
  if (lower.includes("number") || lower.includes("numeric") || lower.includes("int") || lower.includes("float")) {
    return "NUMERIC";
  }
  
  // Person/User columns
  if (lower.includes("person") || lower.includes("user") || lower.includes("assignee") || lower.includes("owner")) {
    return "PERSON";
  }
  
  // Checkbox columns
  if (lower.includes("checkbox") || lower.includes("boolean") || lower.includes("bool")) {
    return "CHECKBOX";
  }
  
  // Default to text
  return "TEXT";
}

/**
 * Creates a new board in Monday.com
 */
async function createBoard(apiKey: string, boardName: string): Promise<number> {
  const createBoardQuery = `
    mutation ($boardName: String!, $boardKind: BoardKind!) {
      create_board(board_name: $boardName, board_kind: $boardKind) {
        id
      }
    }
  `;

  const resp = await callMonday(apiKey, createBoardQuery, {
    boardName,
    boardKind: "public"
  });

  return Number(resp.data.create_board.id);
}

/**
 * Creates a column on a board
 * Column types: text, status, tags, date, numeric, person, checkbox, etc.
 */
async function createColumn(
  apiKey: string,
  boardId: number,
  columnDef: ColumnDef
): Promise<string> {
  const columnType = mapColumnType(columnDef.type);
  const columnTitle = columnDef.name;

  // Monday.com API column creation - columnType should be lowercase enum
  const createColumnQuery = `
    mutation ($boardId: [Int!]!, $title: String!, $columnType: ColumnType!) {
      create_column(board_id: $boardId, title: $title, column_type: $columnType) {
        id
      }
    }
  `;

  const resp = await callMonday(apiKey, createColumnQuery, {
    boardId: [boardId],
    title: columnTitle,
    columnType: columnType // GraphQL enum value (uppercase): TEXT, STATUS, TAGS, etc.
  });

  return resp.data.create_column.id as string;
}

/**
 * Generates a dry run payload showing all operations that would be executed
 */
function generateDryRunPayload(
  plan: ParsedPlan,
  boardId: number | undefined,
  autoCreateBoard: boolean,
  columnMapping: ColumnMapping
): DryRunPayload {
  const operations: DryRunPayload["operations"] = [];
  const boardName = plan.title || plan.meta.project || "Imported Project Plan";
  let estimatedBoardId = boardId || 0; // Placeholder for dry run
  const columnIdMap: Record<string, string> = {};
  const phaseGroupIds: Record<string, string> = {};
  const taskIdToItemId: Record<string, number> = {};

  // 1. Board creation
  if (!boardId || autoCreateBoard) {
    operations.push({
      type: "create_board",
      description: `Create board: "${boardName}"`,
      query: `mutation ($boardName: String!, $boardKind: BoardKind!) {
        create_board(board_name: $boardName, board_kind: $boardKind) {
          id
        }
      }`,
      variables: {
        boardName,
        boardKind: "public"
      }
    });
    estimatedBoardId = 123456789; // Placeholder ID
  }

  // 2. Column creation
  if (plan.columns && plan.columns.length > 0 && (!boardId || autoCreateBoard)) {
    plan.columns.forEach((col, idx) => {
      const columnType = mapColumnType(col.type);
      const columnId = `column_${idx}`;
      columnIdMap[col.name.toLowerCase()] = columnId;
      
      operations.push({
        type: "create_column",
        description: `Create column: "${col.name}" (${columnType})`,
        query: `mutation ($boardId: [Int!]!, $title: String!, $columnType: ColumnType!) {
          create_column(board_id: $boardId, title: $title, column_type: $columnType) {
            id
          }
        }`,
        variables: {
          boardId: [estimatedBoardId],
          title: col.name,
          columnType
        }
      });
    });

    // Auto-map columns
    const finalColumnMapping = { ...columnMapping };
    if (!finalColumnMapping.statusColumnId) {
      const statusCol = plan.columns.find(c => 
        c.name.toLowerCase().includes("status") || c.name.toLowerCase().includes("state")
      );
      if (statusCol) {
        finalColumnMapping.statusColumnId = columnIdMap[statusCol.name.toLowerCase()];
      }
    }
    if (!finalColumnMapping.priorityColumnId) {
      const priorityCol = plan.columns.find(c => 
        c.name.toLowerCase().includes("priority")
      );
      if (priorityCol) {
        finalColumnMapping.priorityColumnId = columnIdMap[priorityCol.name.toLowerCase()];
      }
    }
    if (!finalColumnMapping.serviceColumnId) {
      const serviceCol = plan.columns.find(c => 
        c.name.toLowerCase().includes("service")
      );
      if (serviceCol) {
        finalColumnMapping.serviceColumnId = columnIdMap[serviceCol.name.toLowerCase()];
      }
    }
    if (!finalColumnMapping.tagsColumnId) {
      const tagsCol = plan.columns.find(c => 
        c.name.toLowerCase().includes("tag")
      );
      if (tagsCol) {
        finalColumnMapping.tagsColumnId = columnIdMap[tagsCol.name.toLowerCase()];
      }
    }
    if (!finalColumnMapping.dependenciesColumnId) {
      const depsCol = plan.columns.find(c => 
        c.name.toLowerCase().includes("depend")
      );
      if (depsCol) {
        finalColumnMapping.dependenciesColumnId = columnIdMap[depsCol.name.toLowerCase()];
      }
    }
    Object.assign(columnMapping, finalColumnMapping);
  }

  // 3. Group creation
  plan.phases.forEach((phase, phaseIdx) => {
    const groupId = `group_${phaseIdx}`;
    phaseGroupIds[phase.name] = groupId;
    
    operations.push({
      type: "create_group",
      description: `Create group: "${phase.name}"`,
      query: `mutation ($boardId: Int!, $groupName: String!) {
        create_group(board_id: $boardId, group_name: $groupName) {
          id
        }
      }`,
      variables: {
        boardId: estimatedBoardId,
        groupName: phase.name
      }
    });
  });

  // 4. Item creation
  let itemCounter = 0;
  plan.phases.forEach((phase, phaseIdx) => {
    phase.tasks.forEach((task, taskIdx) => {
      const itemId = itemCounter++;
      taskIdToItemId[task.id] = itemId;
      
      operations.push({
        type: "create_item",
        description: `Create item: "${task.name}" in "${phase.name}"`,
        query: `mutation ($boardId: Int!, $groupId: String!, $itemName: String!) {
          create_item(board_id: $boardId, group_id: $groupId, item_name: $itemName) {
            id
          }
        }`,
        variables: {
          boardId: estimatedBoardId,
          groupId: phaseGroupIds[phase.name],
          itemName: task.name
        }
      });
    });
  });

  // 5. Column value updates
  const allTasks = plan.allTasks || [];
  const dependencyTexts: Record<string, string> = {};
  for (const task of allTasks) {
    const deps = task.inferredDependencies || [];
    if (deps.length === 0) continue;
    dependencyTexts[task.id] = `Depends on: ${deps.join(", ")}`;
  }

  const { statusColumnId, priorityColumnId, serviceColumnId, tagsColumnId, dependenciesColumnId } = columnMapping;

  for (const task of allTasks) {
    const itemId = taskIdToItemId[task.id];
    if (itemId === undefined) continue;

    if (statusColumnId && task.normalizedStatus) {
      operations.push({
        type: "change_column_value",
        description: `Set status for "${task.name}": ${task.normalizedStatus}`,
        query: `mutation ($boardId: Int!, $itemId: Int!, $columnId: String!, $value: String!) {
          change_simple_column_value(
            board_id: $boardId,
            item_id: $itemId,
            column_id: $columnId,
            value: $value
          ) {
            id
          }
        }`,
        variables: {
          boardId: estimatedBoardId,
          itemId,
          columnId: statusColumnId,
          value: task.normalizedStatus
        }
      });
    }

    if (priorityColumnId && task.normalizedPriority) {
      operations.push({
        type: "change_column_value",
        description: `Set priority for "${task.name}": ${task.normalizedPriority}`,
        query: `mutation ($boardId: Int!, $itemId: Int!, $columnId: String!, $value: String!) {
          change_simple_column_value(
            board_id: $boardId,
            item_id: $itemId,
            column_id: $columnId,
            value: $value
          ) {
            id
          }
        }`,
        variables: {
          boardId: estimatedBoardId,
          itemId,
          columnId: priorityColumnId,
          value: task.normalizedPriority
        }
      });
    }

    const serviceValue = task.service || task.section;
    if (serviceColumnId && serviceValue) {
      operations.push({
        type: "change_column_value",
        description: `Set service for "${task.name}": ${serviceValue}`,
        query: `mutation ($boardId: Int!, $itemId: Int!, $columnId: String!, $value: String!) {
          change_simple_column_value(
            board_id: $boardId,
            item_id: $itemId,
            column_id: $columnId,
            value: $value
          ) {
            id
          }
        }`,
        variables: {
          boardId: estimatedBoardId,
          itemId,
          columnId: serviceColumnId,
          value: serviceValue
        }
      });
    }

    if (tagsColumnId && task.tags && task.tags.length > 0) {
      const value = task.tags.join(", ");
      operations.push({
        type: "change_column_value",
        description: `Set tags for "${task.name}": ${value}`,
        query: `mutation ($boardId: Int!, $itemId: Int!, $columnId: String!, $value: String!) {
          change_simple_column_value(
            board_id: $boardId,
            item_id: $itemId,
            column_id: $columnId,
            value: $value
          ) {
            id
          }
        }`,
        variables: {
          boardId: estimatedBoardId,
          itemId,
          columnId: tagsColumnId,
          value
        }
      });
    }

    if (dependenciesColumnId && dependencyTexts[task.id]) {
      operations.push({
        type: "change_column_value",
        description: `Set dependencies for "${task.name}": ${dependencyTexts[task.id]}`,
        query: `mutation ($boardId: Int!, $itemId: Int!, $columnId: String!, $value: String!) {
          change_simple_column_value(
            board_id: $boardId,
            item_id: $itemId,
            column_id: $columnId,
            value: $value
          ) {
            id
          }
        }`,
        variables: {
          boardId: estimatedBoardId,
          itemId,
          columnId: dependenciesColumnId,
          value: dependencyTexts[task.id]
        }
      });
    }
  }

  const columnValueUpdates = operations.filter(op => op.type === "change_column_value").length;

  return {
    operations,
    summary: {
      willCreateBoard: !boardId || autoCreateBoard,
      boardName: (!boardId || autoCreateBoard) ? boardName : undefined,
      willCreateColumns: plan.columns?.length || 0,
      willCreateGroups: plan.phases.length,
      willCreateItems: allTasks.length,
      willUpdateColumnValues: columnValueUpdates
    }
  };
}

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse<ImportResponse>
) {
  if (req.method !== "POST") {
    return res
      .status(405)
      .json({ success: false, error: "Method not allowed" });
  }

  const body = req.body as ImportRequestBody;

  if (!body || !body.apiKey || !body.plan) {
    return res.status(400).json({
      success: false,
      error: "Missing apiKey or plan"
    });
  }

  const apiKey = body.apiKey;
  const plan = body.plan;
  const columnMapping = body.columnMapping || {};
  const autoCreateBoard = body.autoCreateBoard ?? false;
  const dryRun = body.dryRun ?? false;

  // Handle dry run mode
  if (dryRun) {
    const boardId = body.boardId ? Number(body.boardId) : undefined;
    const payload = generateDryRunPayload(plan, boardId, autoCreateBoard, columnMapping);
    return res.status(200).json({
      success: true,
      dryRun: true,
      payload
    });
  }

  let boardId: number;
  let createdBoard = false;
  let createdColumns = 0;

  try {
    // Create board if needed
    if (!body.boardId || autoCreateBoard) {
      const boardName = plan.title || plan.meta.project || "Imported Project Plan";
      boardId = await createBoard(apiKey, boardName);
      createdBoard = true;

      // Create columns from inferred columns
      if (plan.columns && plan.columns.length > 0) {
        const columnIdMap: Record<string, string> = {};
        
        for (const columnDef of plan.columns) {
          try {
            const columnId = await createColumn(apiKey, boardId, columnDef);
            columnIdMap[columnDef.name.toLowerCase()] = columnId;
            createdColumns++;
          } catch (err) {
            // Log but continue - column creation might fail for some types
            console.warn(`Failed to create column ${columnDef.name}:`, err);
          }
        }

        // Auto-map common column names to column mapping
        if (!columnMapping.statusColumnId) {
          const statusCol = plan.columns.find(c => 
            c.name.toLowerCase().includes("status") || c.name.toLowerCase().includes("state")
          );
          if (statusCol) {
            columnMapping.statusColumnId = columnIdMap[statusCol.name.toLowerCase()];
          }
        }

        if (!columnMapping.priorityColumnId) {
          const priorityCol = plan.columns.find(c => 
            c.name.toLowerCase().includes("priority")
          );
          if (priorityCol) {
            columnMapping.priorityColumnId = columnIdMap[priorityCol.name.toLowerCase()];
          }
        }

        if (!columnMapping.serviceColumnId) {
          const serviceCol = plan.columns.find(c => 
            c.name.toLowerCase().includes("service")
          );
          if (serviceCol) {
            columnMapping.serviceColumnId = columnIdMap[serviceCol.name.toLowerCase()];
          }
        }

        if (!columnMapping.tagsColumnId) {
          const tagsCol = plan.columns.find(c => 
            c.name.toLowerCase().includes("tag")
          );
          if (tagsCol) {
            columnMapping.tagsColumnId = columnIdMap[tagsCol.name.toLowerCase()];
          }
        }

        if (!columnMapping.dependenciesColumnId) {
          const depsCol = plan.columns.find(c => 
            c.name.toLowerCase().includes("depend")
          );
          if (depsCol) {
            columnMapping.dependenciesColumnId = columnIdMap[depsCol.name.toLowerCase()];
          }
        }
      }
    } else {
      boardId = Number(body.boardId);
    }
    // 1) Create groups for each phase
    const phaseGroupIds: Record<string, string> = {};
    let createdGroups = 0;

    for (const phase of plan.phases) {
      const groupName = phase.name;
      const createGroupQuery = `
        mutation ($boardId: Int!, $groupName: String!) {
          create_group(board_id: $boardId, group_name: $groupName) {
            id
          }
        }
      `;

      const resp = await callMonday(apiKey, createGroupQuery, {
        boardId,
        groupName
      });

      const groupId = resp.data.create_group.id as string;
      phaseGroupIds[phase.name] = groupId;
      createdGroups++;
    }

    // 2) Create items for each task
    const taskIdToItemId: Record<string, number> = {};
    let createdItems = 0;

    const createItemQuery = `
      mutation ($boardId: Int!, $groupId: String!, $itemName: String!) {
        create_item(board_id: $boardId, group_id: $groupId, item_name: $itemName) {
          id
        }
      }
    `;

    for (const phase of plan.phases) {
      const groupId = phaseGroupIds[phase.name];
      for (const task of phase.tasks) {
        const resp = await callMonday(apiKey, createItemQuery, {
          boardId,
          groupId,
          itemName: task.name
        });
        const itemId = Number(resp.data.create_item.id);
        taskIdToItemId[task.id] = itemId;
        createdItems++;
      }
    }

    // 3) Update columns using change_simple_column_value (labels, text, tags as comma-separated)
    const changeSimpleColumnQuery = `
      mutation ($boardId: Int!, $itemId: Int!, $columnId: String!, $value: String!) {
        change_simple_column_value(
          board_id: $boardId,
          item_id: $itemId,
          column_id: $columnId,
          value: $value
        ) {
          id
        }
      }
    `;

    const { statusColumnId, priorityColumnId, serviceColumnId, tagsColumnId, dependenciesColumnId } =
      columnMapping;

    const allTasks: Task[] = plan.allTasks || [];

    // Build fuzzy dependency strings (D2)
    const dependencyTexts: Record<string, string> = {};
    for (const task of allTasks) {
      const deps = task.inferredDependencies || [];
      if (deps.length === 0) continue;
      dependencyTexts[task.id] = `Depends on: ${deps.join(", ")}`;
    }

    for (const task of allTasks) {
      const itemId = taskIdToItemId[task.id];
      if (!itemId) continue;

      if (statusColumnId && task.normalizedStatus) {
        await callMonday(apiKey, changeSimpleColumnQuery, {
          boardId,
          itemId,
          columnId: statusColumnId,
          value: task.normalizedStatus
        });
      }

      if (priorityColumnId && task.normalizedPriority) {
        await callMonday(apiKey, changeSimpleColumnQuery, {
          boardId,
          itemId,
          columnId: priorityColumnId,
          value: task.normalizedPriority
        });
      }

      const serviceValue = task.service || task.section;
      if (serviceColumnId && serviceValue) {
        await callMonday(apiKey, changeSimpleColumnQuery, {
          boardId,
          itemId,
          columnId: serviceColumnId,
          value: serviceValue
        });
      }

      if (tagsColumnId && task.tags && task.tags.length > 0) {
        const value = task.tags.join(", ");
        await callMonday(apiKey, changeSimpleColumnQuery, {
          boardId,
          itemId,
          columnId: tagsColumnId,
          value
        });
      }

      if (dependenciesColumnId && dependencyTexts[task.id]) {
        await callMonday(apiKey, changeSimpleColumnQuery, {
          boardId,
          itemId,
          columnId: dependenciesColumnId,
          value: dependencyTexts[task.id]
        });
      }
    }

    return res.status(200).json({
      success: true,
      createdGroups,
      createdItems,
      boardId,
      createdBoard,
      createdColumns
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: "Failed to import plan to Monday",
      details: err?.message || String(err)
    });
  }
}
