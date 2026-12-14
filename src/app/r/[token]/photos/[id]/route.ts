import { getPublicReportPhoto } from "@/modules/reports";
import { NotFoundError } from "@/platform/errors";
import { photoNotFoundResponse, photoResponse } from "@/platform/photo-response";

type Context = { params: Promise<{ token: string; id: string }> };

/**
 * A photo on the public report page, no login: the token must be a live report link and the photo must be listed in
 * that version's snapshot. Every failure is the same bare 404.
 */
export async function GET(_request: Request, { params }: Context): Promise<Response> {
  const { token, id } = await params;
  try {
    return photoResponse(await getPublicReportPhoto(token, id));
  } catch (error) {
    if (error instanceof NotFoundError) return photoNotFoundResponse();
    throw error;
  }
}
