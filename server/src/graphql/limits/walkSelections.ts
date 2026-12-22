import {
  Kind,
  type FieldNode,
  type FragmentDefinitionNode,
  type FragmentSpreadNode,
  type InlineFragmentNode,
  type SelectionSetNode,
  type ValidationContext,
} from "graphql";

export interface Measure {
  /** The value of one field, given the value of everything selected inside it. */
  field: (node: FieldNode, children: number) => number;
  /** Merges the values of two sibling selections. */
  combine: (a: number, b: number) => number;
  /**
   * The value of a fragment spread, definition or inline fragment. By default
   * fragments are transparent: they are worth exactly what is inside them.
   */
  fragment?: (
    node: FragmentSpreadNode | FragmentDefinitionNode | InlineFragmentNode,
    children: number,
  ) => number;
}

/** Reduces a selection set to one number, following fragments. */
export function walkSelections(
  context: ValidationContext,
  { field, combine, fragment = (_node, children) => children }: Measure,
): (selectionSet: SelectionSetNode) => number {
  // each fragment is measured once: without this, fragments that spread each
  // other repeatedly take exponential time to walk
  const definitionValues = new Map<string, number>();

  function walk(selectionSet: SelectionSetNode): number {
    let total = 0;
    for (const selection of selectionSet.selections) {
      let value: number;
      if (selection.kind === Kind.FIELD) {
        const { selectionSet: children } = selection;
        value = field(selection, children ? walk(children) : 0);
      } else if (selection.kind === Kind.INLINE_FRAGMENT) {
        value = fragment(selection, walk(selection.selectionSet));
      } else {
        value = fragment(selection, walkDefinition(selection.name.value));
      }
      total = combine(total, value);
    }
    return total;
  }

  function walkDefinition(name: string): number {
    const known = definitionValues.get(name);
    if (known !== undefined) return known;
    // placeholder so a fragment that spreads itself can't recurse forever;
    // graphql's own rules report the cycle
    definitionValues.set(name, 0);
    const definition = context.getFragment(name);
    const value = definition
      ? fragment(definition, walk(definition.selectionSet))
      : 0;
    definitionValues.set(name, value);
    return value;
  }

  return walk;
}
