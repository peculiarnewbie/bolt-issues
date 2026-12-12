import { Elysia } from "elysia";
import { application } from "./application";

// A separate AOT graph. No issue routes are compiled for an empty build.
export const app = application(new Elysia(), false);
