import { useId } from "react";
import { useWorkspacePresentationScroll } from "@/components/workspace/workspace-presentation-scroll";
import {
  readWorkspaceSurfaceSemanticMetadata,
  type CompiledSurfacePlanV1,
  type JsonPrimitive,
  type WorkspaceAlignedTableColumnV1,
  type WorkspaceAlignedTableRowV1,
} from "@/surface-compiler";
import type { SurfaceInstance } from "@/workspace/types";

export interface CompiledAlignedTableModel {
  surfaceId: string;
  title: string;
  columns: WorkspaceAlignedTableColumnV1[];
  rows: WorkspaceAlignedTableRowV1[];
  selectedRowIds: string[];
}

export function selectCompiledAlignedTable(
  surface: SurfaceInstance,
  plan: CompiledSurfacePlanV1,
): CompiledAlignedTableModel | null {
  if (
    surface.kind !== "table"
    || surface.status !== "active"
    || plan.focalObjectId !== surface.id
    || plan.representation.kind !== "aligned_table"
  ) {
    return null;
  }

  const metadata = readWorkspaceSurfaceSemanticMetadata(
    surface.props,
    new Set([surface.id]),
  );
  const table = metadata.status === "valid"
    ? metadata.metadata.alignedTable ?? null
    : null;
  if (table === null) return null;

  const selectedObjectIds = new Set(plan.selectedObjectIds);
  return {
    surfaceId: surface.id,
    title: table.title,
    columns: table.columns.map((column) => ({ ...column })),
    rows: table.rows.map((row) => ({
      ...row,
      cells: row.cells.map((cell) => ({ ...cell })),
    })),
    selectedRowIds: table.rows
      .filter((row) => selectedObjectIds.has(row.id))
      .map((row) => row.id),
  };
}

export function CompiledAlignedTable({ model }: { model: CompiledAlignedTableModel }) {
  const titleId = useId();
  const selectedRowIds = new Set(model.selectedRowIds);
  const presentationScroll = useWorkspacePresentationScroll(
    "aligned-table:viewport",
    "both",
  );

  return (
    <section
      aria-labelledby={titleId}
      className="surface-panel overflow-hidden p-3 sm:p-4"
      data-compiler-representation="aligned_table"
      data-workspace-representation-renderer="compiled_aligned_table"
      data-semantic-id={model.surfaceId}
    >
      <h2 id={titleId} className="mb-2 text-sm font-semibold sm:mb-4">
        {model.title}
      </h2>
      <div
        ref={presentationScroll.ref}
        aria-labelledby={titleId}
        data-presentation-scroll-id={presentationScroll.scrollKey ?? undefined}
        className="overflow-auto rounded-md border border-border-subtle"
        onKeyDown={presentationScroll.onKeyDown}
        onScroll={presentationScroll.onScroll}
        role="region"
        tabIndex={0}
      >
        <table className="min-w-full border-collapse text-start text-xs">
          <caption className="sr-only">{model.title}</caption>
          <thead className="bg-surface-2">
            <tr>
              {model.columns.map((column) => (
                <th
                  className={`sticky top-0 whitespace-nowrap border-b border-e border-border-subtle bg-surface-2 p-2 font-medium last:border-e-0 ${
                    column.role === "row_header" ? "start-0 z-30" : "z-20"
                  }`}
                  data-column-role={column.role}
                  data-semantic-id={column.id}
                  key={column.id}
                  scope="col"
                >
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {model.rows.map((row) => {
              const cellsByColumnId = new Map(
                row.cells.map((cell) => [cell.columnId, cell.value]),
              );
              const selected = selectedRowIds.has(row.id);
              return (
                <tr
                  aria-selected={selected || undefined}
                  className="border-b border-border-subtle last:border-b-0"
                  data-semantic-id={row.id}
                  data-selection-state={selected ? "selected" : undefined}
                  key={row.id}
                >
                  {model.columns.map((column) => {
                    const value = cellsByColumnId.get(column.id) ?? null;
                    const semanticId = `${row.id}:${column.id}`;
                    const className =
                      "whitespace-nowrap border-e border-border-subtle p-2 text-muted-foreground last:border-e-0";
                    return column.role === "row_header" ? (
                      <th
                        className={`${className} sticky start-0 z-10 bg-surface-1 font-medium text-foreground`}
                        data-semantic-id={semanticId}
                        key={column.id}
                        scope="row"
                      >
                        {displayCellValue(value)}
                        {selected ? <span className="sr-only">, selected</span> : null}
                      </th>
                    ) : (
                      <td
                        className={className}
                        data-semantic-id={semanticId}
                        key={column.id}
                      >
                        {displayCellValue(value)}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function displayCellValue(value: JsonPrimitive) {
  if (value === null) return "Null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "string" && value.length === 0) return "Empty string";
  return String(value);
}
