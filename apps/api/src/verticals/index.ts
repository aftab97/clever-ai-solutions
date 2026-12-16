import type { VerticalId } from "@cas/shared";
import { lettingAgent } from "./letting-agent";
import type { VerticalModule } from "./types";

/** Server-side half of each vertical (prompt + tool handlers). Metadata lives in @cas/shared/verticals. */
export const VERTICAL_MODULES: Record<VerticalId, VerticalModule> = {
  letting_agent: lettingAgent,
};
