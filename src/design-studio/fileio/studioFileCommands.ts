'use client';

/**
 * User-facing save / open commands for the 3D Studio (File menu, tree rows, viewport drop).
 * Results are announced through a window event that <StudioFileMenu> shows as a toast.
 */

import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import { useDesignStore } from '../designStore';
import { isStudioFileName, type StudioFile } from './studioFile';
import {
  buildAssemblyFromStore,
  buildPartFromStore,
  buildProjectFromStore,
  describeStudioFileError,
  openStudioFileFromBlob,
  pickStudioFileFromDisk,
  saveStudioFileToDisk,
} from './studioFileActions';

export const STUDIO_FILE_EVENT = 'alucad:studio-file';

export interface StudioFileNotice {
  tone: 'ok' | 'warn' | 'bad';
  text: string;
}

const lang = () => useI18nStore.getState().language;
const tr = (en: string, trText: string) => t12(lang(), en, trText);

function notify(notice: StudioFileNotice) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<StudioFileNotice>(STUDIO_FILE_EVENT, { detail: notice }));
}

function fail(e: unknown) {
  const msg = describeStudioFileError(e);
  notify({ tone: 'bad', text: tr(msg.en, msg.tr) });
}

async function write(file: StudioFile, extraWarning?: string) {
  const res = await saveStudioFileToDisk(file);
  if (res === 'cancelled') return;
  const verb = res === 'saved' ? tr('Saved', 'Kaydedildi') : tr('Downloaded', 'İndirildi');
  notify({ tone: extraWarning ? 'warn' : 'ok', text: `${verb}: ${file.name}${extraWarning ? ` — ${extraWarning}` : ''}` });
}

export async function saveProjectCommand() {
  try {
    await write(await buildProjectFromStore());
  } catch (e) {
    fail(e);
  }
}

/** Saves the root assembly (null) or one sub-assembly. */
export async function saveAssemblyCommand(subAssemblyId: string | null) {
  try {
    const { file, omittedMates, omittedWelds } = await buildAssemblyFromStore(subAssemblyId);
    const skipped = omittedMates + omittedWelds;
    await write(
      file,
      skipped > 0
        ? tr(
            `${skipped} mate/weld to parts outside it not saved`,
            `dışarıdaki parçalara bağlı ${skipped} ilişki/kaynak kaydedilmedi`
          )
        : undefined
    );
  } catch (e) {
    fail(e);
  }
}

export async function savePartCommand(partId: string) {
  try {
    await write(await buildPartFromStore(partId));
  } catch (e) {
    fail(e);
  }
}

const confirmReplace = (name: string) =>
  window.confirm(
    tr(
      `Open project "${name}"? The current scene will be replaced. Save it first if you need it.`,
      `"${name}" projesi açılsın mı? Mevcut sahne değiştirilecek; gerekiyorsa önce kaydedin.`
    )
  );

export async function openFileCommand(file: File) {
  if (!isStudioFileName(file.name)) {
    notify({ tone: 'bad', text: tr('Choose a .aluproj, .aluasm or .alupart file.', '.aluproj, .aluasm veya .alupart dosyası seçin.') });
    return;
  }
  try {
    const res = await openStudioFileFromBlob(file, { confirmReplace });
    if (res.status !== 'opened') return;
    const what =
      res.kind === 'project'
        ? tr('Project opened', 'Proje açıldı')
        : res.kind === 'assembly'
        ? tr('Assembly inserted as sub-assembly', 'Montaj alt montaj olarak eklendi')
        : tr('Part inserted', 'Parça eklendi');
    const counts =
      res.kind === 'part'
        ? ''
        : ` (${res.parts} ${tr('parts', 'parça')}, ${res.mates} ${tr('mates', 'ilişki')})`;
    notify({ tone: 'ok', text: `${what}: ${res.name ?? file.name}${counts}` });
  } catch (e) {
    fail(e);
  }
}

export async function openFromDiskCommand() {
  try {
    const file = await pickStudioFileFromDisk();
    if (file) await openFileCommand(file);
  } catch (e) {
    fail(e);
  }
}

/** Target of "Save assembly": the focused sub-assembly, else the root. */
export function currentAssemblyTarget(): { id: string | null; name: string } {
  const s = useDesignStore.getState();
  const sa = s.editingSubAssemblyId ? s.subAssemblies.find((x) => x.id === s.editingSubAssemblyId) : null;
  return sa ? { id: sa.id, name: sa.name } : { id: null, name: s.projectName || tr('Root assembly', 'Kök montaj') };
}
