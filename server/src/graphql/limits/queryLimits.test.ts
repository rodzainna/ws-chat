import { ApolloServer } from "@apollo/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { typeDefs } from "../schema.js";
import { queryLimits } from "./index.js";

// the real schema and options through a real ApolloServer, to prove the limits
// are wired in. No resolvers: every query here is rejected or trivial.
const server = new ApolloServer({ typeDefs, ...queryLimits });

beforeAll(() => server.start());
afterAll(() => server.stop());

async function firstError(query: string): Promise<string | undefined> {
  const { body } = await server.executeOperation({ query });
  if (body.kind !== "single") throw new Error("expected a single result");
  return body.singleResult.errors?.[0]?.message;
}

const repeat = (count: number, part: (index: number) => string) =>
  Array.from({ length: count }, (_, i) => part(i)).join(" ");

describe("queryLimits", () => {
  it("accepts an ordinary query", async () => {
    expect(await firstError("{ __typename }")).toBeUndefined();
  });

  it.each([
    [
      "tokens",
      `{ ${repeat(1100, () => "__typename")} }`,
      "more than 1000 tokens",
    ],
    [
      "depth",
      `{ me ${"{ a ".repeat(10)}${"}".repeat(10)} }`,
      "Query depth limit of 10",
    ],
    [
      "aliases",
      `{ ${repeat(16, (i) => `a${i}: me { id }`)} }`,
      "Aliases limit of 15",
    ],
    [
      "directives",
      `{ me { id ${repeat(51, () => "@include(if: true)")} } }`,
      "Directives limit of 50",
    ],
    [
      "cost",
      "{ users(first: 2000) { edges { node { id } } } }",
      "Query cost limit of 5000",
    ],
  ])("enforces the %s limit", async (_name, query, message) => {
    expect(await firstError(query)).toContain(message);
  });

  it("does not suggest field names", async () => {
    const message = await firstError("{ mee { id } }");
    expect(message).toContain('Cannot query field "mee"');
    expect(message).not.toContain("Did you mean");
  });
});
