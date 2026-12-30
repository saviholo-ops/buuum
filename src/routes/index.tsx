import { createFileRoute } from "@tanstack/react-router";
import { RaidApp } from "@/components/RaidApp";

export const Route = createFileRoute("/")({ component: RaidApp });
