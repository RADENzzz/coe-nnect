import { supabase } from '../lib/supabase';
import {
  buildStatusGifPath,
  isValidStatusGif,
  STATUS_GIF_MAX_BYTES,
} from './system-status-media.util';

export const STATUS_MEDIA_BUCKET = 'system-status-media';

/**
 * Uploads a GIF to the public status-media bucket using the signed-in
 * administrator's Supabase session. RLS on storage.objects rejects everyone
 * except the hidden administrator account.
 */
export async function uploadSystemStatusGif(file: File): Promise<string> {
  if (!isValidStatusGif(file)) {
    throw new Error('Choose a GIF under 8 MB.');
  }

  const path = buildStatusGifPath(file.name);
  const { error } = await supabase.storage
    .from(STATUS_MEDIA_BUCKET)
    .upload(path, file, {
      contentType: 'image/gif',
      cacheControl: '3600',
      upsert: false,
    });

  if (error) throw error;

  const { data } = supabase.storage
    .from(STATUS_MEDIA_BUCKET)
    .getPublicUrl(path);
  return data.publicUrl;
}

export { STATUS_GIF_MAX_BYTES };
