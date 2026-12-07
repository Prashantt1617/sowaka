import { NextFunction, Request, Response } from 'express';
import {
  addCaptionEntry,
  addConnectComment,
  ConnectError,
  createConnectPost,
  deleteConnectComment,
  deleteConnectPost,
  getConnectFeed,
  getConnectPersonPosts,
  parsePostTypeList,
  getConnectPost,
  getCaptionEntryVoters,
  getConnectPostLikes,
  markCelebrationWishesSeen,
  performConnectAction,
  removeCaptionEntry,
  toggleConnectCommentReaction,
  toggleConnectReaction,
  updateConnectPost,
  voteOnCaptionEntry,
} from '../services/connect.service';
import { recordAppTourEvent } from '../services/app-tour-events.service';
import { fetchLinkPreview } from '../services/link-preview.service';
import {
  blockConnectPerson,
  listConnectBlocks,
  unblockConnectPerson,
} from '../services/connect-blocks.service';
import {
  closeReportsForRemovedPost,
  reportConnectContent,
} from '../services/connect-moderation.service';

export async function connectFeed(req: Request, res: Response, next: NextFunction) {
  try {
    // A page at a time, from the cursor the last page handed back. An app
    // that asks for neither gets the first fifty, as it always did.
    const limit = Number(req.query.limit);
    const { posts, nextCursor } = await getConnectFeed(requireUserId(req), {
      types: parsePostTypeList(req.query.types),
      ...(Number.isFinite(limit) ? { limit } : {}),
      cursor: typeof req.query.cursor === 'string' ? req.query.cursor : undefined,
    });
    res.status(200).json({ success: true, posts, nextCursor });
  } catch (error) {
    handleConnectError(error, next);
  }
}

/** One person's posts for their profile, a page at a time on the feed's cursor. */
export async function connectPersonPosts(req: Request, res: Response, next: NextFunction) {
  try {
    const limit = Number(req.query.limit);
    const { posts, nextCursor, total } = await getConnectPersonPosts(
      requireUserId(req),
      String(req.params.userId ?? ''),
      {
        ...(Number.isFinite(limit) ? { limit } : {}),
        cursor: typeof req.query.cursor === 'string' ? req.query.cursor : undefined,
      },
    );
    res.status(200).json({ success: true, posts, nextCursor, ...(total === undefined ? {} : { total }) });
  } catch (error) {
    handleConnectError(error, next);
  }
}

export async function connectPost(req: Request, res: Response, next: NextFunction) {
  try {
    const post = await getConnectPost(requireUserId(req), String(req.params.postId ?? ''));
    res.status(200).json({ success: true, post });
  } catch (error) {
    handleConnectError(error, next);
  }
}

/** Who liked a post, latest first, for the likes list. */
export async function connectPostLikes(req: Request, res: Response, next: NextFunction) {
  try {
    const likes = await getConnectPostLikes(requireUserId(req), String(req.params.postId ?? ''));
    res.status(200).json({ success: true, likes });
  } catch (error) {
    handleConnectError(error, next);
  }
}

/** The "Voted by" list: who voted for one contest entry, A-Z. */
export async function captionEntryVoters(req: Request, res: Response, next: NextFunction) {
  try {
    const voters = await getCaptionEntryVoters(
      requireUserId(req),
      String(req.params.postId ?? ''),
      String(req.params.entryId ?? ''),
    );
    res.status(200).json({ success: true, voters });
  } catch (error) {
    handleConnectError(error, next);
  }
}

/**
 * The preview a link resolves to, so the composer can show it before the post
 * exists. Same resolver the post itself uses, so what is previewed is what
 * gets saved.
 */
export async function connectLinkPreview(req: Request, res: Response, next: NextFunction) {
  try {
    const url = String(req.query.url ?? '').trim();
    if (!url) { res.json({ success: true, preview: { imageUrl: '', title: '', siteName: '' } }); return; }
    res.json({ success: true, preview: await fetchLinkPreview(url) });
  } catch (error) { next(error); }
}

export async function createPost(req: Request, res: Response, next: NextFunction) {
  try {
    const post = await createConnectPost(requireUserId(req), connectPostInput(req));
    res.status(201).json({ success: true, post });
  } catch (error) {
    handleConnectError(error, next);
  }
}

export async function reactToConnectPost(req: Request, res: Response, next: NextFunction) {
  try {
    const post = await toggleConnectReaction(requireUserId(req), String(req.params.postId ?? ''));
    res.status(200).json({ success: true, post });
  } catch (error) {
    handleConnectError(error, next);
  }
}

export async function commentOnConnectPost(req: Request, res: Response, next: NextFunction) {
  try {
    const post = await addConnectComment(
      requireUserId(req),
      String(req.params.postId ?? ''),
      String(req.body.text ?? ''),
      req.body.parentId ? String(req.body.parentId) : undefined,
      Array.isArray(req.body.mentionedUserIds) ? req.body.mentionedUserIds.map(String) : [],
    );
    res.status(201).json({ success: true, post });
  } catch (error) {
    handleConnectError(error, next);
  }
}

export async function reactToConnectComment(req: Request, res: Response, next: NextFunction) {
  try {
    const post = await toggleConnectCommentReaction(
      requireUserId(req),
      String(req.params.postId ?? ''),
      String(req.params.commentId ?? ''),
    );
    res.status(200).json({ success: true, post });
  } catch (error) {
    handleConnectError(error, next);
  }
}

export async function deleteComment(req: Request, res: Response, next: NextFunction) {
  try {
    const post = await deleteConnectComment(
      requireUserId(req),
      String(req.params.postId ?? ''),
      String(req.params.commentId ?? ''),
    );
    res.status(200).json({ success: true, post });
  } catch (error) {
    handleConnectError(error, next);
  }
}

export async function actOnConnectPost(req: Request, res: Response, next: NextFunction) {
  try {
    const post = await performConnectAction(requireUserId(req), String(req.params.postId ?? ''), {
      optionId: req.body.optionId == null ? undefined : String(req.body.optionId),
    });
    res.status(200).json({ success: true, post });
  } catch (error) {
    handleConnectError(error, next);
  }
}

/** The celebrant opened their wishes; their card's "N new" counts from here. */
export async function markWishesSeen(req: Request, res: Response, next: NextFunction) {
  try {
    const post = await markCelebrationWishesSeen(requireUserId(req), String(req.params.postId ?? ''));
    res.status(200).json({ success: true, post });
  } catch (error) {
    handleConnectError(error, next);
  }
}

/** The app's Sowaka tour: a run started, finished or skipped (app-tour-events.service). */
export async function reportAppTourEvent(req: Request, res: Response, next: NextFunction) {
  try {
    const done = await recordAppTourEvent(requireUserId(req), req.body ?? {});
    res.status(200).json({ success: true, ...done });
  } catch (error) {
    handleConnectError(error, next);
  }
}

export async function updatePost(req: Request, res: Response, next: NextFunction) {
  try {
    const post = await updateConnectPost(
      requireUserId(req),
      String(req.params.postId ?? ''),
      connectPostInput(req),
    );
    res.status(200).json({ success: true, post });
  } catch (error) {
    handleConnectError(error, next);
  }
}

export async function deletePost(req: Request, res: Response, next: NextFunction) {
  try {
    const userId = requireUserId(req);
    const postId = String(req.params.postId ?? '');
    const result = await deleteConnectPost(userId, postId);
    // Taking the post down answers every open report about it.
    await closeReportsForRemovedPost(postId, userId);
    res.status(200).json({ success: true, ...result });
  } catch (error) {
    handleConnectError(error, next);
  }
}

export async function reportPost(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await reportConnectContent(requireUserId(req), String(req.params.postId ?? ''), {
      reason: String(req.body.reason ?? ''),
      note: req.body.note == null ? undefined : String(req.body.note),
      commentId: req.body.commentId == null ? undefined : String(req.body.commentId),
    });
    res.status(201).json({ success: true, ...result });
  } catch (error) {
    handleConnectError(error, next);
  }
}

export async function blockPerson(req: Request, res: Response, next: NextFunction) {
  try {
    const blocked = await blockConnectPerson(requireUserId(req), String(req.body.userId ?? ''));
    res.status(201).json({ success: true, blocked });
  } catch (error) {
    handleConnectError(error, next);
  }
}

export async function unblockPerson(req: Request, res: Response, next: NextFunction) {
  try {
    const blocked = await unblockConnectPerson(requireUserId(req), String(req.params.userId ?? ''));
    res.status(200).json({ success: true, blocked });
  } catch (error) {
    handleConnectError(error, next);
  }
}

export async function listBlockedPeople(req: Request, res: Response, next: NextFunction) {
  try {
    res.status(200).json({ success: true, blocked: await listConnectBlocks(requireUserId(req)) });
  } catch (error) {
    handleConnectError(error, next);
  }
}

function requireUserId(req: Request) {
  if (!req.auth?.userId) throw new ConnectError(401, 'Authentication required');
  return req.auth.userId;
}

function connectPostInput(req: Request) {
  const body = parseBody(req.body.body) ?? req.body.body ?? req.body;
  const files = (req.files ?? {}) as Record<string, Express.Multer.File[]>;
  const toMediaFile = (file: Express.Multer.File) => ({
    originalName: file.originalname,
    contentType: file.mimetype,
    size: file.size,
    bytes: file.buffer,
  });
  let pollOptionImageIndexes: number[] = [];
  if (typeof req.body.pollOptionImageIndexes === 'string') {
    try {
      const parsed = JSON.parse(req.body.pollOptionImageIndexes);
      if (Array.isArray(parsed)) {
        pollOptionImageIndexes = parsed.filter((value) => typeof value === 'number');
      }
    } catch {
      // Ignore a malformed index list — images just won't attach to options.
    }
  }
  return {
    type: stringField(req.body.type ?? body.type),
    // Multipart sends the flag as the string 'true'; a JSON post sends a boolean.
    removeMedia: req.body.removeMedia === 'true' || req.body.removeMedia === true || body.removeMedia === true,
    body: parseBody(req.body.body) ?? body.body ?? body,
    media: (files.media ?? []).map(toMediaFile),
    pollOptionImages: (files.pollOptionImages ?? []).map(toMediaFile),
    pollOptionImageIndexes,
  };
}

function parseBody(value: unknown) {
  if (typeof value !== 'string' || value.trim().length === 0) return undefined;
  try {
    return JSON.parse(value) as Record<string, unknown>;
  } catch {
    throw new ConnectError(400, 'Post body must be valid JSON');
  }
}

function stringField(value: unknown) {
  return typeof value === 'string' ? value : undefined;
}

function handleConnectError(error: unknown, next: NextFunction) {
  next(error);
}

export async function submitCaption(req: Request, res: Response, next: NextFunction) {
  try {
    // A caption challenge posts plain JSON; a photo-story challenge posts
    // multipart with the picture under `entryPhoto`.
    const files = (req.files ?? {}) as Record<string, Express.Multer.File[]>;
    const photo = (files.entryPhoto ?? [])[0];
    const post = await addCaptionEntry(
      requireUserId(req),
      String(req.params.postId ?? ''),
      String(req.body.text ?? ''),
      photo && {
        originalName: photo.originalname,
        contentType: photo.mimetype,
        size: photo.size,
        bytes: photo.buffer,
      },
      // Most Likely answers with a colleague rather than words.
      req.body.taggedUserId ? String(req.body.taggedUserId) : undefined,
      // Colleagues tagged with "@" in a photo or caption entry's words.
      idList(req.body.mentionedUserIds),
    );
    res.status(201).json({ success: true, post });
  } catch (error) {
    handleConnectError(error, next);
  }
}

/**
 * A list of ids as either body sends it: an array in JSON, or, from a
 * multipart form (a photo entry), one JSON-encoded array or a comma list.
 */
function idList(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((id): id is string => typeof id === 'string' && id.length > 0);
  if (typeof value !== 'string' || !value.trim()) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (Array.isArray(parsed)) return idList(parsed);
  } catch {
    // Not JSON: a comma list.
  }
  return value.split(',').map((id) => id.trim()).filter(Boolean);
}

export async function deleteCaption(req: Request, res: Response, next: NextFunction) {
  try {
    // Which entry, when someone has several: `?entryId=` (or in the body).
    const entryId = typeof req.query.entryId === 'string' ? req.query.entryId : typeof req.body?.entryId === 'string' ? req.body.entryId : undefined;
    const post = await removeCaptionEntry(requireUserId(req), String(req.params.postId ?? ''), entryId);
    res.status(200).json({ success: true, post });
  } catch (error) {
    handleConnectError(error, next);
  }
}

export async function voteCaption(req: Request, res: Response, next: NextFunction) {
  try {
    const post = await voteOnCaptionEntry(
      requireUserId(req),
      String(req.params.postId ?? ''),
      String(req.body.entryId ?? ''),
    );
    res.status(200).json({ success: true, post });
  } catch (error) {
    handleConnectError(error, next);
  }
}
