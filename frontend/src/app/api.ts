import { CadDocument, MeshData } from './model';
import { previewMesh } from './preview';
import { profilesDxf } from './dxf';

export interface DocumentInfo {
  id: string;
  name: string;
  updatedAt: string;
  local?: boolean;
}

export type Format = 'step' | 'stl' | 'dxf';

class ModelError extends Error {}

async function api(path: string, doc?: CadDocument, method = 'POST', signal?: AbortSignal) {
  const response = await fetch('/api/' + path, {
    method: doc ? method : 'GET',
    signal,
    headers: doc ? { 'Content-Type': 'application/json' } : {},
    body: doc ? JSON.stringify(doc) : undefined,
  });
  if (response.status === 422) {
    const { detail } = await response.json();
    throw new ModelError(
      typeof detail === 'string' ? detail : (detail[0]?.msg ?? 'Invalid dimensions.'),
    );
  }
  if (!response.ok) throw new Error('Cannot reach the CAD service.');
  return response;
}

export async function build(
  doc: CadDocument,
  signal: AbortSignal,
): Promise<{ mesh: MeshData; local: boolean }> {
  try {
    const mesh = await (await api('mesh', doc, 'POST', signal)).json();
    return { mesh, local: false };
  } catch (error) {
    if (signal.aborted || error instanceof ModelError) throw error;
    return { mesh: previewMesh(doc), local: true };
  }
}

const prefix = 'opencad:part:';
export async function save(id: string, doc: CadDocument): Promise<DocumentInfo> {
  let info: DocumentInfo;
  try {
    info = await (await api('documents/' + id, doc, 'PUT')).json();
  } catch (error) {
    if (error instanceof ModelError) throw error;
    info = { id, name: doc.name, updatedAt: new Date().toISOString(), local: true };
    localStorage.setItem(prefix + id, JSON.stringify({ info, doc }));
    return info;
  }
  localStorage.removeItem(prefix + id);
  return info;
}

export async function documents(): Promise<{ list: DocumentInfo[]; offline: boolean }> {
  let list: DocumentInfo[] = [],
    offline = false;
  try {
    list = await (await api('documents')).json();
  } catch {
    offline = true;
  }
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith(prefix)) {
      const { info } = JSON.parse(localStorage.getItem(key)!);
      list = list.filter((item) => item.id !== info.id);
      list.push(info);
    }
  }
  return { list: list.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)), offline };
}

export async function open(info: DocumentInfo): Promise<CadDocument> {
  if (info.local) return JSON.parse(localStorage.getItem(prefix + info.id)!).doc;
  return (await api('documents/' + info.id)).json();
}

export async function download(doc: CadDocument, format: Format) {
  const blob =
    format === 'dxf'
      ? new Blob([profilesDxf(doc)], { type: 'image/vnd.dxf' })
      : await (await api('export/' + format, doc)).blob();
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = doc.name.replace(/[^\w -]/g, '_') + '.' + format;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
}
