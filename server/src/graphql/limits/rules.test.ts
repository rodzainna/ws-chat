import { buildSchema, parse, validate, type ValidationRule } from "graphql";
import { describe, expect, it } from "vitest";
import { maxAliases, maxCost, maxDepth, maxDirectives } from "./rules.js";

const schema = buildSchema(`
  type Node { child: Node, value: Int }
  type Query { node: Node, nodes(first: Int): [Node] }
`);

function errorsFor(rule: ValidationRule, query: string): string[] {
  return validate(schema, parse(query), [rule]).map((error) => error.message);
}

// F0 spreads F1 twice, F1 spreads F2 twice...: 2^40 paths without memoization
const multiplyingFragments = `
  { node { ...F0 } }
  ${Array.from(
    { length: 40 },
    (_, i) => `fragment F${i} on Node { ...F${i + 1} ...F${i + 1} }`,
  ).join("\n")}
  fragment F40 on Node { value }
`;

const fragmentCycle = `
  { node { ...A } }
  fragment A on Node { child { ...B } }
  fragment B on Node { child { ...A } }
`;

describe.each([
  ["maxDepth", maxDepth(10)],
  ["maxAliases", maxAliases(15)],
  ["maxDirectives", maxDirectives(50)],
  ["maxCost", maxCost(5000)],
])("%s on hostile fragments", (_name, rule) => {
  it("finishes on fragments that multiply each other", () => {
    expect(() => errorsFor(rule, multiplyingFragments)).not.toThrow();
  });

  it("finishes on a fragment cycle", () => {
    expect(() => errorsFor(rule, fragmentCycle)).not.toThrow();
  });
});

describe("maxDepth", () => {
  const rule = maxDepth(3);
  const tooDeep = ["Query depth limit of 3 exceeded, found 4."];

  it("accepts a query at the limit", () => {
    expect(errorsFor(rule, "{ node { child { value } } }")).toEqual([]);
  });

  it("rejects a query past the limit", () => {
    const query = "{ node { child { child { value } } } }";
    expect(errorsFor(rule, query)).toEqual(tooDeep);
  });

  it("counts depth hidden inside a named fragment", () => {
    const query = `
      { node { ...A } }
      fragment A on Node { child { child { value } } }
    `;
    expect(errorsFor(rule, query)).toEqual(tooDeep);
  });

  it("does not count a fragment as a level", () => {
    const query = "{ node { ... on Node { child { value } } } }";
    expect(errorsFor(rule, query)).toEqual([]);
  });

  it("ignores the introspection tree", () => {
    const query = "{ __schema { types { fields { type { name } } } } }";
    expect(errorsFor(rule, query)).toEqual([]);
  });
});

describe("maxAliases", () => {
  const rule = maxAliases(3);
  const tooMany = ["Aliases limit of 3 exceeded, found 4."];

  it("accepts a query at the limit", () => {
    const query =
      "{ a: node { value } b: node { value } c: node { value } node { value } }";
    expect(errorsFor(rule, query)).toEqual([]);
  });

  it("adds up aliases at every level", () => {
    const query = "{ a: node { b: value c: child { d: value } } }";
    expect(errorsFor(rule, query)).toEqual(tooMany);
  });

  it("counts a fragment's aliases every time it is spread", () => {
    const query = `
      { node { ...A } node { ...A } }
      fragment A on Node { x: value y: value }
    `;
    expect(errorsFor(rule, query)).toEqual(tooMany);
  });

  it("does not count aliases involving __typename", () => {
    const query =
      "{ node { a: __typename b: __typename c: __typename d: __typename } }";
    expect(errorsFor(rule, query)).toEqual([]);
  });
});

describe("maxDirectives", () => {
  const rule = maxDirectives(3);
  const on = "@include(if: true)";
  const tooMany = ["Directives limit of 3 exceeded, found 4."];

  it("accepts a query at the limit", () => {
    const query = `{ node ${on} { value ${on} child ${on} { value } } }`;
    expect(errorsFor(rule, query)).toEqual([]);
  });

  it("counts fields, inline fragments, spreads and definitions", () => {
    // graphql rejects these locations for @include in a separate rule, but
    // they still have to be counted
    const query = `
      { node ${on} { ... ${on} { value } ...A ${on} } }
      fragment A on Node ${on} { value }
    `;
    expect(errorsFor(rule, query)).toEqual(tooMany);
  });

  it("counts directives on the operation itself", () => {
    const query = `query ${on} { node ${on} { value ${on} child ${on} { value } } }`;
    expect(errorsFor(rule, query)).toEqual(tooMany);
  });
});

describe("maxCost", () => {
  it("weights objects and their children", () => {
    // node: 2 + 1.5 * (value 1 + child (2 + 1.5 * 1)) = 8.75
    const query = "{ node { value child { value } } }";
    expect(errorsFor(maxCost(9), query)).toEqual([]);
    expect(errorsFor(maxCost(8), query)).toEqual([
      "Query cost limit of 8 exceeded, found 8.75.",
    ]);
  });

  it("multiplies by a literal page size", () => {
    // (2 + 1.5 * 1) * 50
    expect(errorsFor(maxCost(100), "{ nodes(first: 50) { value } }")).toEqual([
      "Query cost limit of 100 exceeded, found 175.",
    ]);
  });

  it("charges a fragment the same as writing its fields inline", () => {
    const query = `
      { node { ...A } }
      fragment A on Node { value child { value } }
    `;
    expect(errorsFor(maxCost(9), query)).toEqual([]);
  });
});
