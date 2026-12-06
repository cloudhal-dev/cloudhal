/**
 * RFC-0055 §10: a Table's `sort.field` names one of its columns. Columns given as a binding (a
 * `choose` between column sets in the data, say) are only known when drawn, so they are not checked.
 */
import type { SurfaceComponent } from "@cloudhal/core-contracts";
import type { PropsIssue } from "../../blocks.ts";
import { isObj } from "../shared.ts";

export function checkTables(components: readonly SurfaceComponent[], issues: PropsIssue[]): void {
  components.forEach((c, i) => {
    if (c.component !== "Table" || !isObj(c.props) || !isObj(c.props.sort)) return;
    if (!Array.isArray(c.props.columns)) return;
    const field = c.props.sort.field;
    const fields = c.props.columns.filter(isObj).map((col) => col.field);
    if (typeof field === "string" && !fields.includes(field))
      issues.push({
        path: `/components/${i}/props/sort/field`,
        message: `sort.field must name a column (${fields.filter((f) => typeof f === "string").join(", ")})`,
      });
  });
}
