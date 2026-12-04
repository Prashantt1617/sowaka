import { Router } from 'express';
import {
  actOnConnectPost,
  blockPerson,
  commentOnConnectPost,
  connectFeed,
  connectLinkPreview,
  connectPersonPosts,
  connectPost,
  connectPostLikes,
  captionEntryVoters,
  createPost,
  deletePost,
  listBlockedPeople,
  markWishesSeen,
  reactToConnectComment,
  deleteComment,
  reactToConnectPost,
  reportAppTourEvent,
  deleteCaption,
  reportPost,
  submitCaption,
  voteCaption,
  unblockPerson,
  updatePost,
} from '../controllers/connect.controller';
import {
  getAudienceLists,
  getAudiencePeople,
  patchAudienceList,
  postAudienceList,
  removeAudienceList,
} from '../controllers/audience-list.controller';
import { uploadConnectPostMedia } from '../middleware/connect-media-upload.middleware';
import { requireAuth } from '../middleware/auth.middleware';
import { playerGame, playerSubmitScore } from '../controllers/game.controller';

export const connectRouter = Router();
connectRouter.use(requireAuth);
connectRouter.get('/feed', connectFeed);
// Composer preview: resolve a link's artwork before the post is created.
connectRouter.get('/link-preview', connectLinkPreview);
connectRouter.get('/posts/:postId', connectPost);
// The Posts tab on a profile: what the viewer's feed would show of theirs.
connectRouter.get('/users/:userId/posts', connectPersonPosts);
// The likes list: who liked a post, latest first.
connectRouter.get('/posts/:postId/likes', connectPostLikes);
connectRouter.get('/games/:gameId', playerGame);
connectRouter.post('/games/:gameId/scores', playerSubmitScore);
connectRouter.post('/posts', uploadConnectPostMedia, createPost);
connectRouter.post('/posts/:postId/reaction', reactToConnectPost);
connectRouter.post('/posts/:postId/comments', commentOnConnectPost);
connectRouter.post('/posts/:postId/comments/:commentId/reaction', reactToConnectComment);
connectRouter.delete('/posts/:postId/comments/:commentId', deleteComment);
connectRouter.post('/posts/:postId/actions', actOnConnectPost);
connectRouter.post('/posts/:postId/wishes/seen', markWishesSeen);
// The app's Sowaka tour reports a run: started, finished or skipped, and where it was opened from.
connectRouter.post('/app-tour/events', reportAppTourEvent);
// Moderation, as the app offers it: report a post or one of its comments, and
// mute a colleague. `commentId` in the body narrows a report to one comment.
connectRouter.post('/posts/:postId/report', reportPost);
// Caption challenge: one caption each (delete to rewrite, since a caption that
// has been voted on must not change underneath those votes), one vote each.
connectRouter.post('/posts/:postId/captions', uploadConnectPostMedia, submitCaption);
connectRouter.delete('/posts/:postId/captions', deleteCaption);
connectRouter.post('/posts/:postId/captions/vote', voteCaption);
// The "Voted by" list on one entry: who voted for it, A-Z.
connectRouter.get('/posts/:postId/captions/:entryId/voters', captionEntryVoters);
connectRouter.get('/blocks', listBlockedPeople);
connectRouter.post('/blocks', blockPerson);
connectRouter.delete('/blocks/:userId', unblockPerson);
// Custom audience lists: the viewer's own saved shortcuts of people a post
// can be sent to, and the company directory the list picker opens with.
connectRouter.get('/audience-lists', getAudienceLists);
connectRouter.get('/audience-lists/people', getAudiencePeople);
connectRouter.post('/audience-lists', postAudienceList);
connectRouter.patch('/audience-lists/:listId', patchAudienceList);
connectRouter.delete('/audience-lists/:listId', removeAudienceList);
connectRouter.patch('/posts/:postId', uploadConnectPostMedia, updatePost);
connectRouter.delete('/posts/:postId', deletePost);
