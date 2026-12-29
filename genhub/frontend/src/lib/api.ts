import { selectedBranchId, shownUserId } from '@/lib/branches';

export const API_URL = '/api/v1';

// Tham số expired báo cho proxy.ts biết phiên đã hết, để không đẩy người dùng ngược về trang trong
export const SESSION_EXPIRED_PATH = '/login?expired=1';

// status = 0: không nhận được trả lời (mất mạng, quá thời gian chờ)
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export function resolveAssetUrl(url?: string | null) {
  if (!url) return null;
  if (/^https?:\/\//i.test(url)) return url;
  return url.startsWith('/') ? url : `/${url}`;
}

function hasJsonBody(options?: RequestInit) {
  return options?.body !== undefined && !(options.body instanceof FormData);
}

async function readJsonSafely(res: Response) {
  const text = await res.text();
  if (!text) return null;

  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function extractErrorMessage(json: unknown) {
  if (!json || typeof json !== 'object') return null;

  const payload = json as {
    message?: string | string[];
    error?: { message?: string };
  };

  if (typeof payload.message === 'string') return payload.message;
  if (typeof payload.error?.message === 'string') return payload.error.message;
  if (Array.isArray(payload.message)) return payload.message.join(', ');
  return null;
}

function getStoredToken() {
  return typeof window !== 'undefined' ? localStorage.getItem('accessToken') : null;
}

async function request(path: string, options?: RequestInit) {
  try {
    const res = await fetch(`${API_URL}${path}`, {
      // Wi-Fi rớt giữa chừng thì fetch có thể treo mãi. Tải ảnh lên được phép lâu hơn.
      ...(options?.body instanceof FormData ? {} : { signal: AbortSignal.timeout(30_000) }),
      ...options,
    });
    return { res, json: await readJsonSafely(res) };
  } catch {
    throw new ApiError('Không kết nối được máy chủ. Vui lòng kiểm tra mạng rồi thử lại.', 0);
  }
}

function toApiError(res: Response, json: unknown) {
  return new ApiError(
    extractErrorMessage(json) || `Máy chủ gặp lỗi (${res.status}). Vui lòng thử lại.`,
    res.status,
  );
}

// Trả về null chỉ khi máy chủ nói phiên không còn hợp lệ; lỗi khác thì ném ra
async function requestNewToken(failedToken: string | null): Promise<string | null> {
  const { res, json } = await request('/auth/refresh', {
    method: 'POST',
    credentials: 'include',
  });

  if (res.status === 401) {
    // Refresh token chỉ dùng được một lần: tab khác có thể vừa đổi xong, chờ nó lưu token mới
    await new Promise((resolve) => setTimeout(resolve, 500));
    const stored = getStoredToken();
    return stored !== failedToken ? stored : null;
  }

  const newToken = json?.data?.accessToken ?? json?.accessToken;
  if (!res.ok || !newToken) throw toApiError(res, json);

  localStorage.setItem('accessToken', newToken);
  return newToken;
}

let pendingRefresh: Promise<string | null> | null = null;

async function refreshOnce(failedToken: string | null) {
  // Các tab dùng chung cookie. Kiểm tra lại sau khi tab trước nhả khóa.
  const refresh = () => {
    const stored = getStoredToken();
    return stored !== failedToken ? Promise.resolve(stored) : requestNewToken(failedToken);
  };
  if (typeof navigator !== 'undefined' && navigator.locks) {
    return navigator.locks.request('genhub:refresh', refresh);
  }
  return refresh();
}

function refreshAccessToken(failedToken: string | null) {
  pendingRefresh ??= refreshOnce(failedToken).finally(() => {
    pendingRefresh = null;
  });
  return pendingRefresh;
}

function tokenUserId(token: string): string | undefined {
  try {
    return JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).sub;
  } catch {
    return undefined;
  }
}

let leaving = false;

// Các tab dùng chung token. Tab khác vừa đăng nhập người khác thì không được gửi gì từ màn hình của
// người cũ. Mã 403: lần gửi này chưa tới máy chủ, còn đơn đang chờ kết quả thì vẫn giữ khóa.
function refuseOtherUser(token: string | null) {
  const shownId = shownUserId();
  const userId = token && tokenUserId(token);
  if (!shownId || !userId || userId === shownId) return;

  const message = 'Tài khoản khác vừa đăng nhập trên máy này. Trang sẽ mở lại bằng tài khoản đó.';
  if (!leaving) {
    leaving = true;
    window.alert(message);
    window.location.replace('/dashboard');
  }
  throw new ApiError(message, 403);
}

export async function apiFetch<T>(path: string, options?: RequestInit): Promise<T> {
  const branchId = selectedBranchId();
  const send = (token: string | null) => {
    refuseOtherUser(token);
    return request(path, {
      ...options,
      headers: {
        ...(hasJsonBody(options) ? { 'Content-Type': 'application/json' } : {}),
        ...(token && { Authorization: `Bearer ${token}` }),
        ...(token && branchId && { 'x-branch-id': branchId }),
        ...options?.headers,
      },
    });
  };

  const token = getStoredToken();
  let { res, json } = await send(token);

  if (res.status === 401) {
    const newToken = await refreshAccessToken(token);

    if (!newToken) {
      if (typeof window !== 'undefined') {
        localStorage.removeItem('accessToken');
        window.location.href = SESSION_EXPIRED_PATH;
      }
      throw new ApiError('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.', 401);
    }

    ({ res, json } = await send(newToken));
  }

  if (!res.ok) throw toApiError(res, json);
  return (json?.data ?? json) as T;
}
