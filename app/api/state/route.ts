import { DatabaseUnavailableError } from "../../../db";
import { seedState } from "../../seed";
import {
  InvalidStoredStateError,
  ForbiddenStateChangeError,
  StateConflictError,
  UnauthorizedActorError,
  loadOrInitializeRestaurantState,
  expandRestaurantStateSubmission,
  projectRestaurantStateForActor,
  resolveRestaurantActor,
  saveRestaurantState,
  type StoredRestaurantState,
} from "../../../lib/restaurant-state-store";
import {
  MAX_STATE_BYTES,
  authenticateStateRequest,
  validateStateEnvelope,
  type StateAuthUser,
} from "../../../lib/state-validation.mjs";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
  "Content-Type": "application/json; charset=utf-8",
};

class RequestBodyTooLargeError extends Error {}

async function readJsonBodyWithinLimit(request: Request): Promise<unknown> {
  if (!request.body) return JSON.parse("");
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > MAX_STATE_BYTES) {
      await reader.cancel();
      throw new RequestBodyTooLargeError();
    }
    text += decoder.decode(value, { stream: true });
  }
  text += decoder.decode();
  return JSON.parse(text);
}

function jsonResponse(
  body: unknown,
  status: number,
  user?: StateAuthUser,
): Response {
  const headers = new Headers(NO_STORE_HEADERS);
  if (user) headers.set("X-Restaurant-Auth-Mode", user.authMode);
  return new Response(JSON.stringify(body), { status, headers });
}

type AuthenticatedRequestResult =
  | { ok: true; user: StateAuthUser }
  | { ok: false; response: Response };

function authenticatedRequest(request: Request): AuthenticatedRequestResult {
  const result = authenticateStateRequest(request);
  if (result.ok) return result;

  return {
    ok: false as const,
    response: jsonResponse(
      { error: { code: "AUTHENTICATION_REQUIRED", message: result.error } },
      result.status,
    ),
  };
}

function stateResponseBody(
  stored: StoredRestaurantState,
  user: StateAuthUser,
) {
  const actor = resolveRestaurantActor(stored, user);

  return {
    state: projectRestaurantStateForActor(stored.state, actor),
    revision: stored.revision,
    updatedAt: stored.updatedAt,
    authMode: user.authMode,
    actor,
  };
}

function persistenceErrorResponse(error: unknown, user: StateAuthUser): Response {
  if (error instanceof StateConflictError) {
    return jsonResponse(
      {
        error: {
          code: "STATE_CONFLICT",
          message: error.message,
          currentRevision: error.currentRevision,
        },
      },
      409,
      user,
    );
  }

  if (error instanceof UnauthorizedActorError) {
    return jsonResponse(
      { error: { code: "EMPLOYEE_ACCESS_REQUIRED", message: error.message } },
      403,
      user,
    );
  }

  if (error instanceof ForbiddenStateChangeError) {
    return jsonResponse(
      { error: { code: "FORBIDDEN_STATE_CHANGE", message: error.message, sections: error.sections } },
      403,
      user,
    );
  }

  const message = error instanceof Error ? error.message : "";
  const cause =
    error instanceof Error && error.cause instanceof Error
      ? error.cause.message
      : "";
  const detail = `${message}\n${cause}`;

  if (error instanceof DatabaseUnavailableError) {
    return jsonResponse(
      {
        error: {
          code: "DATABASE_UNAVAILABLE",
          message: "Restaurant storage is not configured for this deployment.",
        },
      },
      503,
      user,
    );
  }

  if (detail.includes("no such table")) {
    return jsonResponse(
      {
        error: {
          code: "DATABASE_NOT_MIGRATED",
          message: "Restaurant storage is waiting for its database migration.",
        },
      },
      503,
      user,
    );
  }

  if (error instanceof InvalidStoredStateError) {
    return jsonResponse(
      {
        error: {
          code: "INVALID_STORED_STATE",
          message: "The saved restaurant data could not be read safely.",
        },
      },
      500,
      user,
    );
  }

  console.error("Restaurant state persistence failed", error);
  return jsonResponse(
    {
      error: {
        code: "PERSISTENCE_ERROR",
        message: "Restaurant data could not be saved right now.",
      },
    },
    500,
    user,
  );
}

export async function GET(request: Request): Promise<Response> {
  const authentication = authenticatedRequest(request);
  if (!authentication.ok) return authentication.response;

  const { user } = authentication;
  try {
    const stored = await loadOrInitializeRestaurantState(user);
    return jsonResponse(stateResponseBody(stored, user), 200, user);
  } catch (error) {
    return persistenceErrorResponse(error, user);
  }
}

export async function PUT(request: Request): Promise<Response> {
  const authentication = authenticatedRequest(request);
  if (!authentication.ok) return authentication.response;

  const { user } = authentication;
  const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
  if (!contentType.startsWith("application/json")) {
    return jsonResponse(
      {
        error: {
          code: "UNSUPPORTED_MEDIA_TYPE",
          message: "Use application/json for restaurant state updates.",
        },
      },
      415,
      user,
    );
  }

  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_STATE_BYTES) {
    return jsonResponse(
      {
        error: {
          code: "STATE_TOO_LARGE",
          message: `Restaurant state is limited to ${MAX_STATE_BYTES} bytes.`,
        },
      },
      413,
      user,
    );
  }

  let payload: unknown;
  try {
    payload = await readJsonBodyWithinLimit(request);
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      return jsonResponse(
        { error: { code: "STATE_TOO_LARGE", message: `Restaurant state is limited to ${MAX_STATE_BYTES} bytes.` } },
        413,
        user,
      );
    }
    return jsonResponse(
      {
        error: {
          code: "INVALID_JSON",
          message: "The request body must contain valid JSON.",
        },
      },
      400,
      user,
    );
  }

  try {
    const current = await loadOrInitializeRestaurantState(user);
    const actor = resolveRestaurantActor(current, user);
    if (payload && typeof payload === "object" && !Array.isArray(payload)) {
      const envelope = payload as { state?: unknown };
      payload = { ...envelope, state: expandRestaurantStateSubmission(current.state, actor, envelope.state) };
    }
  } catch (error) {
    return persistenceErrorResponse(error, user);
  }

  const validation = validateStateEnvelope(payload, seedState.version);
  if (!validation.ok) {
    return jsonResponse(
      {
        error: {
          code: validation.tooLarge ? "STATE_TOO_LARGE" : "INVALID_STATE",
          message: "The restaurant state payload is invalid.",
          details: validation.errors,
        },
      },
      validation.tooLarge ? 413 : 400,
      user,
    );
  }

  try {
    const stored = await saveRestaurantState(
      user,
      validation.value.state,
      validation.value.expectedRevision,
    );
    return jsonResponse(stateResponseBody(stored, user), 200, user);
  } catch (error) {
    return persistenceErrorResponse(error, user);
  }
}
