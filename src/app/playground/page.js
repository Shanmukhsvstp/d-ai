"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { apiFetch, clearToken, getToken } from "@/lib/api";
import styles from "./page.module.css";

const actions = ["select", "insert", "update", "delete", "create_table"];
const operators = [
  ["equals", "equals"],
  ["not_equals", "does not equal"],
  ["contains", "contains"],
  ["starts_with", "starts with"],
  ["ends_with", "ends with"],
  ["greater_than", "greater than"],
  ["less_than", "less than"],
  ["greater_or_equal", "at least"],
  ["less_or_equal", "at most"],
  ["is_null", "is empty"],
  ["is_not_null", "is not empty"],
  ["in", "is one of"],
];
const types = ["TEXT", "VARCHAR", "INTEGER", "BIGINT", "DECIMAL", "BOOLEAN", "TIMESTAMP", "JSON"];

function parseValue(value, type) {
  const normalizedType = type.toLowerCase();
  if (value === "") return "";
  if (normalizedType.includes("bool")) return value === "true";
  if (/numeric|decimal/.test(normalizedType)) return value;
  if (/int/.test(normalizedType)) return value;
  if (/real|double|float/.test(normalizedType)) {
    const number = Number(value);
    return Number.isNaN(number) ? value : number;
  }
  if (normalizedType.includes("json")) {
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }
  return value;
}

function columnsFor(schema, tableName) {
  return schema.find((table) => table.name === tableName)?.columns ?? [];
}

function displayValue(value) {
  if (value === null || value === undefined) return "—";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

export default function Playground() {
  const router = useRouter();
  const [schema, setSchema] = useState([]);
  const [tableName, setTableName] = useState("");
  const [action, setAction] = useState("select");
  const [selectedColumns, setSelectedColumns] = useState([]);
  const [joins, setJoins] = useState([]);
  const [filters, setFilters] = useState([]);
  const [orderBy, setOrderBy] = useState([]);
  const [limit, setLimit] = useState(100);
  const [values, setValues] = useState({});
  const [newTableName, setNewTableName] = useState("");
  const [newColumns, setNewColumns] = useState([
    { name: "id", type: "BIGINT", primary_key: true, nullable: false },
  ]);
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");

  async function loadSchema() {
    setLoading(true);
    setError("");
    try {
      const response = await apiFetch("/playground/schema");
      if (response.status === 401) {
        clearToken();
        router.replace("/");
        return;
      }
      const data = await response.json();
      if (!response.ok) throw new Error(data?.detail || "Unable to load database schema");
      setSchema(data.tables ?? []);
      setTableName((current) => current || data.tables?.[0]?.name || "");
    } catch (loadError) {
      setError(loadError.message || "Unable to load database schema");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!getToken()) {
      router.replace("/");
      return;
    }
    loadSchema();
  }, [router]);

  const baseColumns = useMemo(
    () => columnsFor(schema, tableName),
    [schema, tableName],
  );
  const joinedTables = useMemo(
    () => [tableName, ...joins.map((join) => join.right_table)].filter(Boolean),
    [tableName, joins],
  );
  const selectableColumns = useMemo(
    () =>
      joinedTables.flatMap((name) =>
        columnsFor(schema, name).map((column) => ({
          ...column,
          key: `${name}.${column.name}`,
        })),
      ),
    [schema, joinedTables],
  );

  function changeTable(name) {
    setTableName(name);
    setSelectedColumns([]);
    setJoins([]);
    setFilters([]);
    setOrderBy([]);
    setValues({});
    setResult(null);
  }

  function toggleColumn(key, checked) {
    if (selectedColumns.length === 0) {
      if (checked) return;
      setSelectedColumns(selectableColumns.map((column) => column.key).filter((item) => item !== key));
      return;
    }
    setSelectedColumns((current) =>
      checked ? [...current, key] : current.filter((item) => item !== key),
    );
  }

  function addFilter() {
    setFilters((current) => [
      ...current,
      {
        table: tableName,
        column: columnsFor(schema, tableName)[0]?.name ?? "",
        operator: "equals",
        value: "",
      },
    ]);
  }

  function addJoin() {
    const otherTable = schema.find((table) => table.name !== tableName);
    if (!otherTable) return;
    setJoins((current) => [
      ...current,
      {
        left_table: current.length ? current[current.length - 1].right_table : tableName,
        left_column: "",
        right_table: otherTable.name,
        right_column: "",
        type: "inner",
      },
    ]);
  }

  function addSort() {
    setOrderBy((current) => [
      ...current,
      { table: tableName, column: baseColumns[0]?.name ?? "", direction: "asc" },
    ]);
  }

  function updateFilter(index, key, value) {
    setFilters((current) =>
      current.map((filter, item) => item === index ? { ...filter, [key]: value } : filter),
    );
  }

  function updateJoin(index, key, value) {
    setJoins((current) =>
      current.map((join, item) =>
        item === index
          ? {
              ...join,
              [key]: value,
              ...(key === "left_table" ? { left_column: "" } : {}),
              ...(key === "right_table" ? { right_column: "" } : {}),
            }
          : join,
      ),
    );
  }

  async function runOperation(event) {
    event.preventDefault();
    if (action === "delete" && !window.confirm("Delete matching rows? This cannot be undone.")) return;
    setRunning(true);
    setError("");
    setResult(null);

    const payload = {
      action,
      table: tableName,
      limit: Number(limit),
      columns: selectedColumns,
      joins,
      filters: filters.map((filter) => {
        const column = columnsFor(schema, filter.table).find((item) => item.name === filter.column);
        const value = filter.operator === "in"
          ? filter.value.split(",").map((part) => parseValue(part.trim(), column?.type ?? "TEXT"))
          : parseValue(filter.value, column?.type ?? "TEXT");
        return {
          ...filter,
          value: ["is_null", "is_not_null"].includes(filter.operator) ? null : value,
        };
      }),
      order_by: orderBy,
      values: Object.fromEntries(
        Object.entries(values).filter(([, value]) => value !== ""),
      ),
      new_table_name: newTableName,
      new_table_columns: newColumns,
    };

    try {
      const response = await apiFetch("/playground/query", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      if (response.status === 401) {
        clearToken();
        router.replace("/");
        return;
      }
      const data = await response.json();
      if (!response.ok) throw new Error(data?.detail || "Database operation failed");
      setResult(data);
      if (action === "create_table") {
        setNewTableName("");
        await loadSchema();
      }
    } catch (operationError) {
      setError(operationError.message || "Database operation failed");
    } finally {
      setRunning(false);
    }
  }

  function renderValueFields() {
    return (
      <div className={styles.fieldsGrid}>
        {baseColumns.map((column) => (
          <label className={styles.field} key={column.name}>
            <span>{column.name}{column.primary_key && <small> primary key</small>}</span>
            <input
              value={values[column.name] ?? ""}
              onChange={(event) => setValues((current) => ({ ...current, [column.name]: event.target.value }))}
              placeholder={column.has_default ? "Uses database default when blank" : column.type}
            />
          </label>
        ))}
      </div>
    );
  }

  if (loading) return <main className={styles.loading}>Opening database playground…</main>;

  if (error && schema.length === 0) {
    return (
      <main className={styles.accessDenied}>
        <div className={styles.accessIcon}>!</div>
        <p className={styles.eyebrow}>DATABASE PLAYGROUND</p>
        <h1>Access unavailable</h1>
        <p>{error}</p>
        <button className={styles.secondaryButton} onClick={() => router.push("/chat")}>Back to chat</button>
      </main>
    );
  }

  return (
    <main className={styles.shell}>
      <aside className={styles.sidebar}>
        <a className={styles.brand} href="/chat"><span className={styles.brandIcon}>D</span><span>D-AI <small>WORKSPACE</small></span></a>
        <div className={styles.sideLabel}>DATABASE</div>
        <button className={styles.sideItemActive}><span className={styles.sideGlyph}>⌘</span> Playground</button>
        <div className={styles.sideLabel}>TABLES <span>{schema.length}</span></div>
        <div className={styles.tableList}>
          {schema.map((table) => (
            <button
              className={`${styles.tableItem} ${table.name === tableName ? styles.tableItemSelected : ""}`}
              key={table.name}
              onClick={() => changeTable(table.name)}
            >
              <span className={styles.tableGlyph}>▦</span>{table.name}<span className={styles.tableCount}>{table.columns.length}</span>
            </button>
          ))}
          {schema.length === 0 && <p className={styles.emptySidebar}>No public tables found.</p>}
        </div>
        <div className={styles.sidebarFooter}>
          <span className={styles.statusDot} /> Connected to database
          <a href="/chat">← Back to chat</a>
        </div>
      </aside>

      <section className={styles.workspace}>
        <header className={styles.topbar}>
          <div className={styles.breadcrumb}><span>Workspace</span><b>/</b><strong>Playground</strong></div>
          <button className={styles.refreshButton} onClick={loadSchema} disabled={loading}>↻ <span>Refresh schema</span></button>
        </header>

        <div className={styles.content}>
          <div className={styles.pageHeading}>
            <div>
              <p className={styles.eyebrow}>DATABASE WORKSPACE</p>
              <h1>Playground</h1>
              <p className={styles.subheading}>Explore and manage your data with visual query building.</p>
            </div>
            <div className={styles.adminBadge}><span /> Admin access</div>
          </div>

          <div className={styles.builderCard}>
            <div className={styles.actionTabs} role="tablist" aria-label="Database operation">
              {actions.map((item) => (
                <button
                  key={item}
                  role="tab"
                  aria-selected={action === item}
                  className={`${styles.actionTab} ${action === item ? styles.actionTabActive : ""}`}
                  onClick={() => { setAction(item); setError(""); setResult(null); }}
                >
                  {item === "create_table" ? "CREATE TABLE" : item.toUpperCase()}
                </button>
              ))}
            </div>

            <form onSubmit={runOperation}>
              {action === "create_table" ? (
                <div className={styles.operationBody}>
                  <div className={styles.sectionHeading}>
                    <div><h2>Create a table</h2><p>Choose a name and define its columns.</p></div>
                  </div>
                  <label className={styles.field}>
                    <span>Table name</span>
                    <input value={newTableName} onChange={(event) => setNewTableName(event.target.value)} placeholder="e.g. projects" required />
                  </label>
                  <div className={styles.columnBuilder}>
                    <div className={styles.columnBuilderHeader}><strong>Columns</strong><span>Name, type, and constraints</span></div>
                    {newColumns.map((column, index) => (
                      <div className={styles.newColumnRow} key={index}>
                        <input aria-label="Column name" value={column.name} onChange={(event) => setNewColumns((current) => current.map((item, i) => i === index ? { ...item, name: event.target.value } : item))} placeholder="column_name" required />
                        <select aria-label="Column type" value={column.type} onChange={(event) => setNewColumns((current) => current.map((item, i) => i === index ? { ...item, type: event.target.value } : item))}>
                          {types.map((type) => <option key={type}>{type}</option>)}
                        </select>
                        <label className={styles.checkLabel}><input type="checkbox" checked={column.primary_key} onChange={(event) => setNewColumns((current) => current.map((item, i) => i === index ? { ...item, primary_key: event.target.checked } : item))} /> Primary key</label>
                        <button type="button" className={styles.removeButton} onClick={() => setNewColumns((current) => current.filter((_, i) => i !== index))} aria-label="Remove column">×</button>
                      </div>
                    ))}
                    <button type="button" className={styles.addButton} onClick={() => setNewColumns((current) => [...current, { name: "", type: "TEXT", nullable: true, primary_key: false }])}>＋ Add column</button>
                  </div>
                </div>
              ) : (
                <div className={styles.operationBody}>
                  <div className={styles.sectionHeading}>
                    <div><h2>{action === "select" ? "Build a query" : `${action[0].toUpperCase()}${action.slice(1)} rows`}</h2><p>Choose a table and configure the operation.</p></div>
                  </div>
                  <label className={styles.field}>
                    <span>Table</span>
                    <select value={tableName} onChange={(event) => changeTable(event.target.value)} required>
                      {schema.map((table) => <option key={table.name} value={table.name}>{table.name}</option>)}
                    </select>
                  </label>

                  {action === "select" && (
                    <>
                      <section className={styles.builderSection}>
                        <div className={styles.sectionTitle}><h3>Columns</h3><span>Select the fields to show</span></div>
                        <div className={styles.columnChips}>
                          {selectableColumns.map((column) => (
                            <label className={styles.columnChip} key={column.key}>
                              <input type="checkbox" checked={selectedColumns.length === 0 || selectedColumns.includes(column.key)} onChange={(event) => toggleColumn(column.key, event.target.checked)} />
                              <span>{column.key}</span>
                            </label>
                          ))}
                          {selectableColumns.length === 0 && <span className={styles.muted}>No columns available.</span>}
                        </div>
                      </section>

                      <section className={styles.builderSection}>
                        <div className={styles.sectionTitle}><div><h3>Join</h3><span>Combine rows from related tables</span></div><button type="button" className={styles.addButton} onClick={addJoin} disabled={schema.length < 2}>＋ Add join</button></div>
                        {joins.map((join, index) => (
                          <div className={styles.joinRow} key={index}>
                            <select aria-label="Join type" value={join.type} onChange={(event) => updateJoin(index, "type", event.target.value)}>
                              <option value="inner">INNER JOIN</option><option value="left">LEFT JOIN</option>
                            </select>
                            <select aria-label="Left table" value={join.left_table} onChange={(event) => updateJoin(index, "left_table", event.target.value)}>
                              {joinedTables.map((name) => <option key={name}>{name}</option>)}
                            </select>
                            <select aria-label="Left join column" value={join.left_column} onChange={(event) => updateJoin(index, "left_column", event.target.value)} required>
                              <option value="">Column…</option>{columnsFor(schema, join.left_table).map((column) => <option key={column.name}>{column.name}</option>)}
                            </select>
                            <span className={styles.joinEquals}>=</span>
                            <select aria-label="Right table" value={join.right_table} onChange={(event) => updateJoin(index, "right_table", event.target.value)}>
                              {schema.filter((table) => !joinedTables.includes(table.name) || table.name === join.right_table).map((table) => <option key={table.name}>{table.name}</option>)}
                            </select>
                            <select aria-label="Right join column" value={join.right_column} onChange={(event) => updateJoin(index, "right_column", event.target.value)} required>
                              <option value="">Column…</option>{columnsFor(schema, join.right_table).map((column) => <option key={column.name}>{column.name}</option>)}
                            </select>
                            <button type="button" className={styles.removeButton} onClick={() => setJoins((current) => current.filter((_, i) => i !== index))} aria-label="Remove join">×</button>
                          </div>
                        ))}
                      </section>

                      <section className={styles.builderSection}>
                        <div className={styles.sectionTitle}><div><h3>Filter</h3><span>Only return rows that match</span></div><button type="button" className={styles.addButton} onClick={addFilter}>＋ Add filter</button></div>
                        {filters.map((filter, index) => (
                          <div className={styles.filterRow} key={index}>
                            <select aria-label="Filter table" value={filter.table} onChange={(event) => updateFilter(index, "table", event.target.value)}>
                              {joinedTables.map((name) => <option key={name}>{name}</option>)}
                            </select>
                            <select aria-label="Filter column" value={filter.column} onChange={(event) => updateFilter(index, "column", event.target.value)} required>
                              {columnsFor(schema, filter.table).map((column) => <option key={column.name}>{column.name}</option>)}
                            </select>
                            <select aria-label="Filter operator" value={filter.operator} onChange={(event) => updateFilter(index, "operator", event.target.value)}>
                              {operators.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
                            </select>
                            {!["is_null", "is_not_null"].includes(filter.operator) && (
                              <input aria-label="Filter value" value={filter.value} onChange={(event) => updateFilter(index, "value", event.target.value)} placeholder={filter.operator === "in" ? "Separate values with commas" : "Value"} required />
                            )}
                            <button type="button" className={styles.removeButton} onClick={() => setFilters((current) => current.filter((_, i) => i !== index))} aria-label="Remove filter">×</button>
                          </div>
                        ))}
                      </section>

                      <section className={styles.builderSection}>
                        <div className={styles.sectionTitle}><div><h3>Sort & limit</h3><span>Control ordering and result size</span></div><button type="button" className={styles.addButton} onClick={addSort}>＋ Add sort</button></div>
                        {orderBy.map((sort, index) => (
                          <div className={styles.filterRow} key={index}>
                            <select aria-label="Sort table" value={sort.table} onChange={(event) => setOrderBy((current) => current.map((item, i) => i === index ? { ...item, table: event.target.value, column: "" } : item))}>
                              {joinedTables.map((name) => <option key={name}>{name}</option>)}
                            </select>
                            <select aria-label="Sort column" value={sort.column} onChange={(event) => setOrderBy((current) => current.map((item, i) => i === index ? { ...item, column: event.target.value } : item))}>
                              {columnsFor(schema, sort.table).map((column) => <option key={column.name}>{column.name}</option>)}
                            </select>
                            <select aria-label="Sort direction" value={sort.direction} onChange={(event) => setOrderBy((current) => current.map((item, i) => i === index ? { ...item, direction: event.target.value } : item))}>
                              <option value="asc">Ascending</option><option value="desc">Descending</option>
                            </select>
                            <button type="button" className={styles.removeButton} onClick={() => setOrderBy((current) => current.filter((_, i) => i !== index))} aria-label="Remove sort">×</button>
                          </div>
                        ))}
                        <label className={`${styles.field} ${styles.limitField}`}><span>Maximum rows</span><input type="number" min="1" max="500" value={limit} onChange={(event) => setLimit(event.target.value)} /></label>
                      </section>
                    </>
                  )}

                  {["insert", "update"].includes(action) && (
                    <section className={styles.builderSection}>
                      <div className={styles.sectionTitle}><div><h3>{action === "insert" ? "New row values" : "Values to set"}</h3><span>Blank values are omitted</span></div></div>
                      {renderValueFields()}
                    </section>
                  )}

                  {action !== "select" && action !== "insert" && action !== "create_table" && (
                    <section className={styles.builderSection}>
                      <div className={styles.sectionTitle}><div><h3>Filter</h3><span>Required to protect against accidental bulk changes</span></div><button type="button" className={styles.addButton} onClick={addFilter}>＋ Add filter</button></div>
                      {filters.map((filter, index) => (
                        <div className={styles.filterRow} key={index}>
                          <select aria-label="Filter column" value={filter.column} onChange={(event) => updateFilter(index, "column", event.target.value)}>
                            {baseColumns.map((column) => <option key={column.name}>{column.name}</option>)}
                          </select>
                          <select aria-label="Filter operator" value={filter.operator} onChange={(event) => updateFilter(index, "operator", event.target.value)}>
                            {operators.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
                          </select>
                          {!["is_null", "is_not_null"].includes(filter.operator) && (
                            <input aria-label="Filter value" value={filter.value} onChange={(event) => updateFilter(index, "value", event.target.value)} placeholder="Value" required />
                          )}
                          <button type="button" className={styles.removeButton} onClick={() => setFilters((current) => current.filter((_, i) => i !== index))} aria-label="Remove filter">×</button>
                        </div>
                      ))}
                    </section>
                  )}
                </div>
              )}
              {error && <div className={styles.errorBanner}>{error}</div>}
              <div className={styles.formFooter}>
                <span><span className={styles.secureIcon}>◇</span> Operations run with your admin permissions</span>
                <button className={styles.runButton} type="submit" disabled={running || (action !== "create_table" && !tableName)}>
                  {running ? "Running…" : action === "select" ? "Run query  →" : action === "create_table" ? "Create table  →" : `${action[0].toUpperCase()}${action.slice(1)}  →`}
                </button>
              </div>
            </form>
          </div>

          {result && (
            <section className={styles.resultCard}>
              <div className={styles.resultHeader}>
                <div><p className={styles.eyebrow}>RESULT</p><h2>{result.action === "select" ? `${result.row_count} rows returned` : result.action === "create_table" ? `Table ${result.table} created` : `${result.affected_rows ?? 0} rows affected`}</h2></div>
                <span className={styles.successBadge}>✓ Complete</span>
              </div>
              {result.rows?.length > 0 && (
                <div className={styles.resultTableWrap}>
                  <table className={styles.resultTable}>
                    <thead><tr>{Object.keys(result.rows[0]).map((key) => <th key={key}>{key}</th>)}</tr></thead>
                    <tbody>{result.rows.map((row, index) => <tr key={index}>{Object.entries(row).map(([key, value]) => <td key={key}>{displayValue(value)}</td>)}</tr>)}</tbody>
                  </table>
                </div>
              )}
              {result.action === "select" && result.row_count === result.limit && <p className={styles.resultNote}>Showing up to {result.limit} rows. Increase the limit to see more.</p>}
            </section>
          )}
        </div>
      </section>
    </main>
  );
}
