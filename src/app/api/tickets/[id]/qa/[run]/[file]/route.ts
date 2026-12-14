// GET /api/tickets/:id/qa/:run/:file (t123). Stub until the feature commit.
export const dynamic = "force-dynamic";

export const GET = async (_req: Request, _ctx: { params: Promise<{ id: string; run: string; file: string }> }): Promise<Response> => {
  throw new Error("not implemented");
};
