export type GeminiContent = { role: "user" | "model"; parts: { text: string }[] };

export async function* streamGeminiText(params: {
  apiKey: string;
  model: string;
  contents: GeminiContent[];
  systemInstruction?: string;
}): AsyncGenerator<{ text: string; usage?: { in: number; out: number } }> {
  const { apiKey, model, contents, systemInstruction } = params;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`;

  const body: Record<string, unknown> = {
    contents: contents.map((c) => ({
      role: c.role === "model" ? "model" : "user",
      parts: c.parts,
    })),
    generationConfig: { temperature: 0.7, maxOutputTokens: 8192 },
  };
  if (systemInstruction?.trim()) {
    body.systemInstruction = {
      parts: [{ text: systemInstruction.trim() }],
    };
  }

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const t = await res.text();
    throw new Error(`Gemini ${res.status}: ${t.slice(0, 500)}`);
  }
  if (!res.body) throw new Error("Gemini: empty body");

  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop() ?? "";
    for (const line of lines) {
      const s = line.trim();
      if (!s.startsWith("data:")) continue;
      const jsonStr = s.slice(5).trim();
      if (!jsonStr || jsonStr === "[DONE]") continue;
      let data: unknown;
      try {
        data = JSON.parse(jsonStr);
      } catch {
        continue;
      }
      const d = data as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        usageMetadata?: {
          promptTokenCount?: number;
          candidatesTokenCount?: number;
        };
      };
      const text =
        d.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
      if (text) yield { text };
      const u = d.usageMetadata;
      if (u && (u.promptTokenCount != null || u.candidatesTokenCount != null)) {
        yield {
          text: "",
          usage: {
            in: u.promptTokenCount ?? 0,
            out: u.candidatesTokenCount ?? 0,
          },
        };
      }
    }
  }
}
