import {
  GraphQLError,
  Kind,
  type FieldNode,
  type OperationDefinitionNode,
  type ValidationContext,
  type ValidationRule,
} from "graphql";
import { walkSelections, type Measure } from "./walkSelections.js";

const sum = (a: number, b: number) => a + b;

// cost weights: an object costs more than a scalar, and everything nested
// inside it is weighted up, so deep queries get expensive quickly
const SCALAR_COST = 1;
const OBJECT_COST = 2;
const NESTING_FACTOR = 1.5;

/** A rule that rejects any operation measuring more than `limit`. */
function limitRule(
  label: string,
  limit: number,
  measure: Measure,
  ownValue: (operation: OperationDefinitionNode) => number = () => 0,
): ValidationRule {
  return (context: ValidationContext) => {
    const measureSelections = walkSelections(context, measure);
    return {
      OperationDefinition(operation) {
        const found =
          ownValue(operation) + measureSelections(operation.selectionSet);
        if (found > limit) {
          context.reportError(
            new GraphQLError(
              `${label} limit of ${limit} exceeded, found ${found}.`,
              { nodes: operation },
            ),
          );
        }
      },
    };
  };
}

/** How many levels of fields an operation nests. */
export function maxDepth(limit: number): ValidationRule {
  return limitRule("Query depth", limit, {
    // the introspection query is deeper than any limit we'd want; it is only
    // enabled in development
    field: (node, children) =>
      node.name.value === "__schema" ? 0 : 1 + children,
    combine: Math.max,
  });
}

export function maxAliases(limit: number): ValidationRule {
  return limitRule("Aliases", limit, {
    field: (node, children) => {
      const alias = node.alias?.value;
      // clients and tools alias __typename freely, and it costs nothing
      const counts =
        alias !== undefined &&
        alias !== "__typename" &&
        node.name.value !== "__typename";
      return (counts ? 1 : 0) + children;
    },
    combine: sum,
  });
}

export function maxDirectives(limit: number): ValidationRule {
  const directivesOn = (node: { directives?: readonly unknown[] }) =>
    node.directives?.length ?? 0;
  return limitRule(
    "Directives",
    limit,
    {
      field: (node, children) => directivesOn(node) + children,
      fragment: (node, children) => directivesOn(node) + children,
      combine: sum,
    },
    directivesOn,
  );
}

// a literal page size multiplies the cost of everything on that page. A page
// size sent as a variable isn't visible here; the resolvers cap both.
function pageSizeOf(node: FieldNode): number {
  const argument = node.arguments?.find(
    ({ name }) => name.value === "first" || name.value === "last",
  );
  if (argument?.value.kind !== Kind.INT) return 1;
  return Math.max(Number(argument.value.value), 1);
}

/** A weighted estimate of the work an operation asks for. */
export function maxCost(limit: number): ValidationRule {
  return limitRule("Query cost", limit, {
    field: (node, children) => {
      if (node.name.value === "__schema") return 0;
      if (!node.selectionSet) return SCALAR_COST;
      return (OBJECT_COST + NESTING_FACTOR * children) * pageSizeOf(node);
    },
    combine: sum,
  });
}
