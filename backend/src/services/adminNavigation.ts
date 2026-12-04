// Destinations are read-only views. All actions inside a view use its normal admin controls.
function page(label: string, href: string, description: string, ...aliases: string[]) {
  return { label, href, description, aliases: [label.toLowerCase(), ...aliases] };
}

export const adminPages = [
  page('Dashboard', '/admin/dashboard', 'View library, user and subscription charts, change the chart period, or switch to the CSV view.', 'home', 'overview', 'admin dashboard'),
  page('Dashboard CSV', '/admin/dashboard?tab=csv', 'View the dashboard data in CSV format.', 'csv', 'dashboard csv view', 'csv export'),
  page('AI Assistant', '/admin/assistant', 'Ask about panel records, review proposed catalog edits and read saved chat history.', 'assistant', 'chatbot', 'full assistant'),
  page('Life Books', '/admin/story-books', 'Browse or edit books, their covers, descriptions and lessons.', 'books', 'story books', 'library', 'catalog', 'content'),
  page('Create a book', '/admin/content/new', 'Open the book editor to add a cover and lessons and save a draft.', 'new book', 'book editor', 'create book', 'add book'),
  page('Happy Bites', '/admin/happy-bites', 'Manage bite-sized audio, thumbnails, descriptions and publishing.', 'bites', 'happy bite'),
  page('Featured', '/admin/featured', 'Review and manage featured content.', 'featured content', 'featured picks'),
  page('Users', '/admin/users', 'Browse customer accounts.', 'customers', 'user management', 'user list'),
  page('User Security', '/admin/user-security', 'Inspect user details and device reports, email a customer, or review account moderation controls.', 'security', 'account security', 'user details'),
  page('Deletion requests', '/admin/deletion-requests', 'Review the account deletion queue.', 'deletion queue', 'account deletion requests'),
  page('System Status', '/admin/system-status', 'View API health, database statistics, builds and live logs, and Railway metrics.', 'system health', 'server status', 'server health'),
  page('Database', '/admin/system-status?tab=database', 'Inspect MongoDB storage, connections and performance.', 'mongodb', 'database status'),
  page('Builds & live logs', '/admin/system-status?tab=deployments', 'Review deployments, build status and live logs.', 'builds', 'deployments', 'live logs', 'build logs', 'builds and live logs'),
  page('Railway metrics', '/admin/system-status?tab=infrastructure', 'Inspect infrastructure utilization.', 'infrastructure', 'infrastructure metrics'),
  page('Play Console', '/admin/google-play', 'Inspect monitored apps, releases, reviews and store analytics.', 'google play', 'google play console'),
  page('Applications', '/admin/google-play?tab=apps', 'View monitored Play Store applications.', 'monitored apps', 'play console apps'),
  page('Releases', '/admin/google-play?tab=releases', 'Inspect Google Play releases and version codes.', 'play releases'),
  page('Subscription plans', '/admin/google-play?tab=subscriptions', 'Review and manage subscription plans and pricing.', 'subscriptions', 'plans', 'settings'),
  page('Store search', '/admin/google-play?tab=search', 'Search Google Play for apps.', 'play store search'),
  page('Submission activity', '/admin/google-play?tab=submissions', 'Inspect Google Play submission activity.', 'submissions'),
  page('Reviews', '/admin/google-play?tab=reviews', 'Read Google Play reviews and filter by rating.', 'app reviews', 'ratings'),
  page('Play analytics', '/admin/google-play?tab=analytics', 'Inspect Android vitals and store analytics.', 'android vitals', 'play console analytics'),
  page('Store screenshots', '/admin/google-play?tab=screenshots', 'View, replace or delete uploaded Play Store screenshots by language and device.', 'play store screenshots', 'listing screenshots'),
  page('Play integration', '/admin/google-play?tab=settings', 'Inspect the Play Console integration settings.', 'integration', 'integration settings'),
];

export function navigationReply(question: string, currentPage?: string) {
  const text = question.toLowerCase().trim().replace(/\s+/g, ' ').replace(/[.!?]+$/, '')
    .replace(/^(?:(?:hey|hi|okay|ok|bro|please)[, ]+)+/, '')
    .replace(/^(?:(?:can|could|would|will) (?:you|u|we) |(?:i(?: would like| want)|i'd like) (?:you )?to )/, '').replace(/^please /, '');
  const sources = ['Admin navigation'];
  if (/^(?:what can you do|how can you help(?: me)?|what can i ask(?: you)?)$/.test(text)) {
    return { answer: 'I can open admin pages, explain their controls, answer questions using panel records, and prepare catalog edits for your approval. Try “open the dashboard tab” or “which drafts should I review?”', sources };
  }
  if (/^(?:(?:what|which) (?:pages|tabs|sections|screens) (?:can you open|are (?:there|available))|list (?:the |all )?(?:admin )?(?:pages|tabs|sections))$/.test(text)) {
    return { answer: 'You can ask me to open any of these views: ' + adminPages.map(page => page.label).join(', ') + '.', sources };
  }
  if (/^(?:where am i|(?:what|which) (?:page|tab) am i on|what can i do (?:here|on this page))$/.test(text)) {
    const active = adminPages.find(page => page.href === currentPage);
    if (active) return { answer: active.label + '. ' + active.description, sources };
  }
  const open = /^(?:open(?: up)?|go (?:back )?to|take me (?:back )?to|bring (?:me to|up)|navigate to|switch to|jump to|show(?: me)?|pull up|visit|launch|head to|see|view) (.+)$/.exec(text);
  const help = /^(?:where (?:is|are|can i find)|how (?:do|can) i (?:open|find|access|get to)) (.+)$/.exec(text);
  const target = (open || help)?.[1]?.replace(/(?:,? please| for me| now)+$/, '')
    .replace(/^(?:(?:the|my|our) )/, '').replace(/(?: (?:tab|page|section|screen|view))$/, '').trim();
  const destination = adminPages.find(item => item.aliases.includes(target ?? ''));
  if (!destination) return;
  return {
    answer: open ? `Opening ${destination.label}.` : destination.description,
    sources,
    navigation: { label: destination.label, href: destination.href, automatic: !!open },
  };
}
