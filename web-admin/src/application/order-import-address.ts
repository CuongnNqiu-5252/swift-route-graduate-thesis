import type { MapPlacePrediction } from '@/infrastructure/maps/goong-maps.client';

const normalizeAddress = (address: string) => address.normalize('NFC').toLocaleLowerCase('vi')
  .replace(/[,;]+/g, ' ').replace(/\s+/g, ' ').trim();

export function selectOrderImportAddress(
  address: string,
  candidates: readonly MapPlacePrediction[],
  allowSuggestion: boolean,
) {
  const normalized = normalizeAddress(address);
  const exact = candidates.filter(({ description }) => normalizeAddress(description) === normalized);
  if (exact.length === 1) return { candidate: exact[0], isSuggestion: false };

  const candidate = exact[0] ?? candidates[0];
  return allowSuggestion && candidate ? { candidate, isSuggestion: true } : null;
}
