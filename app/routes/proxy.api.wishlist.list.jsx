import { authenticate } from "../shopify.server.js";

const NO_STORE = { "Cache-Control": "no-store" };

function json(body, status = 200, extraHeaders = {}) {
  return Response.json(body, {
    status,
    headers: { ...NO_STORE, ...extraHeaders },
  });
}

// Lists CRUD - 501 Not Implemented until H12
// POST /apps/board/wishlist/list - create list
// PATCH /apps/board/wishlist/list/:id - rename/change visibility
// DELETE /apps/board/wishlist/list/:id - delete list
export const action = async ({ request }) => {
  // Still authenticate to validate the proxy signature
  await authenticate.public.appProxy(request);

  return json(
    {
      ok: false,
      error: "not_implemented",
      code: "NOT_IMPLEMENTED",
      message: "Multiple lists will be available in a future update.",
    },
    501
  );
};

export const loader = async ({ request }) => {
  await authenticate.public.appProxy(request);

  return json(
    {
      ok: false,
      error: "not_implemented",
      code: "NOT_IMPLEMENTED",
      message: "Multiple lists will be available in a future update.",
    },
    501
  );
};
