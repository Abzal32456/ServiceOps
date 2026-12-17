import { importTemplate } from "@/modules/imports";
import { apiRoute } from "@/platform/http";
import { requireAuthApi } from "@/platform/session-cookie";

type Context = { params: Promise<{ kind: string }> };

/** The empty file to fill in: the title row and two examples, ready for Excel (UTF-8 with a BOM, ";"). */
export const GET = apiRoute<Context>(async (_request, { params }) => {
  const ctx = await requireAuthApi();
  const { kind } = await params;
  const { fileName, content } = importTemplate(ctx, kind);
  return new Response(content, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${fileName}"`,
      "cache-control": "no-store",
    },
  });
});
