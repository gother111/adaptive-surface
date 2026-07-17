import type { JsonPrimitive } from "./contracts";

export const WORKSPACE_ALIGNED_TABLE_VERSION = 1 as const;

export const WORKSPACE_ALIGNED_TABLE_LIMITS = {
  columns: 32,
  rows: 128,
  idLength: 128,
  labelLength: 160,
  cellStringLength: 256,
} as const;

const tableKeys = new Set(["version", "title", "columns", "rows"]);
const columnKeys = new Set(["id", "label", "role"]);
const rowKeys = new Set(["id", "cells"]);
const cellKeys = new Set(["columnId", "value"]);

export type WorkspaceAlignedTableColumnRoleV1 = "row_header" | "data";

export interface WorkspaceAlignedTableColumnV1 {
  /** Producer-owned identity. It must not be derived from the mutable label. */
  id: string;
  label: string;
  role: WorkspaceAlignedTableColumnRoleV1;
}

export interface WorkspaceAlignedTableCellV1 {
  columnId: string;
  value: JsonPrimitive;
}

export interface WorkspaceAlignedTableRowV1 {
  /** Producer-owned identity. It must survive label changes and reordering. */
  id: string;
  cells: WorkspaceAlignedTableCellV1[];
}

export interface WorkspaceAlignedTableV1 {
  version: typeof WORKSPACE_ALIGNED_TABLE_VERSION;
  title: string;
  columns: WorkspaceAlignedTableColumnV1[];
  rows: WorkspaceAlignedTableRowV1[];
}

export type WorkspaceAlignedTableReadResult =
  | { status: "invalid"; table: null; errors: string[] }
  | { status: "valid"; table: WorkspaceAlignedTableV1; errors: [] };

/**
 * Validates the complete producer-owned table payload. The schema is closed,
 * bounded, and data-only. Any malformed field rejects the entire payload so
 * the representation registry can fail closed to the legacy table renderer.
 */
export function readWorkspaceAlignedTableV1(
  value: unknown,
  reservedObjectIds: ReadonlySet<string> = new Set(),
): WorkspaceAlignedTableReadResult {
  if (!isRecord(value) || !hasExactKeys(value, tableKeys)) {
    return invalid("alignedTable must contain only version, title, columns, and rows.");
  }
  if (value.version !== WORKSPACE_ALIGNED_TABLE_VERSION) {
    return invalid("alignedTable.version is unsupported.");
  }
  const title = readLabel(value.title);
  if (title === null) {
    return invalid("alignedTable.title is invalid.");
  }
  if (
    !Array.isArray(value.columns)
    || value.columns.length === 0
    || value.columns.length > WORKSPACE_ALIGNED_TABLE_LIMITS.columns
  ) {
    return invalid(
      `alignedTable.columns must contain 1-${WORKSPACE_ALIGNED_TABLE_LIMITS.columns} items.`,
    );
  }
  if (
    !Array.isArray(value.rows)
    || value.rows.length === 0
    || value.rows.length > WORKSPACE_ALIGNED_TABLE_LIMITS.rows
  ) {
    return invalid(
      `alignedTable.rows must contain 1-${WORKSPACE_ALIGNED_TABLE_LIMITS.rows} items.`,
    );
  }

  const semanticIds = new Set(reservedObjectIds);
  const columns: WorkspaceAlignedTableColumnV1[] = [];
  let rowHeaderCount = 0;
  for (let index = 0; index < value.columns.length; index += 1) {
    const rawColumn = value.columns[index];
    if (!isRecord(rawColumn) || !hasExactKeys(rawColumn, columnKeys)) {
      return invalid(`alignedTable column at index ${index} has an invalid shape.`);
    }
    const id = readId(rawColumn.id);
    const label = readLabel(rawColumn.label);
    const role = rawColumn.role;
    if (
      id === null
      || label === null
      || (role !== "row_header" && role !== "data")
    ) {
      return invalid(`alignedTable column at index ${index} is invalid.`);
    }
    if (semanticIds.has(id)) {
      return invalid(`alignedTable column id ${id} is duplicated or reserved.`);
    }
    semanticIds.add(id);
    if (role === "row_header") rowHeaderCount += 1;
    columns.push({ id, label, role });
  }
  if (rowHeaderCount !== 1) {
    return invalid("alignedTable requires exactly one row_header column.");
  }

  const columnIds = new Set(columns.map((column) => column.id));
  const rows: WorkspaceAlignedTableRowV1[] = [];
  for (let rowIndex = 0; rowIndex < value.rows.length; rowIndex += 1) {
    const rawRow = value.rows[rowIndex];
    if (!isRecord(rawRow) || !hasExactKeys(rawRow, rowKeys)) {
      return invalid(`alignedTable row at index ${rowIndex} has an invalid shape.`);
    }
    const id = readId(rawRow.id);
    if (id === null || semanticIds.has(id) || !Array.isArray(rawRow.cells)) {
      return invalid(`alignedTable row at index ${rowIndex} is invalid or duplicated.`);
    }
    if (rawRow.cells.length !== columns.length) {
      return invalid(`alignedTable row ${id} must contain one cell per column.`);
    }

    const cells: WorkspaceAlignedTableCellV1[] = [];
    const cellColumnIds = new Set<string>();
    for (let cellIndex = 0; cellIndex < rawRow.cells.length; cellIndex += 1) {
      const rawCell = rawRow.cells[cellIndex];
      if (!isRecord(rawCell) || !hasExactKeys(rawCell, cellKeys)) {
        return invalid(`alignedTable cell ${rowIndex}:${cellIndex} has an invalid shape.`);
      }
      const columnId = readId(rawCell.columnId);
      if (
        columnId === null
        || !columnIds.has(columnId)
        || cellColumnIds.has(columnId)
        || !isCellValue(rawCell.value)
      ) {
        return invalid(`alignedTable cell ${rowIndex}:${cellIndex} is invalid or duplicated.`);
      }
      cellColumnIds.add(columnId);
      cells.push({ columnId, value: rawCell.value });
    }
    if (cellColumnIds.size !== columns.length) {
      return invalid(`alignedTable row ${id} must bind every declared column exactly once.`);
    }
    semanticIds.add(id);
    rows.push({ id, cells });
  }

  return {
    status: "valid",
    table: {
      version: WORKSPACE_ALIGNED_TABLE_VERSION,
      title,
      columns,
      rows,
    },
    errors: [],
  };
}

function isCellValue(value: unknown): value is JsonPrimitive {
  if (value === null || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  return typeof value === "string"
    && value.length <= WORKSPACE_ALIGNED_TABLE_LIMITS.cellStringLength
    && !hasControlCharacters(value);
}

function readId(value: unknown): string | null {
  if (
    typeof value !== "string"
    || value.length === 0
    || value.length > WORKSPACE_ALIGNED_TABLE_LIMITS.idLength
    || !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(value)
  ) {
    return null;
  }
  return value;
}

function readLabel(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const label = value.trim();
  if (
    label.length === 0
    || label.length > WORKSPACE_ALIGNED_TABLE_LIMITS.labelLength
    || hasControlCharacters(label)
  ) {
    return null;
  }
  return label;
}

function hasControlCharacters(value: string) {
  return /[\u0000-\u001F\u007F]/.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function hasExactKeys(value: Record<string, unknown>, allowed: ReadonlySet<string>) {
  const keys = Reflect.ownKeys(value);
  return keys.length === allowed.size && keys.every(
    (key) => typeof key === "string" && allowed.has(key),
  );
}

function invalid(error: string): WorkspaceAlignedTableReadResult {
  return { status: "invalid", table: null, errors: [error] };
}
