import { createFileRoute } from "@tanstack/solid-router";
import Landing from "../landing";

export const Route = createFileRoute("/")({ component: Landing });
