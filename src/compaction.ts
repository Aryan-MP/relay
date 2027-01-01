import type OpenAI from "openai";

// Always keep the most recent items verbatim, uncompacted. The model needs
// the immediate exchange intact even after older context gets summarized.
const KEEP_RECENT_ITEMS = 4;
const SUMMARY_PREFIX = "[Earlier conversation summary]";

// The API rejects a tool result without its call, and a call or message
// without the reasoning item right before it. Move the cut back until the
// recent part stands on its own.
function findCut(history: any[], start: number): number {
  let cut = history.length - KEEP_RECENT_ITEMS;
  while (cut > start && (history[cut].type === "function_call_output" || splitsToolCalls(history, cut))) cut--;
  return cut;
}

function splitsToolCalls(history: any[], cut: number): boolean {
  if (history[cut - 1].type === "reasoning") return true;
  const callsBefore = new Set(history.slice(0, cut).filter((i) => i.type === "function_call").map((i) => i.call_id));
  return history.slice(cut).some((i) => i.type === "function_call_output" && callsBefore.has(i.call_id));
}

export interface Compacted {
  history: any[];
  /** The original items the summary replaced, so the caller can keep them. */
  removed: any[];
}

export async function compactHistory(client: OpenAI, model: string, history: any[]): Promise<Compacted> {
  // The system instructions stay word for word, outside the summary.
  const start = history[0]?.role === "developer" ? 1 : 0;
  const cut = findCut(history, start);
  const older = history.slice(start, cut);
  const onlyASummary = older.length === 1 && String(older[0].content).startsWith(SUMMARY_PREFIX);
  if (cut <= start || onlyASummary) return { history, removed: [] };

  const summaryResponse = await client.responses.create({
    model,
    input: [
      {
        role: "user",
        content:
          "Summarize the following conversation history concisely, preserving important facts, " +
          "decisions, file paths, and any state needed to continue the task:\n\n" +
          JSON.stringify(older),
      },
    ],
  });

  const summaryItem = {
    role: "user",
    content: `${SUMMARY_PREFIX}\n${summaryResponse.output_text}`,
  };

  return { history: [...history.slice(0, start), summaryItem, ...history.slice(cut)], removed: older };
}
