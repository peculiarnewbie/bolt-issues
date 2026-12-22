import { createFileRoute } from "@tanstack/solid-router";
import Pricing from "../pricing";

export const Route = createFileRoute("/pricing")({ component: Pricing });
