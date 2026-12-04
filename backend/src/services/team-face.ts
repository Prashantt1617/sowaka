/**
 * A team's face for the feed card: the two teammates' photos joined into one
 * square picture. The app in people's hands draws one face per line, so a team
 * line gets both people this way, with no app release.
 */
import { connectMedia } from '../config/db';
import { AVATAR_EDGE, copyKey, joinFaces } from './image-fit';
import { isConnectMediaKey, mediaPath, readConnectMedia, uploadConnectMedia } from './s3-connect-media.service';

/** A team's face on a card is a small circle (about 40 px, three times that on a sharp screen): 160 px is enough, and a few KB (owner, 4 Dec 2026: compressed here too). */
const TEAM_FACE_EDGE = 160;

/** A photo larger than this is not read for a face. */
const MAX_BYTES = 15 * 1024 * 1024;

/** A stored photo's bytes: its small copy when there is one, else the upload. Null when it cannot be read. */
async function photoBytes(key: string): Promise<Buffer | null> {
  if (key.startsWith('mongo/')) {
    const doc = (await connectMedia().findOne({ objectKey: copyKey(key, AVATAR_EDGE) })) ?? (await connectMedia().findOne({ objectKey: key }));
    if (!doc) return null;
    const bytes = doc.bytes as unknown as { buffer: ArrayBuffer } | Buffer;
    return Buffer.isBuffer(bytes) ? bytes : Buffer.from((bytes as { buffer: ArrayBuffer }).buffer);
  }
  if (!isConnectMediaKey(key)) return null;
  for (const candidate of [copyKey(key, AVATAR_EDGE), key]) {
    const object = await readConnectMedia(candidate).catch(() => null);
    if (!object?.body) continue;
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of object.body as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > MAX_BYTES) {
        (object.body as { destroy?: () => void }).destroy?.();
        return null;
      }
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }
  return null;
}

/**
 * The joined face of two teammates, stored and ready for a card (`/media/<key>`).
 * Null unless both have a photo that can be read: the card then draws the team's
 * two initials instead, never one teammate alone.
 */
export async function teamFaceUrl(captainId: string, members: ({ profilePhotoKey?: string } | undefined)[]): Promise<string | null> {
  const keys = members.map((member) => member?.profilePhotoKey);
  if (keys.length !== 2 || !keys[0] || !keys[1]) return null;
  const [left, right] = await Promise.all([photoBytes(keys[0]), photoBytes(keys[1])]);
  if (!left || !right) return null;
  const bytes = await joinFaces(left, right, TEAM_FACE_EDGE);
  const stored = await uploadConnectMedia(captainId, { originalName: 'team-face.jpg', contentType: 'image/jpeg', size: bytes.length, bytes });
  return mediaPath(stored.objectKey);
}
