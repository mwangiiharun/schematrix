import React, { useEffect, useMemo, useState } from "react";
import { marked } from "marked";
import { parseMarkdownToPlan } from "../lib/parser";
import type { ParsedPlan, Task, ColumnDef, Phase } from "../lib/planTypes";

const CONFIG_KEY = "schematrix-config-v1";

/**
 * Maps column type from plan to Monday.com column type (for display)
 * Returns lowercase for display purposes
 */
function mapColumnType(columnType: string): string {
  const lower = columnType.toLowerCase();
  
  if (lower.includes("status") || lower.includes("state")) return "status";
  if (lower.includes("priority")) return "status";
  if (lower.includes("tag")) return "tags";
  if (lower.includes("date") || lower.includes("time")) return "date";
  if (lower.includes("number") || lower.includes("numeric") || lower.includes("int") || lower.includes("float")) return "numeric";
  if (lower.includes("person") || lower.includes("user") || lower.includes("assignee") || lower.includes("owner")) return "person";
  if (lower.includes("checkbox") || lower.includes("boolean") || lower.includes("bool")) return "checkbox";
  
  return "text";
}

type UiConfig = {
  apiKey: string;
  boardId: string;
  statusColumnId: string;
  priorityColumnId: string;
  serviceColumnId: string;
  tagsColumnId: string;
  dependenciesColumnId: string;
  autoCreateBoard: boolean;
};

const defaultConfig: UiConfig = {
  apiKey: "",
  boardId: "",
  statusColumnId: "",
  priorityColumnId: "",
  serviceColumnId: "",
  tagsColumnId: "",
  dependenciesColumnId: "",
  autoCreateBoard: false
};

const IndexPage: React.FC = () => {
  const [config, setConfig] = useState<UiConfig>(defaultConfig);
  const [markdown, setMarkdown] = useState<string>("");
  const [plan, setPlan] = useState<ParsedPlan | null>(null);
  const [rawHtml, setRawHtml] = useState<string>("");
  const [status, setStatus] = useState<string>("");
  const [loading, setLoading] = useState(false);
  const [dryRunPayload, setDryRunPayload] = useState<any>(null);
  const [showDryRun, setShowDryRun] = useState(false);

  // load config from localStorage on mount
  useEffect(() => {
    if (typeof window === "undefined") return;
    const saved = window.localStorage.getItem(CONFIG_KEY);
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        setConfig({ ...defaultConfig, ...parsed });
      } catch {
        // ignore
      }
    }
  }, []);

  // persist config
  const updateConfig = (partial: Partial<UiConfig>) => {
    setConfig((prev) => {
      const next = { ...prev, ...partial };
      if (typeof window !== "undefined") {
        window.localStorage.setItem(CONFIG_KEY, JSON.stringify(next));
      }
      return next;
    });
  };

  // parse markdown into plan whenever it changes
  useEffect(() => {
    if (!markdown.trim()) {
      setPlan(null);
      setRawHtml("");
      return;
    }
    try {
      const parsedPlan = parseMarkdownToPlan(markdown);
      setPlan(parsedPlan);
      setRawHtml(marked.parse(markdown));
      setStatus("");
    } catch (e: any) {
      setStatus("❌ Failed to parse markdown: " + (e?.message || String(e)));
      setPlan(null);
      setRawHtml("");
    }
  }, [markdown]);

  const handleFileUpload: React.ChangeEventHandler<HTMLInputElement> = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const text = ev.target?.result as string;
      setMarkdown(text || "");
    };
    reader.readAsText(file);
  };

  const handleDryRun = async () => {
    if (!plan) {
      setStatus("❌ No parsed plan to preview.");
      return;
    }
    if (!config.apiKey) {
      setStatus("❌ Please provide API key.");
      return;
    }
    if (!config.autoCreateBoard && !config.boardId) {
      setStatus("❌ Please provide Board ID or enable auto-create board.");
      return;
    }

    setLoading(true);
    setStatus("Generating dry run preview…");

    try {
      const resp = await fetch("/api/import-plan", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          apiKey: config.apiKey,
          boardId: config.boardId || undefined,
          plan,
          autoCreateBoard: config.autoCreateBoard,
          columnMapping: {
            statusColumnId: config.statusColumnId || undefined,
            priorityColumnId: config.priorityColumnId || undefined,
            serviceColumnId: config.serviceColumnId || undefined,
            tagsColumnId: config.tagsColumnId || undefined,
            dependenciesColumnId: config.dependenciesColumnId || undefined
          },
          dryRun: true
        })
      });

      const json = await resp.json();
      if (!resp.ok || !json.success) {
        throw new Error(json.error || "Unknown error");
      }

      if (json.dryRun && json.payload) {
        setDryRunPayload(json.payload);
        setShowDryRun(true);
        setStatus("✅ Dry run preview generated. Review the operations below.");
      } else {
        throw new Error("Invalid dry run response");
      }
    } catch (e: any) {
      setStatus("❌ Dry run failed: " + (e?.message || String(e)));
      setDryRunPayload(null);
      setShowDryRun(false);
    } finally {
      setLoading(false);
    }
  };

  const handleImportToMonday = async () => {
    if (!plan) {
      setStatus("❌ No parsed plan to import.");
      return;
    }
    if (!config.apiKey) {
      setStatus("❌ Please provide API key.");
      return;
    }
    if (!config.autoCreateBoard && !config.boardId) {
      setStatus("❌ Please provide Board ID or enable auto-create board.");
      return;
    }

    setLoading(true);
    setStatus("Importing to Monday…");

    try {
      const resp = await fetch("/api/import-plan", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          apiKey: config.apiKey,
          boardId: config.boardId || undefined,
          plan,
          autoCreateBoard: config.autoCreateBoard,
          columnMapping: {
            statusColumnId: config.statusColumnId || undefined,
            priorityColumnId: config.priorityColumnId || undefined,
            serviceColumnId: config.serviceColumnId || undefined,
            tagsColumnId: config.tagsColumnId || undefined,
            dependenciesColumnId: config.dependenciesColumnId || undefined
          }
        })
      });

      const json = await resp.json();
      if (!resp.ok || !json.success) {
        throw new Error(json.error || "Unknown error");
      }

      let statusMsg = `✅ Imported successfully: ${json.createdGroups} groups, ${json.createdItems} items created.`;
      if (json.createdBoard) {
        statusMsg += ` Board created (ID: ${json.boardId})`;
        // Update config with new board ID
        updateConfig({ boardId: String(json.boardId) });
      }
      if (json.createdColumns !== undefined && json.createdColumns > 0) {
        statusMsg += ` ${json.createdColumns} columns created.`;
      }
      setStatus(statusMsg);
    } catch (e: any) {
      setStatus("❌ Import failed: " + (e?.message || String(e)));
    } finally {
      setLoading(false);
    }
  };

  const projectTitle = plan?.title || plan?.meta.project || "Untitled Project";

  return (
    <div style={styles.page}>
      <header style={styles.header}>
        <div>
          <h1 style={styles.title}>Schematrix</h1>
          <p style={styles.subtitle}>
            Paste or upload a structured project plan in Markdown, preview it, then create a full
            Monday.com project board with phases, tasks, and inferred metadata.
          </p>
        </div>
      </header>

      <main style={styles.main}>
        <section style={styles.leftPane}>
          <div style={styles.card}>
            <h2 style={styles.cardTitle}>1. Monday Configuration</h2>
            <p style={styles.cardHint}>
              Your API key is stored only in your browser (localStorage) and sent directly from your
              browser to Monday&apos;s GraphQL API via this app.
            </p>

            <label style={styles.label}>
              API Key
              <input
                type="password"
                style={styles.input}
                value={config.apiKey}
                onChange={(e) => updateConfig({ apiKey: e.target.value })}
                placeholder="Paste your Monday API token"
              />
            </label>

            <label style={styles.label}>
              Board ID
              <input
                type="text"
                style={styles.input}
                value={config.boardId}
                onChange={(e) => updateConfig({ boardId: e.target.value })}
                placeholder="Existing board ID (e.g. 123456789)"
                disabled={config.autoCreateBoard}
              />
            </label>

            <label style={{ ...styles.label, flexDirection: "row", alignItems: "center", gap: 8, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={config.autoCreateBoard}
                onChange={(e) => updateConfig({ autoCreateBoard: e.target.checked })}
                style={{ cursor: "pointer" }}
              />
              <span style={{ fontSize: 13 }}>
                Auto-create board from inferred columns
                {plan?.columns && plan.columns.length > 0 && (
                  <span style={{ color: "#6b7280", marginLeft: 4 }}>
                    ({plan.columns.length} columns detected)
                  </span>
                )}
              </span>
            </label>

            {config.autoCreateBoard && plan?.columns && plan.columns.length > 0 && (
              <div style={{ ...styles.cardHint, marginTop: -4, marginBottom: 8, padding: 8, background: "#eff6ff", borderRadius: 6 }}>
                <strong>Columns to be created:</strong>
                <ul style={{ margin: "4px 0 0 0", paddingLeft: 20, fontSize: 12 }}>
                  {plan.columns.map((col, idx) => (
                    <li key={idx}>
                      {col.name} ({mapColumnType(col.type)})
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div style={styles.columnsGrid}>
              <div>
                <label style={styles.label}>
                  Status Column ID
                  <input
                    type="text"
                    style={styles.input}
                    value={config.statusColumnId}
                    onChange={(e) => updateConfig({ statusColumnId: e.target.value })}
                    placeholder='e.g. "status"'
                  />
                </label>
                <label style={styles.label}>
                  Priority Column ID
                  <input
                    type="text"
                    style={styles.input}
                    value={config.priorityColumnId}
                    onChange={(e) => updateConfig({ priorityColumnId: e.target.value })}
                    placeholder='e.g. "priority"'
                  />
                </label>
                <label style={styles.label}>
                  Service Column ID
                  <input
                    type="text"
                    style={styles.input}
                    value={config.serviceColumnId}
                    onChange={(e) => updateConfig({ serviceColumnId: e.target.value })}
                    placeholder='e.g. "service"'
                  />
                </label>
              </div>
              <div>
                <label style={styles.label}>
                  Tags Column ID
                  <input
                    type="text"
                    style={styles.input}
                    value={config.tagsColumnId}
                    onChange={(e) => updateConfig({ tagsColumnId: e.target.value })}
                    placeholder='e.g. "tags"'
                  />
                </label>
                <label style={styles.label}>
                  Dependencies Column ID
                  <input
                    type="text"
                    style={styles.input}
                    value={config.dependenciesColumnId}
                    onChange={(e) => updateConfig({ dependenciesColumnId: e.target.value })}
                    placeholder='e.g. "dependencies"'
                  />
                </label>
              </div>
            </div>
          </div>

          <div style={styles.card}>
            <h2 style={styles.cardTitle}>2. Markdown Input</h2>
            <div style={{ marginBottom: 8 }}>
              <input type="file" accept=".md,.markdown,.txt" onChange={handleFileUpload} />
            </div>
            <textarea
              style={styles.textarea}
              value={markdown}
              onChange={(e) => setMarkdown(e.target.value)}
              placeholder="# My Project Plan..."
            />
          </div>

          <div style={styles.footerBar}>
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <button
                type="button"
                onClick={handleDryRun}
                disabled={loading || !plan}
                style={{
                  ...styles.button,
                  ...styles.buttonSecondary,
                  ...(loading || !plan ? styles.buttonDisabled : {})
                }}
              >
                {loading ? "Generating preview…" : "Preview (Dry Run)"}
              </button>
              <button
                type="button"
                onClick={handleImportToMonday}
                disabled={loading || !plan}
                style={{
                  ...styles.button,
                  ...(loading || !plan ? styles.buttonDisabled : {})
                }}
              >
                {loading ? "Importing to Monday…" : "Import Plan to Monday"}
              </button>
            </div>
            {status && <div style={styles.status}>{status}</div>}
          </div>

          {showDryRun && dryRunPayload && (
            <div style={styles.card}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
                <h2 style={styles.cardTitle}>Dry Run Preview</h2>
                <button
                  type="button"
                  onClick={() => {
                    setShowDryRun(false);
                    setDryRunPayload(null);
                  }}
                  style={{
                    ...styles.button,
                    ...styles.buttonSecondary,
                    padding: "4px 12px",
                    fontSize: 12
                  }}
                >
                  Close
                </button>
              </div>
              
              <div style={{ marginBottom: 12, padding: 10, background: "#f3f4f6", borderRadius: 8 }}>
                <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>Summary:</div>
                <div style={{ fontSize: 12, lineHeight: 1.6 }}>
                  {dryRunPayload.summary.willCreateBoard && (
                    <div>📋 Will create board: <strong>{dryRunPayload.summary.boardName}</strong></div>
                  )}
                  <div>📊 Will create {dryRunPayload.summary.willCreateColumns} columns</div>
                  <div>📁 Will create {dryRunPayload.summary.willCreateGroups} groups (phases)</div>
                  <div>✅ Will create {dryRunPayload.summary.willCreateItems} items (tasks)</div>
                  <div>🔄 Will update {dryRunPayload.summary.willUpdateColumnValues} column values</div>
                  <div style={{ marginTop: 4, color: "#6b7280" }}>
                    Total operations: <strong>{dryRunPayload.operations.length}</strong>
                  </div>
                </div>
              </div>

              <div style={{ marginBottom: 8 }}>
                <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>Operations Preview:</div>
                <div style={{ fontSize: 11, color: "#6b7280", marginBottom: 8 }}>
                  This shows all GraphQL mutations that will be sent to Monday.com
                </div>
              </div>

              <div style={styles.jsonViewer}>
                <pre style={styles.jsonContent}>
                  {JSON.stringify(dryRunPayload, null, 2)}
                </pre>
              </div>
            </div>
          )}
        </section>

        <section style={styles.rightPane}>
          <div style={styles.previewWrapper}>
            <div style={styles.previewHeader}>
              <div style={styles.previewBadge}>Plan Preview</div>
              <div style={styles.previewTitle}>{projectTitle}</div>
              {plan?.meta && (
                <div style={styles.previewMeta}>
                  {plan.meta.status && (
                    <span style={styles.metaPill}>Status: {plan.meta.status}</span>
                  )}
                  {plan.meta.lastUpdated && (
                    <span style={styles.metaPill}>Last Updated: {plan.meta.lastUpdated}</span>
                  )}
                  {plan.meta.targetStack && (
                    <span style={styles.metaPill}>Stack: {plan.meta.targetStack}</span>
                  )}
                </div>
              )}
            </div>

            <div style={styles.previewBody}>
              {plan ? (
                <>
                  {plan.columns && plan.columns.length > 0 && (
                    <div style={styles.sectionBlock}>
                      <div style={styles.sectionTitle}>Inferred Columns</div>
                      <table style={styles.table}>
                        <thead>
                          <tr>
                            <th>Name</th>
                            <th>Type</th>
                            <th>Description</th>
                          </tr>
                        </thead>
                        <tbody>
                          {plan.columns.map((col: ColumnDef, idx: number) => (
                            <tr key={idx}>
                              <td>{col.name}</td>
                              <td>{col.type}</td>
                              <td>{col.description}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {plan.phases.map((phase: Phase) => (
                    <div key={phase.name} style={styles.sectionBlock}>
                      <div style={styles.sectionTitle}>{phase.name}</div>
                      <table style={styles.table}>
                        <thead>
                          <tr>
                            <th>Task</th>
                            <th>Status</th>
                            <th>Priority</th>
                            <th>Service</th>
                            <th>Tags</th>
                            <th>Inferred Dependencies</th>
                          </tr>
                        </thead>
                        <tbody>
                          {phase.tasks.map((task: Task) => (
                            <tr key={task.id}>
                              <td>{task.name}</td>
                              <td>{task.normalizedStatus || task.rawStatus}</td>
                              <td>{task.normalizedPriority || task.rawPriority}</td>
                              <td>{task.service || task.section}</td>
                              <td>{task.tags?.join(", ")}</td>
                              <td>
                                {task.inferredDependencies &&
                                task.inferredDependencies.length > 0
                                  ? task.inferredDependencies.join(", ")
                                  : task.dependenciesRaw || "-"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ))}
                </>
              ) : (
                <div style={{ color: "#6b7280", fontSize: 14 }}>
                  Paste your Markdown on the left to see a structured preview here.
                </div>
              )}

              <div style={styles.rawMarkdownBlock}>
                <div style={styles.rawMarkdownTitle}>Raw Markdown Render</div>
                <div
                  style={styles.rawMarkdownContent}
                  dangerouslySetInnerHTML={{ __html: rawHtml }}
                />
              </div>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
};

const styles: Record<string, React.CSSProperties> = {
  page: {
    minHeight: "100vh",
    padding: "20px",
    background: "#f3f4f6",
    fontFamily:
      '-apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, -system-ui, sans-serif'
  },
  header: {
    marginBottom: 16,
    display: "flex",
    justifyContent: "space-between",
    alignItems: "flex-end",
    gap: 16
  },
  title: {
    fontSize: 26,
    fontWeight: 700,
    marginBottom: 4
  },
  subtitle: {
    color: "#6b7280",
    fontSize: 14,
    maxWidth: 900
  },
  main: {
    display: "grid",
    gridTemplateColumns: "minmax(0, 1.05fr) minmax(0, 1.4fr)",
    gap: 20,
    alignItems: "flex-start"
  },
  leftPane: {
    display: "flex",
    flexDirection: "column",
    gap: 14
  },
  rightPane: {
    position: "relative"
  },
  card: {
    background: "#ffffff",
    borderRadius: 16,
    padding: 14,
    boxShadow: "0 8px 18px rgba(15,23,42,0.05)",
    border: "1px solid #e5e7eb"
  },
  cardTitle: {
    fontSize: 18,
    fontWeight: 600,
    marginBottom: 8
  },
  cardHint: {
    fontSize: 12,
    color: "#6b7280",
    marginBottom: 8
  },
  label: {
    display: "flex",
    flexDirection: "column",
    fontSize: 13,
    gap: 4,
    marginBottom: 8
  },
  input: {
    borderRadius: 8,
    border: "1px solid #d1d5db",
    padding: "6px 9px",
    fontSize: 13,
    outline: "none",
    background: "#f9fafb"
  },
  columnsGrid: {
    display: "grid",
    gridTemplateColumns: "1fr 1fr",
    gap: 10,
    marginTop: 4
  },
  textarea: {
    width: "100%",
    height: 260,
    borderRadius: 12,
    border: "1px solid #d1d5db",
    padding: 10,
    fontSize: 13,
    outline: "none",
    resize: "vertical",
    fontFamily: "Menlo, Monaco, Consolas, monospace",
    background: "#f9fafb"
  },
  footerBar: {
    display: "flex",
    flexDirection: "column",
    gap: 6,
    alignItems: "flex-start"
  },
  button: {
    borderRadius: 999,
    padding: "8px 16px",
    border: "none",
    cursor: "pointer",
    fontSize: 14,
    fontWeight: 600,
    background: "#2563eb",
    color: "#ffffff",
    boxShadow: "0 4px 10px rgba(37,99,235,0.4)",
    transition: "transform 0.05s ease-out, box-shadow 0.05s ease-out"
  },
  buttonSecondary: {
    background: "#6b7280",
    boxShadow: "0 4px 10px rgba(107,114,128,0.3)"
  },
  buttonDisabled: {
    opacity: 0.6,
    cursor: "default",
    boxShadow: "none"
  },
  status: {
    fontSize: 13,
    color: "#111827",
    maxWidth: "100%"
  },
  previewWrapper: {
    background: "radial-gradient(circle at top left, #dbeafe 0, #f3f4f6 45%)",
    padding: 14,
    borderRadius: 20
  },
  previewHeader: {
    padding: 18,
    paddingBottom: 10,
    borderRadius: 18,
    background: "#ffffffd9",
    border: "1px solid #e5e7eb",
    marginBottom: 10
  },
  previewBadge: {
    display: "inline-flex",
    alignItems: "center",
    padding: "2px 9px",
    borderRadius: 999,
    fontSize: 11,
    fontWeight: 600,
    background: "#eff6ff",
    color: "#1d4ed8",
    marginBottom: 6
  },
  previewTitle: {
    fontSize: 20,
    fontWeight: 700,
    marginBottom: 4
  },
  previewMeta: {
    display: "flex",
    flexWrap: "wrap",
    gap: 6
  },
  metaPill: {
    fontSize: 11,
    padding: "2px 8px",
    borderRadius: 999,
    background: "#f3f4f6",
    color: "#374151"
  },
  previewBody: {
    marginTop: 4,
    padding: 14,
    borderRadius: 18,
    background: "#ffffff",
    border: "1px solid #e5e7eb",
    maxHeight: "80vh",
    overflow: "auto",
    lineHeight: 1.5
  },
  sectionBlock: {
    marginBottom: 16
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: 600,
    marginBottom: 6
  },
  table: {
    width: "100%",
    borderCollapse: "collapse",
    fontSize: 12,
    borderRadius: 10,
    overflow: "hidden"
  },
  rawMarkdownBlock: {
    marginTop: 18,
    borderTop: "1px dashed #e5e7eb",
    paddingTop: 10
  },
  rawMarkdownTitle: {
    fontSize: 13,
    fontWeight: 600,
    marginBottom: 4
  },
  rawMarkdownContent: {
    fontSize: 12,
    color: "#4b5563"
  },
  jsonViewer: {
    maxHeight: "600px",
    overflow: "auto",
    background: "#1e293b",
    borderRadius: 8,
    padding: 12,
    border: "1px solid #334155"
  },
  jsonContent: {
    margin: 0,
    fontSize: 12,
    fontFamily: "Menlo, Monaco, Consolas, 'Courier New', monospace",
    color: "#e2e8f0",
    lineHeight: 1.5,
    whiteSpace: "pre-wrap",
    wordBreak: "break-word"
  }
};

export default IndexPage;
