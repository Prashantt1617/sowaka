import type { FeatureGuide } from './index';

export const engagement: FeatureGuide = {
  key: 'engagement',
  title: 'Engagement: feed, games and app usage',
  area: 'connect',
  covers: 'the feed and posts, polls, recognition, reported content, app usage, the engagement plan and calendar, contests, games and tournaments, how notifications look',
  views: ['appusage', 'feed', 'engagementplan', 'contests', 'games', 'cuptv', 'notificationlook', 'app:connect', 'app:games', 'app:care', 'app:notifications'],
  apis: [/^\/admin\/(engagement|connect|games|cup|relay|notification-look)(\/|$)/, /^\/connect(\/|$)/],
  how: [
    'Never hide or remove reported content yourself: moderation is a human decision, prepared as a card (prepare_moderate_reports).',
    'Anything that sends a notification, email or announcement to people is switched off for Suwi unless the company has turned it on. When it is on, the card shows the exact title, text, audience and time before Confirm.',
    'Wellbeing or sentiment is only ever reported for groups of 10 or more people.',
  ],
  recipes: [
    { ask: 'delete a post from the feed (a birthday post, an announcement; one or many)', do: 'find it with dashboard_api /admin/engagement/feed/posts and query {"q":"<the person or words>"}, then prepare_remove_posts with the post ids. HR confirms the card; never say it cannot be done.' },
    { ask: 'draft a post or a poll', do: 'gather the facts with post_facts or the matching lookup, then prepare_connect_post; leave a [blank] for anything not in the data.' },
    { ask: 'how much is the app being used', do: 'app_usage; engagement_summary for activity by team.' },
    { ask: 'what is planned this month', do: 'engagement_calendar or engagement_plan.' },
    { ask: 'Secret Santa: who has joined, the budget and dates', do: 'dashboard_api /admin/engagement/games/santa. It is set up and run on Engagement › Games › Secret Santa; never say who gifts whom.' },
  ],
};
