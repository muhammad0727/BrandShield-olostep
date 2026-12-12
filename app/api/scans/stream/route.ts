import { runBrandShieldAgent } from "@/lib/agent";
import type { AgentEvent, ScanInput } from "@/lib/types";

export const maxDuration = 300;

/** POST a ScanInput, receive Server-Sent Events while the agent runs. */
export async function POST(req: Request) {
  const body = (await req.json()) as Partial<ScanInput>;
  if (!body.brandName || !body.officialUrl || !body.productName) {
    return Response.json({ error: "brandName, officialUrl and productName are required" }, { status: 400 });
  }
  try {
    new URL(body.officialUrl);
  } catch {
    return Response.json({ error: "officialUrl must be a full URL, e.g. https://brand.com/product" }, { status: 400 });
  }
  const input: ScanInput = {
    brandName: body.brandName,
    officialUrl: body.officialUrl,
    productName: body.productName,
    officialPrice: body.officialPrice ? Number(body.officialPrice) : null,
    currency: body.currency || "USD",
  };

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      let open = true;
      const send = (e: AgentEvent) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`));
        } catch {
          open = false; // client went away; the agent keeps running and saves to SQLite
        }
      };
      await runBrandShieldAgent(input, send);
      if (open) controller.close();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
