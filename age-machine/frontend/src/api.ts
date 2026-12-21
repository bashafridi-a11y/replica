export type Gender = "man" | "woman" | "other";
export type ShotType = "face" | "half_body" | "full_body";

export interface CheckIssue { code: string; message: string; blocking: boolean }
export interface PhotoCheck {
  shot_type: ShotType | null; width: number; height: number; faces: number; people: number;
  blur_score: number; yaw_deg: number | null; estimated_age: number | null;
  age_check_available: boolean; issues: CheckIssue[];
}
export interface SessionRecord {
  id: string; created_at: string; current_age: number; gender: Gender;
  shot_type: ShotType | null; width: number; height: number; check: PhotoCheck;
  result_count?: number;
}
export interface ResultRecord {
  id: string; session_id: string; created_at: string; mode: string; target_age: number;
  weight_step: string | null; seed: number; settings: Record<string, unknown>; likeness: number | null;
}
export interface SessionDetail extends SessionRecord { results: ResultRecord[] }
export interface JobStatus {
  id: string; session_id: string; mode: string; ages: number[];
  state: "queued" | "running" | "done" | "cancelled" | "failed";
  progress: number; eta_seconds: number | null; current_age: number | null;
  done_results: string[]; blocked: { age: number; code: string; message: string }[];
  error: string | null;
}
export interface Settings {
  storage_dir: string | null; engine: "mock" | "sdxl_instantid"; low_memory: boolean;
  quality: "fast" | "balanced" | "best"; face_restore: boolean; previous_storage_dirs?: string[];
}
export interface Status {
  engine: string; test_mode: boolean; banner: string | null; age_check_available: boolean;
  storage_dir: string;
}

export class ApiError extends Error {
  constructor(message: string, public status: number, public body: any) { super(message); }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch {
    throw new ApiError("Age Machine isn't running. Start it again with run.sh.", 0, null);
  }
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    let msg = body?.message;
    if (!msg && Array.isArray(body?.detail)) msg = "Please check the values you entered.";
    throw new ApiError(msg || "Something went wrong.", res.status, body);
  }
  return body as T;
}

const json = (method: string, data: unknown): RequestInit => ({
  method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
});

export const originalUrl = (sid: string) => `/api/sessions/${sid}/original.png`;
export const resultUrl = (sid: string, rid: string) => `/api/sessions/${sid}/results/${rid}.png`;

export type UploadOutcome =
  | { ok: true; session: SessionRecord; check: PhotoCheck }
  | { ok: false; check: PhotoCheck };

export async function uploadPhoto(file: Blob, currentAge: number, gender: Gender): Promise<UploadOutcome> {
  const fd = new FormData();
  fd.append("file", file, (file as File).name || "photo.jpg");
  fd.append("current_age", String(currentAge));
  fd.append("gender", gender);
  try {
    const r = await call<{ session: SessionRecord; check: PhotoCheck }>("/api/photos", { method: "POST", body: fd });
    return { ok: true, ...r };
  } catch (e) {
    if (e instanceof ApiError && e.status === 422 && e.body?.check) return { ok: false, check: e.body.check };
    throw e;
  }
}

export const listSessions = () => call<SessionRecord[]>("/api/sessions");
export const getSession = (sid: string) => call<SessionDetail>(`/api/sessions/${sid}`);
export const deleteSession = (sid: string) => call<void>(`/api/sessions/${sid}`, { method: "DELETE" });
export const deleteResult = (sid: string, rid: string) =>
  call<void>(`/api/sessions/${sid}/results/${rid}`, { method: "DELETE" });
export const createJob = (sessionId: string, targetAge: number, options: Record<string, unknown> = {}) =>
  call<{ job_id: string }>("/api/jobs", json("POST", { session_id: sessionId, mode: "slider", target_age: targetAge, options }));
export const getJob = (jid: string) => call<JobStatus>(`/api/jobs/${jid}`);
export const cancelJob = (jid: string) => call<void>(`/api/jobs/${jid}/cancel`, { method: "POST" });
export const getSettings = () => call<Settings>("/api/settings");
export const putSettings = (s: Settings) => call<Settings>("/api/settings", json("PUT", s));
export const getStatus = () => call<Status>("/api/status");
export const deleteAll = () => call<{ deleted: number }>("/api/delete-all", json("POST", { confirm: "DELETE" }));
