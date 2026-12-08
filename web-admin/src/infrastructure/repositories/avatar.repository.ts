import api from '@/lib/api';

export const ownAvatarPath = '/auth/me/avatar';
export const avatarUploadLimit = 8 * 1024 * 1024;
export const DEFAULT_DRIVER_AVATAR_URL = '/images/driver-default-avatar.svg';

const AVATAR_MISS_TTL_MS = 5 * 60 * 1000;

interface CachedAvatarEntry {
  url: string | null;
  expiresAt?: number;
}

const resolvedAvatarCache = new Map<string, CachedAvatarEntry>();
const pendingAvatarRequests = new Map<string, Promise<string | null>>();

export function tenantUserAvatarPath(tenantId?: string | null, userId?: string | null): string | undefined {
  const tid = tenantId?.trim();
  const uid = userId?.trim();
  if (!tid || !uid) return undefined;
  return `/tenants/${encodeURIComponent(tid)}/members/users/${encodeURIComponent(uid)}/avatar`;
}

export async function getAvatar(path: string, signal?: AbortSignal): Promise<Blob | undefined> {
  const response = await api.get<Blob>(path, { responseType: 'blob', signal });
  return response.status === 200 && response.data.type.startsWith('image/') ? response.data : undefined;
}

/**
 * Fetches and caches an authenticated user avatar as an object URL so frequent
 * map marker telemetry updates do not re-request the same image every second.
 */
export function resolveCachedAvatarUrl(path?: string): Promise<string | null> {
  if (!path) return Promise.resolve(null);

  const cached = resolvedAvatarCache.get(path);
  if (cached) {
    if (cached.url || (cached.expiresAt && cached.expiresAt > Date.now())) {
      return Promise.resolve(cached.url);
    }
    resolvedAvatarCache.delete(path);
  }

  const inflight = pendingAvatarRequests.get(path);
  if (inflight) return inflight;

  const request = getAvatar(path)
    .then((blob) => {
      if (!blob) {
        resolvedAvatarCache.set(path, { url: null, expiresAt: Date.now() + AVATAR_MISS_TTL_MS });
        return null;
      }
      const objectUrl = URL.createObjectURL(blob);
      resolvedAvatarCache.set(path, { url: objectUrl });
      return objectUrl;
    })
    .catch(() => null)
    .finally(() => {
      pendingAvatarRequests.delete(path);
    });

  pendingAvatarRequests.set(path, request);
  return request;
}

export async function replaceAvatar(file: File): Promise<void> {
  await api.put(ownAvatarPath, file, {
    headers: { 'Content-Type': 'application/octet-stream' },
    responseType: 'blob',
  });
}
