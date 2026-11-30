import { Content, HappyBite } from '../models';
import { modes } from './adminAssistant';
import { accountCounts, activeDeletionCount, biteTotals, contentTotals, planRows, storeRows } from './adminAssistantData';
import { systemSnapshot } from './systemMetrics';

type Reply = { answer: string; sources: string[] };
const maxItems = 10;
const newest = { updatedAt: -1, _id: -1 } as const;
const unpublished = { published: { $ne: true } };
const draftContent = { status: 'draft' };

function normalize(question: string) {
  return question.toLowerCase().trim().replace(/\s+/g, ' ').replace(/[.!?]+$/, '')
    .replace(/^(?:(?:please|can you|could you|would you)\s+)+/, '').replace(/,? please$/, '')
    .replace(/\blife[ -]?books?\b/g, 'life book').replace(/\bcatalogue\b/g, 'catalog').replace(/\bsummarise\b/g, 'summarize');
}
const starters = new Map(modes.map(mode => [normalize(mode.prompt), mode.id]));
// Match complete read requests so that narrower filters and mutations keep their meaning.
const aliases: [string, RegExp][] = [
  ['bites', /^(?:(?:what are|which are|show|list|give)(?: me)? (?:the )?)?(?:latest|recent|recently updated|last updated) happy bites$/],
  ['bites', /^(?:what|which) happy bites (?:were|are|have been) (?:updated recently|recently updated|updated most recently)$/],
  ['drafts', /^(?:(?:show|list)(?: me)? (?:the |all )?(?:catalog )?drafts(?: (?:to review|for review))?|(?:what|which) drafts (?:need review|should (?:i|we) review(?: next)?))$/],
  ['featured', /^(?:(?:which|what) (?:content|items|titles) (?:is|are) (?:currently )?featured|(?:list|show)(?: me)? (?:all |the )?featured (?:content|items|titles))$/],
  ['books', /^(?:(?:summarize|give me (?:a summary|an overview) of) (?:the |our )?life book(?: catalog| library)?|life book (?:catalog |library )?(?:overview|summary))$/],
];

function breakdown(counts: Record<string, number> = {}) {
  return Object.entries(counts).sort(([a, left], [b, right]) => right - left || a.localeCompare(b))
    .map(([label, count]) => `${count} ${label.replace(/_/g, ' ')}`).join(', ');
}

function list(heading: string, rows: string[], sources: string[], empty: string): Reply {
  if (!rows.length) return { answer: empty, sources };
  const note = rows.length > maxItems ? ` Showing the first ${maxItems}.` : '';
  return { answer: `${heading}.${note}\n${rows.slice(0, maxItems).map(row => '• ' + row).join('\n')}`, sources };
}

type Item = { title?: string; updatedAt?: Date; contentType?: string; published?: boolean; _id: unknown };
function title(row: Item) { return row.title?.trim() || 'Untitled item'; }
function updateDate(row: Item) {
  return row.updatedAt instanceof Date && Number.isFinite(+row.updatedAt) ? row.updatedAt.toISOString().slice(0, 10) + ' UTC' : 'Update date unavailable';
}
function contentKind(row: Item) {
  if (row.contentType === 'lifebook') return 'Life Book';
  if (row.contentType === 'mindspace' || row.contentType === 'silence') return 'Silence';
  return row.contentType === 'note' ? 'Note' : 'Content';
}

export function starterReportId(question: string) {
  const text = normalize(question);
  return starters.get(text) ?? aliases.find(([, pattern]) => pattern.test(text))?.[0];
}

// Only offer a partial read-only report when the question names its subject.
// A mode selection alone is not evidence of what the admin asked.
export function catalogSubject(question: string) {
  const text = normalize(question);
  if (/\b(?:edit|delete|publish|unpublish|remove|rename|change|set|rewrite|update|add|feature|unfeature)\b/.test(text)) return;
  if (/\bhappy bites?\b/.test(text)) return 'bites';
  if (/\blife book\b/.test(text)) return 'books';
  if (/\bdrafts?\b/.test(text)) return 'drafts';
  if (/\bfeatured (?:titles|content|items|picks)\b/.test(text)) return 'featured';
}

export async function panelReport(id: string): Promise<Reply> {
  switch (id) {
    case 'bites': {
      const bites = await HappyBite.find().select('title published updatedAt').sort(newest).limit(maxItems + 1).lean();
      return list('Happy Bites, most recently updated first', bites.map(row =>
        `${title(row)} · ${row.published ? 'Published' : 'Draft'} · ${updateDate(row)}`), ['Happy Bites'], 'There are no Happy Bites in the catalog yet.');
    }
    case 'drafts': {
      const [content, bites] = await Promise.all([
        Content.find(draftContent).select('title updatedAt contentType').sort(newest).limit(maxItems + 1).lean(),
        HappyBite.find(unpublished).select('title updatedAt').sort(newest).limit(maxItems + 1).lean(),
      ]);
      const rows = [...content.map(row => ({ row, kind: contentKind(row) })), ...bites.map(row => ({ row, kind: 'Happy Bite' }))];
      rows.sort((a, b) => (+b.row.updatedAt || 0) - (+a.row.updatedAt || 0) || String(b.row._id).localeCompare(String(a.row._id)));
      return list('Drafts to review, most recently updated first', rows.map(({ row, kind }) =>
        `${title(row)} · ${kind} · ${updateDate(row)}`), ['Content library', 'Happy Bites'], 'There are no draft content items or unpublished Happy Bites to review.');
    }
    case 'featured': {
      const featured = await Content.find({ featured: true }).select('title contentType').sort({ createdAt: -1, _id: -1 }).limit(maxItems + 1).lean();
      return list('Currently featured content, newest titles first', featured.map(row => `${title(row)} · ${contentKind(row)}`),
        ['Featured'], 'No content is currently marked as featured.');
    }
    case 'books': {
      const books = await contentTotals(true);
      if (!books.total) return { answer: 'There are no Life Books in the catalog yet.', sources: ['Life Books'] };
      return { answer: `The catalog contains ${books.total} Life Book${books.total === 1 ? '' : 's'}.\nPublication status · ${breakdown(books.by.status)}\nAccess · ${breakdown(books.by.access)}\nLanguages · ${breakdown(books.by.language)}`, sources: ['Life Books'] };
    }
    case 'languages':
    case 'access': {
      const [content, bites] = await Promise.all([contentTotals(), biteTotals()]);
      const field = id === 'access' ? 'access' : 'language';
      return { answer: `Content (${content.total}) · ${breakdown(content.by[field]) || 'No items'}\nHappy Bites (${bites.total}) · ${breakdown(bites.by[field]) || 'No items'}`, sources: ['Content library', 'Happy Bites'] };
    }
    case 'security': {
      const counts = await accountCounts();
      return { answer: `Customer accounts · ${counts.totalCustomerAccounts}\nCurrently blocked · ${counts.currentlyBlockedCustomerAccounts}`, sources: ['User Security'] };
    }
    case 'deletions':
      return { answer: `Active account deletion requests · ${await activeDeletionCount()}`, sources: ['Deletion requests'] };
    case 'subscriptions': {
      const plans = await planRows();
      return list('Configured subscription plans', plans.map(plan => `${plan.key} · ₹${plan.priceInr} · ${plan.active ? 'active' : 'inactive'}`), ['Subscription plans'], 'No subscription plans are currently configured.');
    }
    case 'store': {
      const rows = await storeRows();
      if (!rows.length) return { answer: 'There are no store product provisioning records yet.', sources: ['Store products'] };
      const states = (platform: 'android' | 'ios') => {
        const counts: Record<string, number> = Object.create(null);
        for (const row of rows) {
          const state = row._id[platform] || 'unspecified';
          counts[state] = (counts[state] || 0) + row.count;
        }
        return breakdown(counts);
      };
      return { answer: `Android · ${states('android')}\niOS · ${states('ios')}`, sources: ['Store products'] };
    }
    case 'health': {
      const sample = systemSnapshot().samples.at(-1);
      return { answer: sample ? `Latest sample · ${sample.at}\nAPI requests · ${sample.requests} (${sample.errors5xx} server errors)\nDatabase · ${sample.mongoConnected ? 'connected' : 'disconnected'}\nDatabase ping · ${sample.mongoPingMs == null ? 'unavailable' : sample.mongoPingMs + ' ms'}` : 'The API has not recorded its first health sample yet.', sources: ['System Status'] };
    }
    case 'ask': {
      const [requests, content, bites] = await Promise.all([activeDeletionCount(), Content.countDocuments(draftContent), HappyBite.countDocuments(unpublished)]);
      return { answer: `Current review queues\nActive account deletion requests · ${requests}\nDraft content items · ${content}\nUnpublished Happy Bites · ${bites}`, sources: ['Deletion requests', 'Content library', 'Happy Bites'] };
    }
    case 'manage':
      return { answer: 'Which catalog item would you like to change? Include its title, the field to edit, and the new text. I’ll prepare the change for your review.', sources: ['Content library', 'Happy Bites'] };
    default:
      throw new Error('Unknown assistant report');
  }
}
