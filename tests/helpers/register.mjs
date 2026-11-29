/**
 * Loader entry point for the Node test suite.
 *
 * package.json runs: node --import ./tests/helpers/register.mjs --test ...
 * The import order matters: globals first, then the resolver hook, so every test
 * file and every module it imports sees the fake window and the aliases.
 */
import "./setup.mjs";
import { register } from "node:module";

register("./ts-resolver.mjs", import.meta.url);
