import type OpenAI from "openai";

// Always keep the most recent items verbatim, uncompacted — the model needs
// the immediate exchange intact even after older context gets summarized.
const KEEP_RECENT_ITEMS = 4;

export async function compactHistory(client: OpenAI, model: string, history: any[]): Promise<any[]> {
  if (history.length <= KEEP_RECENT_ITEMS) return history;

  const older = history.slice(0, history.length - KEEP_RECENT_ITEMS);
  const recent = history.slice(history.length - KEEP_RECENT_ITEMS);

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
    content: `[Earlier conversation summary]\n${summaryResponse.output_text}`,
  };

  return [summaryItem, ...recent];
}
