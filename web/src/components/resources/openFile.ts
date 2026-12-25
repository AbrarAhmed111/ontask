import { SignedUrlGetter, resourcePreviewUrl } from '@/lib/resources'
import { showErrorToast } from '@/lib/toast'
import type { WorkspaceResource } from '@/types/workspace'

type OpenableFile = Pick<
  WorkspaceResource,
  'fileName' | 'fileType' | 'storagePath' | 'externalUrl'
>

// Opens a file in a new tab, or saves it. The address of an uploaded one is
// signed for a few minutes, so it is asked for on the press; a file in Google
// Drive has its own.
export async function openFile(
  file: OpenableFile,
  getSignedUrl: SignedUrlGetter,
  mode: 'preview' | 'download',
): Promise<void> {
  const download = mode === 'download'
  const url =
    file.externalUrl ??
    (await getSignedUrl(
      file.storagePath,
      download ? { download: file.fileName } : undefined,
    ))
  if (!url) {
    showErrorToast(
      download ? "Couldn't download the file." : "Couldn't open the file.",
    )
    return
  }
  const link = document.createElement('a')
  link.href =
    download || file.externalUrl
      ? url
      : resourcePreviewUrl(url, file.fileName, file.fileType)
  if (download) link.download = file.fileName
  else link.target = '_blank'
  link.rel = 'noreferrer'
  document.body.appendChild(link)
  link.click()
  link.remove()
}
