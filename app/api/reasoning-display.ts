// These are public, provider-supplied display fields. Never serialize entire
// upstream events, encrypted items, tool arguments or provider signatures.
export type ReasoningKind = "summary" | "reasoning";
export type DisplayState = {
  reasoning: string;
  reasoningKind?: ReasoningKind;
  reasoningMs?: number;
  thinkingSince?: number;
};

export function appendReasoning(state: DisplayState, text: string, kind: ReasoningKind) {
  if (!text) return "";
  const chunk = state.thinkingSince === undefined && state.reasoning ? "\n\n" + text : text;
  state.thinkingSince ??= Date.now();
  state.reasoning += chunk;
  state.reasoningKind = kind;
  return chunk;
}

export function finishReasoning(state: DisplayState) {
  if (state.thinkingSince === undefined) return;
  state.reasoningMs = (state.reasoningMs || 0) + Math.max(0, Date.now() - state.thinkingSince);
  state.thinkingSince = undefined;
}

export function reasoningInfo(state: DisplayState) {
  if (!state.reasoning) return {};
  return {
    reasoningKind: state.reasoningKind,
    reasoningMs:
      (state.reasoningMs || 0) +
      (state.thinkingSince ? Math.max(0, Date.now() - state.thinkingSince) : 0),
  };
}

export function savedReasoning(state: DisplayState) {
  return state.reasoning?.trim() ? { reasoning: state.reasoning, ...reasoningInfo(state) } : {};
}

// A Responses gateway can stream deltas, provide only a completed summary,
// or repeat the same part at several event levels. Emit each character once.
export class ResponseSummaries {
  private parts = new Map<string, string>();
  private emit(index: number, section: number, value: unknown, delta = false) {
    if (typeof value !== "string" || !value) return "";
    const key = index + "/" + section;
    const prior = this.parts.get(key) || "";
    const next = delta ? prior + value : value;
    if (!next.startsWith(prior) || next === prior) return "";
    const separator = !prior && this.parts.size ? "\n\n" : "";
    this.parts.set(key, next);
    return separator + next.slice(prior.length);
  }
  private item(item: any, index: number) {
    if (item?.type !== "reasoning" || !Array.isArray(item.summary)) return "";
    return item.summary
      .map((part: any, section: number) =>
        part?.type === "summary_text" ? this.emit(index, section, part.text) : "",
      )
      .join("");
  }
  read(event: any): string {
    const index = event.output_index ?? 0;
    const part = event.summary_index ?? 0;
    switch (event.type) {
      case "response.reasoning_summary_text.delta":
        return this.emit(index, part, event.delta, true);
      case "response.reasoning_summary_text.done":
        return this.emit(index, part, event.text);
      case "response.reasoning_summary_part.done":
        return event.part?.type === "summary_text" ? this.emit(index, part, event.part.text) : "";
      case "response.output_item.done":
        return this.item(event.item, index);
    }
    const output = event.response?.output || event.output;
    if (!Array.isArray(output)) return "";
    return output.map((item: any, i: number) => this.item(item, i)).join("");
  }
}
