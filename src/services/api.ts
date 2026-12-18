import { authFetch } from '../lib/firebase';
import type {
  AiImportDocType,
  AiImportedRow,
  AiScheduleImportParseResponse,
  ParsedAuctionProofResult,
} from '../types';

export class ApiError extends Error {
  status: number;
  code?: string;
  data?: Record<string, unknown>;

  constructor(message: string, status: number, data?: Record<string, unknown>) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = typeof data?.code === 'string' ? data.code : undefined;
    this.data = data;
  }
}

async function parseResponse<T>(res: Response): Promise<T> {
  const contentType = res.headers.get('content-type') ?? '';
  const payload = contentType.includes('application/json')
    ? ((await res.json()) as Record<string, unknown>)
    : { error: (await res.text()) || 'Request failed.' };

  if (!res.ok) {
    const message =
      typeof payload.error === 'string' ? payload.error : 'Something went wrong. Please try again.';
    throw new ApiError(message, res.status, payload);
  }
  return payload as T;
}

export async function publicGet<T>(url: string): Promise<T> {
  const res = await fetch(url);
  return parseResponse<T>(res);
}

export async function apiGet<T>(url: string): Promise<T> {
  const res = await authFetch(url, { method: 'GET' });
  return parseResponse<T>(res);
}

export async function apiPost<T>(url: string, body?: unknown): Promise<T> {
  const res = await authFetch(url, {
    method: 'POST',
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return parseResponse<T>(res);
}

export async function apiPut<T>(url: string, body?: unknown): Promise<T> {
  const res = await authFetch(url, {
    method: 'PUT',
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return parseResponse<T>(res);
}

export async function apiPatch<T>(url: string, body?: unknown): Promise<T> {
  const res = await authFetch(url, {
    method: 'PATCH',
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return parseResponse<T>(res);
}

export async function apiDelete<T>(url: string): Promise<T> {
  const res = await authFetch(url, { method: 'DELETE' });
  return parseResponse<T>(res);
}

export async function uploadAdminFile(
  file: File,
  category: 'logo' | 'payment_receipt' | 'payout_proof',
  membershipId?: string,
): Promise<{ id: string; fileName: string; mimeType: string; sizeBytes: number; url: string }> {
  const form = new FormData();
  form.append('file', file);
  form.append('category', category);
  if (membershipId) form.append('membershipId', membershipId);

  const res = await authFetch('/api/admin/uploads', {
    method: 'POST',
    body: form,
  });
  const data = await parseResponse<{
    file: { id: string; fileName: string; mimeType: string; sizeBytes: number; url: string };
  }>(res);
  return data.file;
}

export async function fetchProtectedFile(
  fileId: string,
): Promise<{ blobUrl: string; mimeType: string }> {
  const res = await authFetch(`/api/files/${fileId}`);
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new ApiError(data.error || 'Unable to load document.', res.status);
  }
  const blob = await res.blob();
  return {
    blobUrl: URL.createObjectURL(blob),
    mimeType: blob.type || res.headers.get('content-type') || 'application/octet-stream',
  };
}

export async function parseAuctionProof(
  auctionId: string,
  file: File,
): Promise<ParsedAuctionProofResult> {
  const form = new FormData();
  form.append('file', file);
  const res = await authFetch(`/api/admin/auctions/${auctionId}/parse-proof`, {
    method: 'POST',
    body: form,
  });
  return parseResponse<ParsedAuctionProofResult>(res);
}

export async function parseScheduleImportFile(params: {
  file: File;
  chitGroupId?: string | null;
  importHint?: 'auto' | AiImportDocType;
}): Promise<AiScheduleImportParseResponse> {
  const form = new FormData();
  form.append('file', params.file);
  if (params.chitGroupId) form.append('chitGroupId', params.chitGroupId);
  if (params.importHint) form.append('importHint', params.importHint);
  const res = await authFetch('/api/admin/schedule-import/parse', {
    method: 'POST',
    body: form,
  });
  return parseResponse<AiScheduleImportParseResponse>(res);
}

export async function confirmScheduleImport(params: {
  chitGroupId: string;
  importType: AiImportDocType;
  rows: AiImportedRow[];
  sourceFileName?: string;
}): Promise<{
  message: string;
  finalizedCount: number;
  updatedScheduleCount: number;
  paymentsCreatedCount: number;
}> {
  return apiPost('/api/admin/schedule-import/confirm', params);
}
