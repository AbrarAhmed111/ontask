import { createClient } from '@/lib/supabase/client'

const BUCKET = 'avatars'
const SIZE = 256
const NOT_SAVED = "Couldn't save your photo. Try again."

type Result =
  | { success: true; avatarUrl: string | null }
  | { success: false; error: string }

// The middle square of a picture, small enough to load beside every task.
async function squareOf(file: File): Promise<Blob | null> {
  const image = await createImageBitmap(file).catch(() => null)
  if (!image) return null
  const side = Math.min(image.width, image.height)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = SIZE
  const context = canvas.getContext('2d')
  if (!context) return null
  // A see-through picture would turn black as a JPEG.
  context.fillStyle = 'white'
  context.fillRect(0, 0, SIZE, SIZE)
  context.drawImage(
    image,
    (image.width - side) / 2,
    (image.height - side) / 2,
    side,
    side,
    0,
    0,
    SIZE,
    SIZE,
  )
  image.close()
  return new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.88))
}

// Changes or takes away the signed-in person's photo in the two places it is
// read from, as saveMyName does with the name. In the account's metadata it is
// `photo_url` and not `avatar_url`, which signing in with Google overwrites.
export async function saveMyPhoto(
  userId: string,
  file: File | null,
): Promise<Result> {
  const supabase = createClient()
  const bucket = supabase.storage.from(BUCKET)
  let avatarUrl: string | null = null
  let path: string | null = null
  if (file) {
    const photo = await squareOf(file)
    if (!photo)
      return {
        success: false,
        error: 'Choose a picture, such as a JPG or PNG.',
      }
    path = `${userId}/${crypto.randomUUID()}.jpg`
    const { error } = await bucket.upload(path, photo, {
      contentType: 'image/jpeg',
      cacheControl: '31536000',
    })
    if (error) return { success: false, error: NOT_SAVED }
    avatarUrl = bucket.getPublicUrl(path).data.publicUrl
  }

  const { data, error } = await supabase
    .from('profiles')
    .update({ avatar_url: avatarUrl })
    .eq('id', userId)
    .select('id')
  if (error || !data?.length) {
    if (path) await bucket.remove([path])
    return { success: false, error: NOT_SAVED }
  }
  const { error: accountError } = await supabase.auth.updateUser({
    // '' is "no photo", which a missing one is not: that is Google's.
    data: { photo_url: avatarUrl ?? '' },
  })
  if (accountError) return { success: false, error: NOT_SAVED }

  // Earlier photos are of no use to anybody. One that stays behind does no harm.
  const { data: kept } = await bucket.list(userId)
  const old = (kept ?? [])
    .map(({ name }) => `${userId}/${name}`)
    .filter(name => name !== path)
  if (old.length) await bucket.remove(old)
  return { success: true, avatarUrl }
}
