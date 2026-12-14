import type { CustomField, CustomFieldDraft, CustomFieldMetadata } from '@/domain/entities/custom-field.entity';
import api from '@/lib/api';

const endpoint = '/tenants/me/custom-fields';

export const customFieldRepository = {
  async list(signal?: AbortSignal) {
    return (await api.get<CustomField[]>(endpoint, { signal })).data;
  },
  async metadata(signal?: AbortSignal) {
    return (await api.get<CustomFieldMetadata[]>(endpoint + '/metadata', { signal })).data;
  },
  async save(draft: CustomFieldDraft, id?: string) {
    return id
      ? (await api.put<CustomField>(endpoint + '/' + encodeURIComponent(id), draft)).data
      : (await api.post<CustomField>(endpoint, draft)).data;
  },
  async deleteDefinition({ id, version }: Pick<CustomField, 'id' | 'version'>) {
    await api.delete(endpoint + '/' + encodeURIComponent(id) + '/definition', { params: { version } });
  },
  async reorder(fields: CustomField[]) {
    return (await api.put<CustomField[]>(endpoint + '/order', fields.map(({ id, version }) => ({ id, version })))).data;
  },
  async upload(id: string, file: File, progress: (percent: number) => void) {
    const data = new FormData();
    data.append('file', file);
    return (await api.post<{ url: string }>(endpoint + '/' + encodeURIComponent(id) + '/images', data, {
      headers: { 'Content-Type': 'multipart/form-data' },
      onUploadProgress: ({ progress: proportion }) => progress(Math.round((proportion ?? 0) * 100)),
    })).data.url;
  },
};
