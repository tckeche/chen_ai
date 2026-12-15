import type {
  Evaluation,
  RunVerdict,
  Spend,
  Settings,
  SettingsUpdate,
  SetupStatus,
  TaskDetail,
  TaskSummary,
  TranscriptEvent,
  User,
} from "@shared/types";

/** An error that carries the server's sentence and the HTTP status. */
export class ApiFailure extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiFailure";
    this.status = status;
  }
}

/** Thrown when the person cancels their own upload. Not something to show as an error. */
export class UploadAborted extends Error {
  constructor() {
    super("Upload cancelled.");
    this.name = "UploadAborted";
  }
}

let onUnauthorized: (() => void) | null = null;

/** The auth context registers here so any 401 clears the session. */
export function setUnauthorizedHandler(handler: (() => void) | null): void {
  onUnauthorized = handler;
}

function fallbackMessage(status: number): string {
  if (status === 0) return "Could not reach the server. Check your connection and try again.";
  if (status === 401) return "Your session has ended. Sign in again.";
  if (status === 403) return "You do not have access to this.";
  if (status === 404) return "That was not found.";
  if (status === 413) return "That file is too large.";
  if (status === 429) return "Too many requests. Wait a moment and try again.";
  if (status >= 500) return "The server had a problem. Try again in a moment.";
  return `The request failed (${status}).`;
}

function messageFrom(body: unknown, status: number): string {
  if (body && typeof body === "object" && "error" in body) {
    const sentence = (body as { error: unknown }).error;
    if (typeof sentence === "string" && sentence.trim()) return sentence;
  }
  return fallbackMessage(status);
}

interface RequestOptions {
  body?: unknown;
  /** Login and the first session check handle 401 themselves. */
  quiet401?: boolean;
}

async function request<T>(method: string, path: string, options: RequestOptions = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      credentials: "include",
      headers: options.body === undefined ? { Accept: "application/json" } : { Accept: "application/json", "Content-Type": "application/json" },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
  } catch {
    throw new ApiFailure(fallbackMessage(0), 0);
  }

  let parsed: unknown = null;
  const text = await response.text();
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }

  if (!response.ok) {
    if (response.status === 401 && !options.quiet401) onUnauthorized?.();
    throw new ApiFailure(messageFrom(parsed, response.status), response.status);
  }
  return parsed as T;
}

export type TestTarget = "anthropic" | "openai" | "e2b" | "docker";
export interface TestResult {
  ok: boolean;
  detail: string;
  models?: string[];
}

export const api = {
  // Auth
  login: (username: string, password: string) =>
    request<{ user: User }>("POST", "/api/auth/login", { body: { username, password }, quiet401: true }),
  logout: () => request<{ ok: true }>("POST", "/api/auth/logout", { quiet401: true }),
  me: () => request<{ user: User }>("GET", "/api/auth/me", { quiet401: true }),

  // Admin: users
  listUsers: () => request<{ users: User[] }>("GET", "/api/admin/users"),
  createUser: (username: string) =>
    request<{ user: User; password: string }>("POST", "/api/admin/users", { body: { username } }),
  resetPassword: (id: string) =>
    request<{ password: string }>("POST", `/api/admin/users/${encodeURIComponent(id)}/reset-password`),
  setUserDisabled: (id: string, disabled: boolean) =>
    request<{ user: User }>("PATCH", `/api/admin/users/${encodeURIComponent(id)}`, { body: { disabled } }),
  deleteUser: (id: string) => request<{ ok: true }>("DELETE", `/api/admin/users/${encodeURIComponent(id)}`),

  // Admin: settings
  getSettings: () => request<{ settings: Settings }>("GET", "/api/admin/settings"),
  updateSettings: (update: SettingsUpdate) =>
    request<{ settings: Settings }>("PUT", "/api/admin/settings", { body: update }),
  testSettings: (target: TestTarget) =>
    request<TestResult>("POST", "/api/admin/settings/test", { body: { target } }),

  // Tasks
  getStatus: () => request<{ status: SetupStatus }>("GET", "/api/status"),
  listTasks: () => request<{ tasks: TaskSummary[] }>("GET", "/api/tasks"),
  getTask: (id: string) => request<{ task: TaskDetail }>("GET", `/api/tasks/${encodeURIComponent(id)}`),
  deleteTask: (id: string) => request<{ ok: true }>("DELETE", `/api/tasks/${encodeURIComponent(id)}`),
  uploadTask,

  // Evaluations
  startEvaluation: (taskId: string) =>
    request<{ evaluation: Evaluation }>("POST", `/api/tasks/${encodeURIComponent(taskId)}/evaluations`),
  getSpend: () => request<{ spend: Spend }>("GET", "/api/spend"),
  getEvaluation: (id: string) =>
    request<{ evaluation: Evaluation }>("GET", `/api/evaluations/${encodeURIComponent(id)}`),
  cancelEvaluation: (id: string) =>
    request<{ ok: true }>("POST", `/api/evaluations/${encodeURIComponent(id)}/cancel`),
  setRunVerdict: (runId: string, verdict: RunVerdict, note?: string) =>
    request<{ evaluation: Evaluation }>("PUT", `/api/runs/${encodeURIComponent(runId)}/verdict`, {
      body: note ? { verdict, note } : { verdict },
    }),
  getTranscript: (runId: string, after: number) =>
    request<{ events: TranscriptEvent[] }>(
      "GET",
      `/api/runs/${encodeURIComponent(runId)}/transcript?after=${encodeURIComponent(String(after))}`,
    ),
};

/** The server sends at most this many transcript events in one answer. */
export const TRANSCRIPT_PAGE = 2000;

export interface UploadHandle {
  promise: Promise<{ task: TaskDetail }>;
  abort: () => void;
}

/** Upload with XMLHttpRequest so the page can show progress. */
function uploadTask(file: File, onProgress: (fraction: number) => void): UploadHandle {
  const xhr = new XMLHttpRequest();
  const promise = new Promise<{ task: TaskDetail }>((resolve, reject) => {
    xhr.open("POST", "/api/tasks");
    xhr.withCredentials = true;
    xhr.setRequestHeader("Accept", "application/json");
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress(event.loaded / event.total);
    };
    xhr.onerror = () => reject(new ApiFailure(fallbackMessage(0), 0));
    xhr.onabort = () => reject(new UploadAborted());
    xhr.onload = () => {
      let parsed: unknown = null;
      try {
        parsed = JSON.parse(xhr.responseText);
      } catch {
        parsed = null;
      }
      if (xhr.status >= 200 && xhr.status < 300 && parsed) {
        resolve(parsed as { task: TaskDetail });
        return;
      }
      if (xhr.status === 401) onUnauthorized?.();
      if (xhr.status >= 200 && xhr.status < 300) {
        reject(new ApiFailure("The server sent an answer that could not be read. Try again.", xhr.status));
        return;
      }
      reject(new ApiFailure(messageFrom(parsed, xhr.status), xhr.status));
    };
    const form = new FormData();
    form.append("file", file);
    xhr.send(form);
  });
  return { promise, abort: () => xhr.abort() };
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return "Something went wrong. Try again.";
}
