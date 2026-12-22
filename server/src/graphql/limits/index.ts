import type { ApolloServerOptions, BaseContext } from "@apollo/server";
import { maxAliases, maxCost, maxDepth, maxDirectives } from "./rules.js";

/**
 * Spread into the ApolloServer options. These all run before any resolver, so
 * a rejected query never reaches the database.
 */
export const queryLimits = {
  parseOptions: { maxTokens: 1000 },
  // hides "Did you mean ...?" hints, which help enumerate the schema even with
  // introspection off
  validationOptions: { hideSuggestions: true },
  validationRules: [
    maxDepth(10),
    // depth alone doesn't stop one expensive field repeated under many aliases
    maxAliases(15),
    maxDirectives(50),
    maxCost(5000),
  ],
} satisfies Partial<ApolloServerOptions<BaseContext>>;
